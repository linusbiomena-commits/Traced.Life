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
import { staffOrderIndicators } from '../operations/operations.service.ts';
import { recordPartnerRefTx } from './identifiers.service.ts';
import { resolveKit } from './kits.ts';
import { samePartner } from '../collection/collection.service.ts';

type AuditMeta = { actorUserId: string | null; actorRole: string | null; ip: string | null; userAgent: string | null; requestId: string };

const notRecognised = () => new AppError(404, 'KIT_NOT_RECOGNISED', 'This is not a recognised TRACED kit label for your branch.');

async function staffBranches(db: Queryable, userId: string): Promise<Set<string>> {
  return new Set((await db.query<{ branch_id: string }>(
    'SELECT branch_id FROM staff_effective_branches WHERE user_id = $1 AND revoked_at IS NULL', [userId])).rows.map((r) => r.branch_id));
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
  return withTx(deps.db, (tx: pg.PoolClient) => linkKitTx(tx, deps, actor, sessionId, code, replaceReason, meta));
}

/** The kit link inside the caller's transaction. */
async function linkKitTx(tx: Queryable, deps: Deps, actor: SessionInfo, sessionId: string, code: string, replaceReason: string | undefined, meta: AuditMeta) {
  {
    const s = await ownOpenSession(tx, actor, sessionId);
    if (!s.partner_id) throw new AppError(409, 'BRANCH_HAS_NO_PARTNER', 'This branch is not linked to a partner organisation.');
    // Lock order: registration first (as everywhere else), then kits.
    const reg = (await tx.query<{ id: string; status: string; patient_id: string; tracking_id: string; branch_id: string }>(
      'SELECT id, status, patient_id, tracking_id, branch_id FROM registrations WHERE id = $1 FOR UPDATE', [s.registration_id])).rows[0]!;
    // Migration 0038: the kit is linked at the staff member's WORKING branch (the session branch). The order may have been
    // registered for another branch of the same organisation (cross-branch collection); never another organisation's.
    if (!reg.branch_id || !(await samePartner(tx, s.branch_id, reg.branch_id))) throw new AppError(403, 'BRANCH_NOT_AUTHORIZED', 'This order is for another organisation.');
    if (reg.status !== 'awaiting_sample_collection') throw new AppError(409, 'REGISTRATION_INACTIVE', 'A kit can only be linked before the sample is collected.');
    const found = await resolveKit(tx, deps, code);
    if (!found) throw notRecognised();
    const kit = (await tx.query<{ id: string; kit_code: string; status: string; partner_id: string | null; branch_id: string | null }>(
      'SELECT id, kit_code, status, partner_id, branch_id FROM kits WHERE id = $1 FOR UPDATE', [found.id])).rows[0]!;
    // Cross-partner and cross-branch kits are indistinguishable from unknown ones.
    // Migration 0041: a kit sent to the whole organisation (no branch) may be used at any of its branches.
    if ((kit.branch_id ?? s.branch_id) !== s.branch_id || kit.partner_id !== s.partner_id) throw notRecognised();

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
    // K2: a replacement link records the link it replaced (permanent lineage: old kit, new kit, same order).
    await tx.query(
      `INSERT INTO kit_assignments (kit_id, registration_id, patient_id, partner_id, branch_id, assigned_by, replaces_assignment_id) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [kit.id, reg.id, reg.patient_id, s.partner_id, s.branch_id, actor.userId, current?.assignment_id ?? null]);
    // An organisation-pool kit takes the branch where it is linked (where it physically is from now on).
    await tx.query(`UPDATE kits SET status = 'assigned', branch_id = COALESCE(branch_id, $2), status_changed_at = now() WHERE id = $1`, [kit.id, s.branch_id]);
    await tx.query(
      `INSERT INTO kit_events (kit_id, event_type, from_status, to_status, partner_id, branch_id, actor_user_id, actor_role) VALUES ($1, 'linked', 'received', 'assigned', $2, $3, $4, $5)`,
      [kit.id, s.partner_id, s.branch_id, actor.userId, meta.actorRole]);
    await audit(tx, {
      ...meta, action: current ? 'kit.relinked' : 'kit.linked', outcome: 'success', targetType: 'registration', targetId: reg.id,
      metadata: { kitId: kit.kit_code, orderId: reg.tracking_id, ...(current ? { replacedKitId: current.kit_code } : {}) },
    });
    return { kitId: kit.kit_code, orderId: reg.tracking_id, unchanged: false, ...(current ? { replacedKitId: current.kit_code } : {}) };
  }
}

/**
 * Collection staff, single "Link kit" action (owner instruction, 1 Dec 2026): the partner's own ID (Partner ID) and the
 * permanent kit are validated and saved in ONE transaction. If either fails nothing is saved (no partial Partner ID,
 * no partly linked kit). Both keep their own audit events. Repeating the same submission changes nothing.
 */
export async function linkPartnerAndKit(deps: Deps, actor: SessionInfo, sessionId: string,
  input: { partnerRef: string; code: string; replaceReason?: string; partnerRefCorrectionReason?: string }, meta: AuditMeta) {
  const res = await withTx(deps.db, async (tx: pg.PoolClient) => {
    const partner = await recordPartnerRefTx(tx, actor, sessionId, input.partnerRef, input.partnerRefCorrectionReason, meta);
    const kit = await linkKitTx(tx, deps, actor, sessionId, input.code, input.replaceReason, meta);
    return { ...kit, partnerRef: partner.partnerRef, unchanged: kit.unchanged && partner.unchanged };
  });
  return { ...res, order: await staffOrderIndicators(deps.db, (await ownOpenSession(deps.db, actor, sessionId, false)).registration_id, sessionId) };
}

/**
 * Partner staff scan a kit: its status at their branch and, when linked, the order's identifiers and completion
 * INDICATORS (final rule, 30 Nov 2026: never consent choices, signatures or questionnaire answers).
 */
export async function lookupKitForStaff(deps: Deps, actor: SessionInfo, code: string, meta: AuditMeta) {
  const k = await resolveKit(deps.db, deps, code);
  if (!k) throw notRecognised();
  const kit = (await deps.db.query<{ id: string; kit_code: string; status: string; branch_id: string | null; partner_id: string | null; code: string | null; name_en: string | null; name_ar: string | null }>(
    `SELECT k.id, k.kit_code, k.status, k.branch_id, k.partner_id, b.code, b.name_en, b.name_ar FROM kits k LEFT JOIN collection_branches b ON b.id = k.branch_id WHERE k.id = $1`, [k.id])).rows[0]!;
  const mine = await staffBranches(deps.db, actor.userId);
  // Migration 0041: a kit sent to the whole organisation is known at every branch of that organisation.
  const visible = kit.branch_id ? mine.has(kit.branch_id)
    : Boolean(kit.partner_id) && ['dispatched', 'received'].includes(kit.status)
      && Boolean((await deps.db.query('SELECT 1 FROM collection_branches WHERE id = ANY($1::uuid[]) AND partner_id = $2 LIMIT 1', [[...mine], kit.partner_id])).rowCount);
  if (!visible) throw notRecognised();
  const link = (await deps.db.query<{ registration_id: string }>(
    `SELECT a.registration_id FROM kit_assignments a WHERE a.kit_id = $1 ORDER BY a.released_at IS NULL DESC, a.id DESC LIMIT 1`, [kit.id])).rows[0];
  await audit(deps.db, { ...meta, action: 'kit.looked_up', outcome: 'success', targetType: link ? 'registration' : null, targetId: link?.registration_id ?? null, metadata: { kitId: kit.kit_code } });
  return {
    kit: { kitId: kit.kit_code, status: kit.status, branch: { code: kit.code, nameEn: kit.name_en, nameAr: kit.name_ar } },
    order: link ? await staffOrderIndicators(deps.db, link.registration_id, null) : null,
  };
}

/** Read-only order view for the staff member's own collection session: identifiers and completion indicators only. */
export async function sessionOrderDetails(deps: Deps, actor: SessionInfo, sessionId: string, meta: AuditMeta) {
  const s = await ownOpenSession(deps.db, actor, sessionId, false);
  await audit(deps.db, {
    ...meta, action: 'order.partner_view', outcome: 'success', targetType: 'registration', targetId: s.registration_id,
    fieldsAccessed: ['order.identifiers', 'patient.initials', 'order.indicators'],
  });
  return staffOrderIndicators(deps.db, s.registration_id, sessionId);
}

/** At collection: the order's kit is attached to the new sample and consumed (never reusable). */
/** The order's linked kit went with a new sample (inserted with kit_ref): it is consumed and can never be reused. */
export async function consumeKit(tx: Queryable, kit: { kit_id: string; kit_code: string; status: string }, actorUserId: string, actorRole: string | null) {
  await tx.query(`UPDATE kits SET status = 'consumed', status_changed_at = now() WHERE id = $1`, [kit.kit_id]);
  await tx.query(
    `INSERT INTO kit_events (kit_id, event_type, from_status, to_status, actor_user_id, actor_role) VALUES ($1, 'consumed', $2, 'consumed', $3, $4)`,
    [kit.kit_id, kit.status, actorUserId, actorRole]);
  return kit.kit_code;
}

/**
 * K2 (owner decisions D9, 1 Dec 2026): an order that can no longer use its kit releases it in the same transaction.
 *  - order cancelled or moved to another branch: the unused kit returns to stock ('received') at its branch;
 *  - home kit cancelled after it may have left TRACED custody: the kit is QUARANTINED ('missing'); only an
 *    administrator can recover it after confirming it is unused and uncompromised.
 * A kit with a collected sample is consumed and never released (it stays with its sample). Returns the Kit ID or null.
 */
export async function releaseOrderKit(tx: Queryable, registrationId: string, actorUserId: string, actorRole: string | null, reason: string, quarantine = false) {
  const cur = await activeKit(tx, registrationId);
  if (!cur) return null;
  await tx.query('SELECT 1 FROM kits WHERE id = $1 FOR UPDATE', [cur.kit_id]);
  const why = reason.trim().slice(0, 500);
  await tx.query('UPDATE kit_assignments SET released_at = now(), released_by = $2, release_reason = $3 WHERE id = $1', [cur.assignment_id, actorUserId, why]);
  if (cur.status === 'assigned') {
    const to = quarantine ? 'missing' : 'received';
    await tx.query('UPDATE kits SET status = $2, status_reason = $3, status_changed_at = now() WHERE id = $1', [cur.kit_id, to, why]);
    await tx.query(
      `INSERT INTO kit_events (kit_id, event_type, from_status, to_status, actor_user_id, actor_role, reason) VALUES ($1, $2, 'assigned', $3, $4, $5, $6)`,
      [cur.kit_id, quarantine ? 'quarantined' : 'unlinked', to, actorUserId, actorRole, why]);
  }
  return cur.kit_code;
}

/** Recollection: the consumed kit stays with the rejected sample; the order needs a new kit. */
export async function releaseKitForRecollection(tx: Queryable, registrationId: string, actorUserId: string, reason: string) {
  await tx.query(
    `UPDATE kit_assignments SET released_at = now(), released_by = $2, release_reason = $3 WHERE registration_id = $1 AND released_at IS NULL`,
    [registrationId, actorUserId, `recollection: ${reason}`.slice(0, 500)]);
}
