// 8 Dec 2026: publishing the legally approved consent pack LBM-TRC-CON-001 v1.0 (server-side command, no UI).
//
// The text is the build's exact transcription of the approved PDF (content/consent-pack/lbm-trc-con-001-v1.0.ts);
// this module never writes or changes wording. It stores that text ONCE as a new immutable row with status
// `approved`, the approval reference exactly as given by the owner, the publishing Super Administrator and the
// time, plus one audit entry. A revision that already exists is refused (never overwritten); the database refuses
// any later change (migration 0039 trigger). Production accepts the pack only after this step.

import type pg from 'pg';
import { type Queryable, withTx } from '../../db/pool.ts';
import { packSource } from '../../content/consent-pack/index.ts';
import { FINAL_VALUES } from '../../content/consent-pack/lbm-trc-con-001-v1.0.ts';
import { CHANGES_FROM_V10 } from '../../content/consent-pack/lbm-trc-con-001-v1.1.ts';

/** Revisions that can be published as approved (the r2 pilot draft never can). */
export type PublishableRevision = 'v1.0' | 'v1.1';
import { audit } from '../audit/audit.service.ts';
import { packContent, packContentSha256 } from './pack.ts';
import { ReleaseError, type Target } from './publish.ts';

/** Stored when the owner confirms the legal approval but keeps its reference confidential (never invented). */
export const withheldReference = (on: Date, revision: PublishableRevision = 'v1.0') =>
  revision === 'v1.0'
    ? `Legal approval confirmed by the owner; approval reference withheld by the owner as confidential. Publication of v1.0 with its final values approved by the owner on 2026-12-08 (recorded ${on.toISOString().slice(0, 10)})`
    : `Legal approval confirmed by the owner; approval reference withheld by the owner as confidential. Publication of v1.1 (v1.0 with the owner's changes of 2026-12-08: no staff ID-check row; "gender" instead of "sex at birth") approved by the owner (recorded ${on.toISOString().slice(0, 10)})`;

export type PackPlan = {
  target: Target; database: string; publisher: { id: string; mfa: boolean }; revision: PublishableRevision;
  reference: string; version: string; sourceVersion: string; sourceSha256: string; contentSha256: string; approvalReference: string;
};

export async function planPackPublish(db: Queryable, opts: { publisherEmail: string; target: Target; approvalReference: string; revision?: PublishableRevision }): Promise<PackPlan> {
  const revision = opts.revision ?? 'v1.0';
  const src = packSource(revision);
  const problems: string[] = [];
  const database = (await db.query<{ db: string }>('SELECT current_database() AS db')).rows[0]!.db;
  if (opts.target === 'production' && database !== 'traced') problems.push(`target production requires the production database "traced" (connected to "${database}")`);
  if (opts.target !== 'production' && database === 'traced') problems.push('connected to the production database "traced": use --target production');

  const ref = opts.approvalReference.trim().replace(/\s+/g, ' ');
  if (ref.length < 3 || ref.length > 300) problems.push('the approval reference must be 3-300 characters');

  const u = (await db.query<{ id: string; status: string; mfa: boolean; can: boolean }>(
    `SELECT u.id, u.status, u.mfa_enabled_at IS NOT NULL AS mfa,
            EXISTS (SELECT 1 FROM user_roles ur JOIN role_permissions rp ON rp.role_key = ur.role_key
                     WHERE ur.user_id = u.id AND rp.permission_key = 'consent.manage') AS can
       FROM users u WHERE lower(u.email) = lower($1)`, [opts.publisherEmail.trim()])).rows[0];
  if (!u) problems.push('the publisher account does not exist');
  else {
    if (u.status !== 'active') problems.push('the publisher account is not active');
    if (!u.can) problems.push('the publisher is not authorised to publish consent documents (needs consent.manage: super administrator)');
    // Owner decision (8 Dec 2026): publication does not require the publisher's two-step verification (optional for
    // every role since migration 0028). Whether it was enrolled is shown in the plan and recorded in the audit entry.
  }

  const sha = packContentSha256(src);
  const existing = (await db.query<{ status: string; same: boolean }>(
    'SELECT status, content_sha256 = $3 AS same FROM consent_pack_versions WHERE reference = $1 AND version = $2',
    [src.PACK.reference, src.PACK.version, Buffer.from(sha, 'hex')])).rows[0];
  if (existing) problems.push(`${src.PACK.reference} version ${src.PACK.version} is already stored (${existing.status}${existing.same ? ', identical text' : ', DIFFERENT text'}); stored revisions are never overwritten`);

  if (problems.length) throw new ReleaseError(problems);
  return {
    target: opts.target, database, publisher: { id: u!.id, mfa: u!.mfa }, revision,
    reference: src.PACK.reference, version: src.PACK.version, sourceVersion: src.PACK.sourceVersion, sourceSha256: src.PACK.sourceSha256,
    contentSha256: sha, approvalReference: ref,
  };
}

export async function publishPack(pool: pg.Pool, plan: PackPlan): Promise<{ id: string; approvedAt: string }> {
  const src = packSource(plan.revision);
  return withTx(pool, async (tx) => {
    const { rows } = await tx.query<{ id: string; approved_at: Date }>(
      `INSERT INTO consent_pack_versions (reference, version, source_version, status, source_sha256, content, content_sha256, change_history,
                                          approval_reference, approved_by, approved_at, published_by)
       VALUES ($1, $2, $3, 'approved', $4, $5, $6, $9, $7, $8, now(), $8) RETURNING id, approved_at`,
      [plan.reference, plan.version, plan.sourceVersion, Buffer.from(plan.sourceSha256, 'hex'), JSON.stringify(packContent(src)),
        Buffer.from(plan.contentSha256, 'hex'), plan.approvalReference, plan.publisher.id, JSON.stringify(src.CHANGE_HISTORY)],
    );
    const row = rows[0]!;
    await audit(tx, {
      action: 'consent_pack.published', outcome: 'success', actorUserId: plan.publisher.id, actorRole: 'super_admin',
      targetType: 'consent_pack_version', targetId: row.id, userAgent: 'publish-consent-pack-cli',
      metadata: { reference: plan.reference, version: plan.version, sourceSha256: plan.sourceSha256, contentSha256: plan.contentSha256, approvalReference: plan.approvalReference, target: plan.target, publisherMfaEnrolled: plan.publisher.mfa,
                  finalValues: FINAL_VALUES.map((v) => ({ field: v.field, pdf: v.pdf.en, final: v.final.en })),
                  ...(plan.revision === 'v1.1' ? { basedOn: '1.0', changesFromV10: CHANGES_FROM_V10.map((c) => c.change) } : {}) },
    });
    return { id: row.id, approvedAt: row.approved_at.toISOString() };
  });
}

export function describePackPlan(p: PackPlan): string[] {
  return [
    `Target: ${p.target} (database ${p.database}); publisher account ${p.publisher.id} (two-step verification ${p.publisher.mfa ? 'enrolled' : 'not enrolled'})`,
    `  ${p.reference} v${p.version} (source PDF v${p.sourceVersion}, sha256 ${p.sourceSha256})`,
    `  stored text sha256 ${p.contentSha256}; status approved; approval reference "${p.approvalReference}"`,
  ];
}
