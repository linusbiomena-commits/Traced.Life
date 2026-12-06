import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type pg from 'pg';
import { loadConfig } from '../config.ts';
import { createPool, withTx } from '../db/pool.ts';
import { isReservedTestEmail } from '../lib/synthetic.ts';
import { audit } from '../modules/audit/audit.service.ts';
import { revokeAllSessions } from '../modules/auth/sessions.ts';
import { PRIVILEGED_ROLES } from './privileged-accounts.ts';
import { UAT_SHARED_PASSWORD_ACCOUNTS } from './set-uat-password.ts';

// Pilot housekeeping: deactivation of NON-privileged synthetic test accounts (customers, partner staff, coordinators,
// laboratory, MENA inventory, report reviewers, physicians, partner report viewers/downloaders).
//   node --import tsx server/src/cli/synthetic-accounts.ts deactivate --only <file> [--yes]
//        EXACT LIST mode (owner-approved list, one e-mail per line). Dry run unless --yes.
//   node --import tsx server/src/cli/synthetic-accounts.ts retire-run <8-digit run id> [--yes]
//        Deactivates the accounts ONE automated journey run created (<name>-<run>@preview.tracedmena.test).
// Every account is checked again inside its own transaction. Refused or skipped, never changed:
//   - production; any account on a real e-mail domain (only Resend's documented test-sink addresses are synthetic);
//   - privileged accounts (super administrator, administrator, auditor: privileged-accounts.ts handles those);
//   - the fixed UAT accounts; any account linked to a reserved owner test kit;
//   - accounts that are not active.
// Nothing is deleted: the account is set to 'deactivated' (sessions revoked, branch assignments ended, pending links
// expired). Registrations, orders, kits, samples, reports, custody events and audit records are untouched and keep
// pointing at the same user row. One audit record per account.

export const PROTECTED_KITS = ['TRC-SA-00115'] as const;
const FIXED_UAT = new Set<string>(UAT_SHARED_PASSWORD_ACCOUNTS);
const RESEND_TEST_SINK = /^(delivered|bounced|complained|suppressed)(\+[a-z0-9-]+)?@resend\.dev$/;
const RUN_ID = /^[0-9]{8}$/;

export class SyntheticRefused extends Error {}

export function isSyntheticAddress(email: string): boolean {
  const e = email.trim().toLowerCase();
  return isReservedTestEmail(e) || RESEND_TEST_SINK.test(e);
}

interface Candidate { id: string; email: string; status: string; roles: string[]; protectedKit: boolean }
export interface Planned { id: string; email: string; roles: string[] }
export interface Result { planned: Planned[]; refused: { email: string; reason: string }[]; done: number }

/** Why an account must not be changed by this tool, or null when it may be deactivated. */
export function refusal(c: Candidate): string | null {
  if (!isSyntheticAddress(c.email)) return 'real e-mail domain (owner classifies; never changed by automation)';
  if (c.roles.some((r) => (PRIVILEGED_ROLES as readonly string[]).includes(r))) return 'privileged account (use privileged-accounts.ts)';
  if (FIXED_UAT.has(c.email.split('@')[0]!.toLowerCase())) return 'fixed UAT account (kept)';
  if (c.protectedKit) return 'linked to a reserved owner test kit (kept)';
  if (c.status !== 'active') return `not active (${c.status})`;
  return null;
}

async function candidates(db: pg.Pool | pg.PoolClient, where: string, params: unknown[], lock = false): Promise<Candidate[]> {
  const { rows } = await db.query<{ id: string; email: string; status: string; roles: string[] | null; protected_kit: boolean }>(
    `SELECT u.id, u.email, u.status,
            (SELECT array_agg(ur.role_key ORDER BY ur.role_key) FROM user_roles ur WHERE ur.user_id = u.id) AS roles,
            EXISTS (SELECT 1 FROM registrations r JOIN samples s ON s.registration_id = r.id JOIN kits k ON k.id = s.kit_ref
                     WHERE r.account_user_id = u.id AND k.kit_code = ANY($1::text[])) AS protected_kit
       FROM users u WHERE ${where} ORDER BY u.email${lock ? ' FOR UPDATE OF u' : ''}`, [PROTECTED_KITS, ...params]);
  return rows.map((r) => ({ id: r.id, email: r.email, status: r.status, roles: r.roles ?? [], protectedKit: r.protected_kit }));
}

async function run(db: pg.Pool, found: Candidate[], missing: string[], yes: boolean, reason: string, scope: string): Promise<Result> {
  const refused = missing.map((email) => ({ email, reason: 'no such account' }));
  const planned: Planned[] = [];
  for (const c of found) {
    const why = refusal(c);
    if (why) refused.push({ email: c.email, reason: why });
    else planned.push({ id: c.id, email: c.email, roles: c.roles });
  }
  if (!yes) return { planned, refused, done: 0 };
  let done = 0;
  for (const p of planned) {
    await withTx(db, async (tx) => {
      const [cur] = await candidates(tx, 'u.id = $2', [p.id], true);
      if (!cur || refusal(cur)) return; // changed since the plan was made: leave it
      await tx.query(`UPDATE users SET status = 'deactivated', status_reason = $2, status_changed_at = now(), status_changed_by = NULL WHERE id = $1`,
        [p.id, `Pilot housekeeping: ${reason}`.slice(0, 200)]);
      const sessionsRevoked = await revokeAllSessions(tx, p.id, 'status_deactivated');
      await tx.query('UPDATE staff_branch_assignments SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [p.id]);
      await tx.query('UPDATE auth_tokens SET expires_at = LEAST(expires_at, now()) WHERE user_id = $1 AND used_at IS NULL', [p.id]);
      await audit(tx, {
        actorUserId: null, actorRole: 'system_cli', action: 'account.deactivated', outcome: 'success', targetType: 'user', targetId: p.id,
        userAgent: 'synthetic-accounts-cli', metadata: { from: 'active', reason, scope, roles: cur.roles, sessionsRevoked },
      });
      done++;
    });
  }
  return { planned, refused, done };
}

/** EXACT LIST mode: only the listed addresses; everything else is never read for change. Dry run unless `yes`. */
export async function deactivateList(db: pg.Pool, env: string, emails: string[], yes: boolean): Promise<Result> {
  if (env === 'production') throw new SyntheticRefused('refused: production');
  const list = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter((e) => e && !e.startsWith('#')))];
  if (list.length === 0) throw new SyntheticRefused('refused: the approved list is empty');
  const found = await candidates(db, 'lower(u.email) = ANY($2::text[])', [list]);
  const have = new Set(found.map((c) => c.email.toLowerCase()));
  return run(db, found, list.filter((e) => !have.has(e)), yes, 'owner-approved synthetic account list', 'list');
}

/** Retires the non-privileged accounts one automated journey run created. Dry run unless `yes`. */
export async function retireRun(db: pg.Pool, env: string, runId: string, yes: boolean): Promise<Result> {
  if (env === 'production') throw new SyntheticRefused('refused: production');
  if (!RUN_ID.test(runId)) throw new SyntheticRefused('refused: the run id must be 8 digits');
  const found = await candidates(db, `u.email ~ $2`, [`^[a-z0-9-]+-${runId}@preview\\.tracedmena\\.test$`]);
  // Accounts of this run that hold privileged roles are retired by privileged-accounts.ts; not reported as refusals here.
  const own = found.filter((c) => !c.roles.some((r) => (PRIVILEGED_ROLES as readonly string[]).includes(r)));
  return run(db, own, [], yes, `automated journey run ${runId} finished`, 'run');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const config = loadConfig();
  const db = createPool(config.databaseUrl, 1);
  const args = process.argv.slice(2);
  const yes = args.includes('--yes');
  const onlyAt = args.indexOf('--only');
  try {
    let res: Result;
    if (args[0] === 'deactivate' && onlyAt > 0 && args[onlyAt + 1]) {
      res = await deactivateList(db, config.env, readFileSync(args[onlyAt + 1]!, 'utf8').split('\n'), yes);
    } else if (args[0] === 'retire-run' && args[1]) {
      res = await retireRun(db, config.env, args[1], yes);
    } else {
      console.error('usage: synthetic-accounts.ts deactivate --only <file> [--yes] | retire-run <8-digit run id> [--yes]');
      process.exitCode = 2;
      res = { planned: [], refused: [], done: 0 };
    }
    if (process.exitCode !== 2) {
      for (const p of res.planned) console.log(`${yes ? 'deactivate' : 'WOULD deactivate'}: ${p.email} | ${p.roles.join(',') || '(no role)'}`);
      for (const r of res.refused) console.log(`not changed: ${r.email} | ${r.reason}`);
      console.log(yes ? `Done: ${res.done} account(s) deactivated; ${res.refused.length} not changed.`
        : `Dry run: ${res.planned.length} account(s) would be deactivated; ${res.refused.length} not changed. Nothing changed.`);
    }
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = err instanceof SyntheticRefused ? 2 : 1;
  } finally {
    await db.end();
  }
}
