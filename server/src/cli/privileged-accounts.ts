import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type pg from 'pg';
import { loadConfig } from '../config.ts';
import { createPool, withTx } from '../db/pool.ts';
import { isReservedTestEmail } from '../lib/synthetic.ts';
import { audit } from '../modules/audit/audit.service.ts';
import { revokeAllSessions } from '../modules/auth/sessions.ts';
import { UAT_SHARED_PASSWORD_ACCOUNTS } from './set-uat-password.ts';

// Security hardening (6 Dec 2026): review of privileged accounts (super_admin, admin, auditor).
//   node --import tsx server/src/cli/privileged-accounts.ts inventory            READ-ONLY classification + recommendation
//   node --import tsx server/src/cli/privileged-accounts.ts deactivate           DRY RUN: lists what would be deactivated
//   node --import tsx server/src/cli/privileged-accounts.ts deactivate --yes     deactivates ONLY synthetic temporary/seed
//                                                                                accounts (owner approval required first)
//   ... deactivate --only <file> [--yes]   EXACT LIST mode: only the active privileged accounts whose e-mail is in <file>
//                                          (one per line, owner-approved). Nothing outside the list is touched; listed
//                                          addresses that are missing or inactive are reported, not guessed.
// Never touches an account on a real (non-reserved) e-mail domain, never deletes anything, never changes roles: the
// account is set to 'deactivated' (sessions revoked, pending links expired), so every historical audit and custody
// reference keeps pointing at the same user row. Refused in production. Refused if no active real-domain super admin
// would remain (owner lockout protection).

export const PRIVILEGED_ROLES = ['super_admin', 'admin', 'auditor'] as const;
/** Fixed UAT accounts the owner still uses (shared Vault password); kept. The seed admin is NOT on this list. */
export const KEEP_FIXED_UAT = new Set<string>(UAT_SHARED_PASSWORD_ACCOUNTS);

export type Category = 'real_domain_owner_to_confirm' | 'fixed_uat' | 'seed_admin' | 'temporary_synthetic';
export interface PrivilegedRow {
  id: string; email: string; roles: string[]; status: string; createdAt: string; lastLoginAt: string | null;
  mfaEnrolled: boolean; auditActions: number; lastActionAt: string | null;
  category: Category; recommendation: string; reason: string;
}

export function classify(email: string, roles: string[], status: string): Pick<PrivilegedRow, 'category' | 'recommendation' | 'reason'> {
  const local = email.split('@')[0]!;
  const superAdmin = roles.includes('super_admin');
  if (!isReservedTestEmail(email)) {
    return {
      category: 'real_domain_owner_to_confirm',
      recommendation: status !== 'active' ? 'none (already inactive)' : superAdmin ? 'keep; owner confirms; enrol MFA; reduce to admin unless a business owner' : 'keep; owner confirms; enrol MFA',
      reason: 'Real e-mail domain: may be a business owner or operational administrator. Only the owner can confirm; never changed by this tool.',
    };
  }
  if (local.startsWith('uat-seed-')) {
    return { category: 'seed_admin', recommendation: status === 'active' ? 'deactivate' : 'none (already inactive)', reason: 'Seed account used once by uat-seed; the UAT guide says it must not stay active.' };
  }
  if (KEEP_FIXED_UAT.has(local) && !superAdmin) {
    return { category: 'fixed_uat', recommendation: 'keep (synthetic UAT); MFA required', reason: 'Fixed UAT account the owner still uses with the shared Vault password.' };
  }
  return {
    category: 'temporary_synthetic',
    recommendation: status === 'active' ? 'deactivate' : 'none (already inactive)',
    reason: superAdmin && KEEP_FIXED_UAT.has(local)
      ? 'Fixed UAT name but holds super admin: UAT does not need it.'
      : 'Automated journey/test account on a reserved test domain; password discarded after the run; privileges no longer needed.',
  };
}

export async function inventory(db: pg.Pool | pg.PoolClient): Promise<PrivilegedRow[]> {
  const { rows } = await db.query<{ id: string; email: string; roles: string[]; status: string; created_at: Date; last_login_at: Date | null; mfa: boolean; actions: number; last_action: Date | null }>(
    `SELECT u.id, u.email, array_agg(DISTINCT ur.role_key ORDER BY ur.role_key) AS roles, u.status, u.created_at, u.last_login_at,
            (u.mfa_enabled_at IS NOT NULL) AS mfa,
            (SELECT count(*)::int FROM audit_logs a WHERE a.actor_user_id = u.id) AS actions,
            (SELECT max(a.occurred_at) FROM audit_logs a WHERE a.actor_user_id = u.id) AS last_action
       FROM users u JOIN user_roles ur ON ur.user_id = u.id
      WHERE u.id IN (SELECT user_id FROM user_roles WHERE role_key = ANY($1::text[]))
      GROUP BY u.id ORDER BY u.status, u.email`, [PRIVILEGED_ROLES]);
  return rows.map((r) => ({
    id: r.id, email: r.email, roles: r.roles, status: r.status, createdAt: r.created_at.toISOString(),
    lastLoginAt: r.last_login_at?.toISOString() ?? null, mfaEnrolled: r.mfa, auditActions: r.actions,
    lastActionAt: r.last_action?.toISOString() ?? null, ...classify(r.email, r.roles, r.status),
  }));
}

export class PrivilegedRefused extends Error {}

/** Deactivates active synthetic seed/temporary privileged accounts. Dry run unless `yes`. */
/** Deactivates active synthetic seed/temporary privileged accounts. Dry run unless `yes`. */
export async function deactivateSynthetic(db: pg.Pool, env: string, yes: boolean): Promise<{ planned: PrivilegedRow[]; done: number }> {
  if (env === 'production') throw new PrivilegedRefused('refused: production');
  const all = await inventory(db);
  const planned = all.filter((r) => r.status === 'active' && r.recommendation === 'deactivate' && isReservedTestEmail(r.email));
  assertOwnerRemains(all, planned);
  if (!yes) return { planned, done: 0 };
  const done = await apply(db, planned, (email) => isReservedTestEmail(email), 'privileged-account review: synthetic account cleanup');
  return { planned, done };
}

/**
 * EXACT LIST mode: deactivates only active privileged accounts whose e-mail is on the owner-approved list. Accounts not
 * on the list are never touched (even if they look synthetic). Fixed UAT accounts are refused even if listed. Dry run
 * unless `yes`. Listed addresses that are not active privileged accounts are returned in `notEligible`.
 */
export async function deactivateApproved(db: pg.Pool, env: string, emails: string[], yes: boolean):
  Promise<{ planned: PrivilegedRow[]; notEligible: string[]; done: number }> {
  if (env === 'production') throw new PrivilegedRefused('refused: production');
  const list = new Set(emails.map((e) => e.trim().toLowerCase()).filter((e) => e && !e.startsWith('#')));
  if (list.size === 0) throw new PrivilegedRefused('refused: the approved list is empty');
  const all = await inventory(db);
  const keep = (r: PrivilegedRow) => r.category === 'fixed_uat';
  const planned = all.filter((r) => r.status === 'active' && list.has(r.email.toLowerCase()) && !keep(r));
  const found = new Set(planned.map((r) => r.email.toLowerCase()));
  const notEligible = [...list].filter((e) => !found.has(e));
  assertOwnerRemains(all, planned);
  if (!yes) return { planned, notEligible, done: 0 };
  const done = await apply(db, planned, (email) => list.has(email.toLowerCase()), 'privileged-account review: owner-approved account list');
  return { planned, notEligible, done };
}

function assertOwnerRemains(all: PrivilegedRow[], planned: PrivilegedRow[]) {
  const leaving = new Set(planned.map((r) => r.id));
  const remaining = all.filter((r) => r.status === 'active' && r.roles.includes('super_admin') && !isReservedTestEmail(r.email) && !leaving.has(r.id));
  if (remaining.length === 0) throw new PrivilegedRefused('refused: no active super admin on a real e-mail domain would remain (owner lockout protection)');
}

async function apply(db: pg.Pool, planned: PrivilegedRow[], stillAllowed: (email: string) => boolean, reason: string): Promise<number> {
  let done = 0;
  for (const r of planned) {
    await withTx(db, async (tx) => {
      // Re-check inside the transaction (status and eligibility) before changing anything.
      const cur = await tx.query<{ email: string; status: string }>('SELECT email, status FROM users WHERE id = $1 FOR UPDATE', [r.id]);
      const u = cur.rows[0];
      if (!u || u.status !== 'active' || !stillAllowed(u.email)) return;
      await tx.query(`UPDATE users SET status = 'deactivated', status_reason = $2, status_changed_at = now(), status_changed_by = NULL WHERE id = $1`,
        [r.id, 'Privileged-account review: privileged account no longer needed (owner-approved)']);
      const sessionsRevoked = await revokeAllSessions(tx, r.id, 'status_deactivated');
      await tx.query('UPDATE staff_branch_assignments SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [r.id]);
      await tx.query('UPDATE auth_tokens SET expires_at = LEAST(expires_at, now()) WHERE user_id = $1 AND used_at IS NULL', [r.id]);
      await audit(tx, {
        actorUserId: null, actorRole: 'system_cli', action: 'staff.deactivated', outcome: 'success', targetType: 'user', targetId: r.id,
        userAgent: 'privileged-accounts-cli', metadata: { from: 'active', reason, category: r.category, roles: r.roles, sessionsRevoked },
      });
      done++;
    });
  }
  return done;
}

const short = (iso: string | null) => (iso ? iso.slice(0, 10) : 'never');

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const config = loadConfig();
  const db = createPool(config.databaseUrl, 1);
  const args = process.argv.slice(2);
  const cmd = args[0];
  const yes = args.includes('--yes');
  const onlyAt = args.indexOf('--only');
  const onlyFile = onlyAt > 0 ? args[onlyAt + 1] : undefined;
  try {
    if (cmd === 'inventory') {
      const rows = await inventory(db);
      console.log('email | roles | status | created | last login | MFA | audited actions | last action | category | recommendation | reason');
      for (const r of rows) console.log([r.email, r.roles.join(','), r.status, short(r.createdAt), short(r.lastLoginAt), r.mfaEnrolled ? 'yes' : 'no', r.auditActions, short(r.lastActionAt), r.category, r.recommendation, r.reason].join(' | '));
      const sum = (f: (r: PrivilegedRow) => boolean) => rows.filter(f).length;
      console.log(`Totals: privileged ${rows.length}; active super admins ${sum((r) => r.status === 'active' && r.roles.includes('super_admin'))}; ` +
        `real-domain ${sum((r) => r.category === 'real_domain_owner_to_confirm')}; fixed UAT ${sum((r) => r.category === 'fixed_uat')}; ` +
        `seed ${sum((r) => r.category === 'seed_admin')}; temporary synthetic ${sum((r) => r.category === 'temporary_synthetic')}; ` +
        `recommended deactivations ${sum((r) => r.recommendation === 'deactivate')}.`);
    } else if (cmd === 'deactivate' && onlyFile) {
      const { planned, notEligible, done } = await deactivateApproved(db, config.env, readFileSync(onlyFile, 'utf8').split('\n'), yes);
      for (const r of planned) console.log(`${yes ? 'deactivate' : 'WOULD deactivate'}: ${r.email} | ${r.roles.join(',')} | ${r.category}`);
      for (const e of notEligible) console.log(`listed but NOT an active privileged account (skipped): ${e}`);
      console.log(yes ? `Done: ${done} account(s) deactivated; ${notEligible.length} listed address(es) skipped.`
        : `Dry run: ${planned.length} account(s) would be deactivated; ${notEligible.length} listed address(es) not eligible. Nothing changed.`);
    } else if (cmd === 'deactivate') {
      const { planned, done } = await deactivateSynthetic(db, config.env, yes);
      for (const r of planned) console.log(`${yes ? 'deactivate' : 'WOULD deactivate'}: ${r.email} | ${r.roles.join(',')} | ${r.category}`);
      console.log(yes ? `Done: ${done} account(s) deactivated.` : `Dry run: ${planned.length} account(s) would be deactivated. Nothing changed. Re-run with --yes after owner approval.`);
    } else {
      console.error('usage: privileged-accounts.ts inventory | deactivate [--only <file>] [--yes]');
      process.exitCode = 2;
    }
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = err instanceof PrivilegedRefused ? 2 : 1;
  } finally {
    await db.end();
  }
}
