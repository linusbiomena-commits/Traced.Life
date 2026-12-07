import { pathToFileURL } from 'node:url';
import type pg from 'pg';
import { loadConfig } from '../config.ts';
import { createPool, withTx } from '../db/pool.ts';
import { databaseEnvironment } from '../lib/environment.ts';
import { audit } from '../modules/audit/audit.service.ts';
import { revokeAllSessions } from '../modules/auth/sessions.ts';
import { hashPassword, passwordProblem } from '../lib/password.ts';

// Restricted preview only: sets ONE owner-chosen password on a fixed list of synthetic UAT accounts.
//   UAT_SHARED_PASSWORD=<from Vault> node --import tsx server/src/cli/set-uat-password.ts
// The password comes only from the environment (the VM script vm_56 reads it from OCI Vault); it is never printed.
// Refused when NODE_ENV=production. Only active, non-super-admin accounts on the allowlist
// (uat-*@preview.tracedmena.test) are changed; their sessions are revoked; one audit entry per account.

export const UAT_SHARED_PASSWORD_ACCOUNTS = [
  'uat-admin', 'uat-auditor', 'uat-collector', 'uat-coordinator', 'uat-customer', 'uat-lab', 'uat-mena',
  'uat-partner-downloader', 'uat-partner-other-branch', 'uat-partner-viewer', 'uat-physician', 'uat-releaser',
  'uat-reviewer',
  'uat-admin-u1128', 'uat-auditor-u1128', 'uat-collector-u1128', 'uat-customer-u1128', 'uat-lab-u1128', 'uat-lab2-u1128',
] as const;
export const UAT_DOMAIN = '@preview.tracedmena.test';

export class UatPasswordRefused extends Error {}

export async function setUatSharedPassword(db: pg.Pool, env: string, password: string): Promise<{ local: string; result: string }[]> {
  if (env === 'production') throw new UatPasswordRefused('refused: production');
  if ((await databaseEnvironment(db)) === 'production') throw new UatPasswordRefused('refused: database marked production');
  const weak = passwordProblem(password);
  if (weak) throw new UatPasswordRefused(`refused: password ${weak} (12–128 characters, not one repeated character)`);
  if (UAT_SHARED_PASSWORD_ACCOUNTS.some((l) => password.toLowerCase().includes(l))) throw new UatPasswordRefused('refused: password contains an account name');
  const passwordHash = await hashPassword(password);
  const out: { local: string; result: string }[] = [];
  for (const local of UAT_SHARED_PASSWORD_ACCOUNTS) {
    const result = await withTx(db, async (tx) => {
      const { rows } = await tx.query<{ id: string; status: string; superAdmin: boolean }>(
        `SELECT u.id, u.status, EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = u.id AND ur.role_key = 'super_admin') AS "superAdmin"
           FROM users u WHERE lower(u.email) = $1 FOR UPDATE`, [`${local}${UAT_DOMAIN}`]);
      const u = rows[0];
      if (!u) return 'not found';
      if (u.status !== 'active') return `skipped (${u.status})`;
      if (u.superAdmin) return 'skipped (super admin)';
      await tx.query(
        `UPDATE users SET password_hash = $2, password_changed_at = now(), failed_login_count = 0, locked_until = NULL WHERE id = $1`,
        [u.id, passwordHash]);
      const revoked = await revokeAllSessions(tx, u.id, 'uat_shared_password');
      await audit(tx, {
        actorUserId: null, actorRole: 'system_cli', action: 'auth.uat_shared_password_set', outcome: 'success',
        targetType: 'user', targetId: u.id, userAgent: 'set-uat-password-cli', metadata: { source: 'oci_vault', sessionsRevoked: revoked },
      });
      return `set (sessions revoked: ${revoked})`;
    });
    out.push({ local, result });
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const config = loadConfig();
  const db = createPool(config.databaseUrl, 1);
  try {
    const out = await setUatSharedPassword(db, config.env, process.env.UAT_SHARED_PASSWORD ?? '');
    for (const o of out) console.log(`${o.local}: ${o.result}`);
    console.log(`Done: ${out.filter((o) => o.result.startsWith('set')).length} account(s) changed.`);
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = err instanceof UatPasswordRefused ? 2 : 1;
  } finally {
    await db.end();
  }
}
