import type { Pool, PoolClient } from '../../db/pool.ts';
import { withTx } from '../../db/pool.ts';
import { audit } from '../audit/audit.service.ts';

/**
 * Owner-approved bulk activation and TRACED authorisation of a partner's branches (8 Dec 2026). It makes the same changes
 * as Admin → Branches (status + authorisation) and writes the same audit actions, one pair per branch, in ONE transaction:
 * `branch.activated` (only when the branch was inactive) and `branch.authorization_changed` (only when the services
 * change). The actor is recorded as `system` with the owner's approval reference in the reason; no person is claimed to
 * have clicked. Excluded branches (by external reference) are left exactly as they are. Never deactivates, withdraws or
 * deletes anything.
 */
export type AuthorizeOptions = {
  partnerCode: string;
  services: { collection: boolean; dropoff: boolean; home: boolean };
  excludeExternalRefs: string[];
  reason: string;
  dryRun: boolean;
};

export type AuthorizeReport = {
  dryRun: boolean;
  partner: string;
  considered: number;
  excluded: { code: string; nameEn: string }[];
  activated: number;
  authorizationChanged: number;
  unchanged: number;
};

type Row = { id: string; code: string; name_en: string; external_ref: string | null; active: boolean; traced_collection: boolean; traced_dropoff: boolean; traced_home: boolean };

class DryRunRollback extends Error {}

export async function authorizePartnerBranches(db: Pool, o: AuthorizeOptions): Promise<AuthorizeReport> {
  if (!o.reason || o.reason.trim().length < 10) throw new Error('A reason of at least 10 characters is required.');
  if (!(o.services.collection || o.services.dropoff || o.services.home)) throw new Error('At least one service is required.');
  const report: AuthorizeReport = { dryRun: o.dryRun, partner: o.partnerCode, considered: 0, excluded: [], activated: 0, authorizationChanged: 0, unchanged: 0 };
  const requestId = `branch-authorize-${Date.now()}`;
  const run = async (tx: PoolClient) => {
    const partner = (await tx.query<{ id: string }>('SELECT id FROM partners WHERE code = $1 AND active', [o.partnerCode])).rows[0];
    if (!partner) throw new Error(`Partner ${o.partnerCode} not found or inactive.`);
    const rows = (await tx.query<Row>(
      `SELECT id, code, name_en, external_ref, active, traced_collection, traced_dropoff, traced_home
         FROM collection_branches WHERE partner_id = $1 ORDER BY code FOR UPDATE`, [partner.id])).rows;
    for (const b of rows) {
      report.considered += 1;
      if (b.external_ref && o.excludeExternalRefs.includes(b.external_ref)) {
        report.excluded.push({ code: b.code, nameEn: b.name_en });
        continue;
      }
      // Only ADD services: an existing approval is never narrowed here.
      const after = { collection: b.traced_collection || o.services.collection, dropoff: b.traced_dropoff || o.services.dropoff, home: b.traced_home || o.services.home };
      const before = { collection: b.traced_collection, dropoff: b.traced_dropoff, home: b.traced_home };
      const authChange = JSON.stringify(before) !== JSON.stringify(after);
      const base = { actorUserId: null, actorRole: 'system', ip: null, userAgent: 'branch-authorize-cli', requestId, outcome: 'success' as const, targetType: 'branch', targetId: b.id };
      if (!b.active) {
        await tx.query('UPDATE collection_branches SET active = true WHERE id = $1', [b.id]);
        await audit(tx, { ...base, action: 'branch.activated', metadata: { code: b.code, reason: o.reason, pendingRegistrations: 0, bulk: true } });
        report.activated += 1;
      }
      if (authChange) {
        await tx.query(
          `UPDATE collection_branches SET traced_collection = $2, traced_dropoff = $3, traced_home = $4,
                  traced_authorized_at = coalesce(traced_authorized_at, now()) WHERE id = $1`,
          [b.id, after.collection, after.dropoff, after.home]);
        await audit(tx, { ...base, action: 'branch.authorization_changed', metadata: { code: b.code, before, after, reason: o.reason, bulk: true } });
        report.authorizationChanged += 1;
      }
      if (b.active && !authChange) report.unchanged += 1;
    }
    if (o.dryRun) throw new DryRunRollback();
  };
  try {
    await withTx(db, run);
  } catch (err) {
    if (!(err instanceof DryRunRollback)) throw err;
  }
  return report;
}
