// Phase 9 Package 2C: partner staff link the permanent Kit QR to the scanned customer's order.
//
// Flow at the branch: scan the customer's order QR (opens the collection session) → scan the kit → enter the
// partner's own ID → check consent / questionnaire status → collect. Rules:
//   * only a kit RECEIVED at the staff member's own branch can be linked (another branch's or partner's kit looks
//     exactly like an unknown one);
//   * one active kit per order and one active order per kit (database indexes); a linked kit can be replaced
//     before collection with a reason, and the replaced kit returns to 'received';
//   * at collection the kit becomes 'consumed' and is never reused (database trigger);
//   * a recollection releases the association (history kept) and needs a new kit.
import type pg from 'pg';
import type { Deps, SessionInfo } from '../../context.ts';
import { withTx, type Queryable } from '../../db/pool.ts';
import { AppError, Errors } from '../../lib/errors.ts';
import { audit } from '../audit/audit.service.ts';
import { consentState, orderChecks, readAnswers } from '../consents/pack.ts';
import { patientInitials } from './identifiers.service.ts';
import { resolveKit } from './kits.ts';

type AuditMeta = { actorUserId: string | null; actorRole: string | null; ip: string | null; userAgent: string | null; requestId: string };

const notRecognised = () => new AppError(404, 'KIT_NOT_RECOGNISED', 'This is not a recognised TRACED kit label for your branch.');

async function staffBranches(db: Queryable, userId: string): Promise<Set<string>> {
  return new Set((await db.query<{ branch_id: string }>(
    'SELECT branch_id FROM staff_branch_assignments WHERE user_id = $1 AND revoked_at IS NULL', [userId])).rows.map((r) => r.branch_id));
}

type SessionRow = { registration_id: string; branch_id: string; staff_user_id: string; completed_at: Date | null; expired: boolean; partner_id: string | null };
async function ownOpenSession(db: Queryable, actor: SessionInfo, sessionId: string, open = true): Promise<SessionRow> {
  const s = (await db.query<SessionRow>(
    `SELECT cs.registration_id, cs.branch_id, cs.staff_user_id, cs.completed_at, (cs.expires_at <= now()) AS expired, b.partner_id
       FROM collection_sessions cs JOIN collection_branches b ON b.id = cs.branch_id WHERE cs.id = $1`, [sessionId])).rows[0];
  if (!s || s.staff_user_id !== actor.userId) throw Errors.notFound();
  if (!(await staffBranches(db, actor.userId)).has(s.branch_id)) throw new AppError(403, 'BRANCH_NOT_AUTHORIZED', 'You are no longer assigned to this branch.');
  if (open && s.completed_at) throw new AppError(409, 'SESSION_COMPLETED', 'This collection has already been confirmed.');
  if (open && s.expired) throw new AppError(409, 'SESSION_EXPIRED', 'This scan has expired. Please scan the QR code again.');
  return s;
}

/** The order's active kit (if any). */
export async function activeKit(db: Queryable, registrationId: string) {
  return (await db.query<{ assignment_id: string; kit_id: string; kit_code: string; status: string }>(
    `SELECT a.id AS assignment_id, k.id AS kit_id, k.kit_code, k.status FROM kit_assignments a JOIN kits k ON k.id = a.kit_id
      WHERE a.registration_id = $1 AND a.released_at IS NULL`, [registrationId])).rows[0] ?? null;
}

/** Links a scanned kit to the order of the staff member's open collection session. */
export async function linkKitToSession(deps: Deps, actor: SessionInfo, sessionId: string, code: string, replaceReason: string | undefined, meta: AuditMeta) {
  return withTx(deps.db, async (tx: pg.PoolClient) => {
    const s = await ownOpenSession(tx, actor, sessionId);
    if (!s.partner_id) throw new AppError(409, 'BRANCH_HAS_NO_PARTNER', 'This branch is not linked to a partner organisation.');
    // Lock order: registration first (as everywhere else), then kits.
    const reg = (await tx.query<{ id: string; status: string; patient_id: string; tracking_id: string; branch_id: string }>(
      'SELECT id, status, patient_id, tracking_id, branch_id FROM registrations WHERE id = $1 FOR UPDATE', [s.registration_id])).rows[0]!;
    if (reg.branch_id !== s.branch_id) throw new AppError(403, 'BRANCH_NOT_AUTHORIZED', 'This order is for another branch.');
    if (reg.status !== 'awaiting_sample_collection') throw new AppError(409, 'REGISTRATION_INACTIVE', 'A kit can only be linked before the sample is collected.');
    const found = await resolveKit(tx, deps, code);
    if (!found) throw notRecognised();
    const kit = (await tx.query<{ id: string; kit_code: string; status: string; partner_id: string | null; branch_id: string | null }>(
      'SELECT id, kit_code, status, partner_id, branch_id FROM kits WHERE id = $1 FOR UPDATE', [found.id])).rows[0]!;
    // Cross-partner and cross-branch kits are indistinguishable from unknown ones.
    if (kit.branch_id !== s.branch_id || kit.partner_id !== s.partner_id) throw notRecognised();

    const current = await activeKit(tx, reg.id);
    if (current?.kit_id === kit.id) return { kitId: kit.kit_code, orderId: reg.tracking_id, unchanged: true };
    if (kit.status === 'consumed') throw new AppError(409, 'KIT_CONSUMED', 'This kit was already used for a sample and can never be reused.');
    if (kit.status === 'assigned') throw new AppError(409, 'KIT_ALREADY_ASSIGNED', 'This kit is already linked to another order.');
    if (kit.status === 'dispatched') throw new AppError(409, 'KIT_NOT_RECEIVED', 'Confirm receipt of this kit at your branch first.');
    if (kit.status !== 'received') throw new AppError(409, 'KIT_UNAVAILABLE', 'This kit cannot be used (damaged, missing or revoked).');

    if (current) {
      const reason = replaceReason?.trim();
      if (!reason || reason.length < 5) throw new AppError(409, 'ORDER_HAS_KIT', 'This order already has a kit. Give a reason to replace it.', { kitId: current.kit_code });
      await tx.query('SELECT 1 FROM kits WHERE id = $1 FOR UPDATE', [current.kit_id]);
      await tx.query('UPDATE kit_assignments SET released_at = now(), released_by = $2, release_reason = $3 WHERE id = $1', [current.assignment_id, actor.userId, `replaced: ${reason}`.slice(0, 500)]);
      await tx.query(`UPDATE kits SET status = 'received', status_changed_at = now() WHERE id = $1 AND status = 'assigned'`, [current.kit_id]);
      await tx.query(
        `INSERT INTO kit_events (kit_id, event_type, from_status, to_status, partner_id, branch_id, actor_user_id, actor_role, reason) VALUES ($1, 'unlinked', 'assigned', 'received', $2, $3, $4, $5, $6)`,
        [current.kit_id, s.partner_id, s.branch_id, actor.userId, meta.actorRole, reason.slice(0, 500)]);
    }
    await tx.query(
      `INSERT INTO kit_assignments (kit_id, registration_id, patient_id, partner_id, branch_id, assigned_by) VALUES ($1, $2, $3, $4, $5, $6)`,
      [kit.id, reg.id, reg.patient_id, s.partner_id, s.branch_id, actor.userId]);
    await tx.query(`UPDATE kits SET status = 'assigned', status_changed_at = now() WHERE id = $1`, [kit.id]);
    await tx.query(
      `INSERT INTO kit_events (kit_id, event_type, from_status, to_status, partner_id, branch_id, actor_user_id, actor_role) VALUES ($1, 'linked', 'received', 'assigned', $2, $3, $4, $5)`,
      [kit.id, s.partner_id, s.branch_id, actor.userId, meta.actorRole]);
    await audit(tx, {
      ...meta, action: current ? 'kit.relinked' : 'kit.linked', outcome: 'success', targetType: 'registration', targetId: reg.id,
      metadata: { kitId: kit.kit_code, orderId: reg.tracking_id, ...(current ? { replacedKitId: current.kit_code } : {}) },
    });
    return { kitId: kit.kit_code, orderId: reg.tracking_id, unchanged: false, ...(current ? { replacedKitId: current.kit_code } : {}) };
  });
}

/** Partner staff scan a kit: status at their branch and, when linked, the order it belongs to. */
export async function lookupKitForStaff(deps: Deps, actor: SessionInfo, code: string, meta: AuditMeta) {
  const k = await resolveKit(deps.db, deps, code);
  if (!k) throw notRecognised();
  const kit = (await deps.db.query<{ id: string; kit_code: string; status: string; branch_id: string | null; code: string | null; name_en: string | null; name_ar: string | null }>(
    `SELECT k.id, k.kit_code, k.status, k.branch_id, b.code, b.name_en, b.name_ar FROM kits k LEFT JOIN collection_branches b ON b.id = k.branch_id WHERE k.id = $1`, [k.id])).rows[0]!;
  if (!kit.branch_id || !(await staffBranches(deps.db, actor.userId)).has(kit.branch_id)) throw notRecognised();
  const link = (await deps.db.query<{ registration_id: string; tracking_id: string; status: string; customer_code: string | null; first_name: string; last_name: string }>(
    `SELECT r.id AS registration_id, r.tracking_id, r.status, u.customer_code, p.first_name, p.last_name
       FROM kit_assignments a JOIN registrations r ON r.id = a.registration_id JOIN users u ON u.id = r.account_user_id JOIN patients p ON p.id = a.patient_id
      WHERE a.kit_id = $1 ORDER BY a.released_at IS NULL DESC, a.id DESC LIMIT 1`, [kit.id])).rows[0];
  await audit(deps.db, { ...meta, action: 'kit.looked_up', outcome: 'success', targetType: link ? 'registration' : null, targetId: link?.registration_id ?? null, metadata: { kitId: kit.kit_code } });
  return {
    kit: { kitId: kit.kit_code, status: kit.status, branch: { code: kit.code, nameEn: kit.name_en, nameAr: kit.name_ar } },
    order: link ? {
      orderId: link.tracking_id, customerId: link.customer_code, status: link.status, patientInitials: patientInitials(link.first_name, link.last_name),
      checks: await orderChecks(deps.db, link.registration_id),
    } : null,
  };
}

/**
 * Read-only order details for the partner staff member's own collection session: identifiers, consent completion
 * (mandatory count, optional choices, guardian), and the sample-information answers when the role may read them.
 * Partner staff can never sign or change consent; lifestyle answers are never shown here.
 */
export async function sessionOrderDetails(deps: Deps, actor: SessionInfo, sessionId: string, meta: AuditMeta) {
  const s = await ownOpenSession(deps.db, actor, sessionId, false);
  const r = (await deps.db.query<{ tracking_id: string; status: string; customer_code: string | null; collection_method: string; first_name: string; last_name: string; partner_ref: string | null }>(
    `SELECT r.tracking_id, r.status, u.customer_code, r.collection_method, p.first_name, p.last_name,
            (SELECT o.external_ref FROM order_partner_refs o WHERE o.registration_id = r.id AND o.superseded_at IS NULL LIMIT 1) AS partner_ref
       FROM registrations r JOIN users u ON u.id = r.account_user_id JOIN patients p ON p.id = r.patient_id WHERE r.id = $1`, [s.registration_id])).rows[0]!;
  const consent = await consentState(deps.db, s.registration_id);
  const canReadSample = actor.permissions.has('questionnaire.read_sample');
  const answers = consent && canReadSample ? (await readAnswers(deps.db, deps, s.registration_id, ['sample'])).sample : null;
  const kit = await activeKit(deps.db, s.registration_id);
  await audit(deps.db, {
    ...meta, action: 'order.partner_view', outcome: 'success', targetType: 'registration', targetId: s.registration_id,
    fieldsAccessed: ['order.identifiers', 'consent.status', ...(answers ? ['questionnaire.sample'] : [])],
  });
  const required = ['C1', 'C2', 'C3', 'C4'] as const;
  return {
    orderId: r.tracking_id, customerId: r.customer_code, status: r.status, collectionMethod: r.collection_method,
    patientInitials: patientInitials(r.first_name, r.last_name), partnerRef: r.partner_ref, kitId: kit?.kit_code ?? null,
    consent: consent ? {
      packVersion: consent.packVersion, draft: consent.draft, signedAt: consent.signedAt,
      mandatoryGiven: required.filter((k) => consent.items[k].value).length, mandatoryTotal: required.length,
      optional: { O1: consent.items.O1.value, O2: consent.items.O2.value, O3: consent.items.O3.value },
      guardian: { required: consent.signer.role === 'guardian', relationship: consent.signer.guardianRelationship, childAgreement: consent.signer.childAgreement },
    } : null,
    questionnaire: consent ? { sample: canReadSample ? answers : undefined, sampleAccess: canReadSample } : null,
    checks: await orderChecks(deps.db, s.registration_id),
  };
}

/** At collection: the order's kit is attached to the new sample and consumed (never reusable). */
export async function consumeKitForSample(tx: Queryable, registrationId: string, sampleId: string, actorUserId: string, actorRole: string | null) {
  const kit = await activeKit(tx, registrationId);
  if (!kit) return null;
  await tx.query('UPDATE samples SET kit_ref = $2 WHERE id = $1', [sampleId, kit.kit_id]);
  await tx.query(`UPDATE kits SET status = 'consumed', status_changed_at = now() WHERE id = $1`, [kit.kit_id]);
  await tx.query(
    `INSERT INTO kit_events (kit_id, event_type, from_status, to_status, actor_user_id, actor_role) VALUES ($1, 'consumed', $2, 'consumed', $3, $4)`,
    [kit.kit_id, kit.status, actorUserId, actorRole]);
  return kit.kit_code;
}

/** Recollection: the consumed kit stays with the rejected sample; the order needs a new kit. */
export async function releaseKitForRecollection(tx: Queryable, registrationId: string, actorUserId: string, reason: string) {
  await tx.query(
    `UPDATE kit_assignments SET released_at = now(), released_by = $2, release_reason = $3 WHERE registration_id = $1 AND released_at IS NULL`,
    [registrationId, actorUserId, `recollection: ${reason}`.slice(0, 500)]);
}
