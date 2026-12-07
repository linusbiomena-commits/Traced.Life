// Phase 9 Milestone 4: collection workflows (Wareed branch, Wareed home visit, home self-collection kit), staff-led
// identity and guardian verification (approved B4 blind match), payment status, and the operational indicators that
// collection staff and customers see. Restricted synthetic pilot.
//
// Visibility rules (owner, 30 Nov 2026; supersede earlier ones):
//   * collection staff: completion INDICATORS only, never individual consent choices, signatures or answers;
//   * laboratory: questionnaire questions and answers, never consent information (lab-view.ts);
//   * authorised admins: complete records according to their permissions.
import { releaseOrderKit } from '../identifiers/kit-link.ts';
import { customerReportStage } from '../reports/review.service.ts';
import type pg from 'pg';
import type { Deps, SessionInfo } from '../../context.ts';
import { primaryRole } from '../../context.ts';
import { withTx, type Queryable } from '../../db/pool.ts';
import { AppError, Errors } from '../../lib/errors.ts';
import { audit } from '../audit/audit.service.ts';
import { consentState, orderChecks, readAnswers, saveAnswers, type OrderChecks } from '../consents/pack.ts';
import { activeLisId, patientInitials } from '../identifiers/identifiers.service.ts';
import { resolveKit } from '../identifiers/kits.ts';
import { activeKit } from '../identifiers/kit-link.ts';
import { ageParts, riyadhToday } from '../registrations/rules.ts';
import { readHomeLocation } from '../registrations/home-location.ts';
import { recordInitialCustody } from '../custody/custody.service.ts';

type AuditMeta = { actorUserId: string | null; actorRole: string | null; ip: string | null; userAgent: string | null; requestId: string };
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const conflict = (code: string, message: string, details?: Record<string, unknown>) => new AppError(409, code, message, details);
const invalid = (code: string, message: string) => new AppError(422, code, message);

async function assignedBranch(db: Queryable, userId: string, branchId: string): Promise<boolean> {
  return Boolean((await db.query('SELECT 1 FROM staff_effective_branches WHERE user_id = $1 AND branch_id = $2 AND revoked_at IS NULL', [userId, branchId])).rowCount);
}

/**
 * 7 Dec 2026: who may see and arrange Wareed home visits that have NO branch yet: home-visit coordinators with an active
 * assignment to an active partner branch that offers TRACED home visits. Ordinary collection staff never see them.
 */
export async function coordinatesUnassignedVisits(db: Queryable, userId: string): Promise<boolean> {
  return Boolean((await db.query(
    `SELECT 1 FROM user_roles ur JOIN users u ON u.id = ur.user_id AND u.status = 'active'
       JOIN staff_effective_branches a ON a.user_id = ur.user_id AND a.revoked_at IS NULL
       JOIN collection_branches b ON b.id = a.branch_id AND b.active AND b.traced_home AND b.partner_id IS NOT NULL
      WHERE ur.user_id = $1 AND ur.role_key = 'home_visit_coordinator' LIMIT 1`, [userId])).rowCount);
}

/** Loads an order for a branch-side actor: staff must be assigned to the order's branch; admins with the permission may act anywhere. */
async function orderForActor(tx: Queryable, actor: SessionInfo, registrationId: string, lock = false) {
  const r = (await tx.query<{ id: string; branch_id: string | null; status: string; collection_method: string; patient_id: string; tracking_id: string }>(
    `SELECT id, branch_id, status, collection_method, patient_id, tracking_id FROM registrations WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`, [registrationId])).rows[0];
  if (!r) throw Errors.notFound();
  const isAdmin = actor.roles.includes('admin') || actor.roles.includes('super_admin');
  if (isAdmin) return r;
  // A home visit without a branch: only its coordinators (see above). Otherwise staff of the order's branch.
  const allowed = r.branch_id === null
    ? r.collection_method === 'wareed_home' && (await coordinatesUnassignedVisits(tx, actor.userId))
    : await assignedBranch(tx, actor.userId, r.branch_id);
  if (!allowed) throw Errors.notFound(); // another branch's order looks unknown
  return r;
}

// ---- Identity and guardian verification (B4 blind match) -----------------------------------------

/** Name comparison that ignores case, spacing, Arabic diacritics/tatweel and common letter variants. */
export function foldName(s: string): string {
  return s.normalize('NFKC').toLocaleLowerCase('en')
    .replace(/[ً-ٰٟـ]/g, '') // harakat, superscript alef, tatweel
    .replace(/[إأآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
}

export const MAX_FAILED_PER_VISIT = 3;

export type IdentityCheckInput = {
  subject: 'patient' | 'guardian';
  documentType: 'national_id' | 'iqama' | 'passport' | 'gcc_id' | 'family_card' | 'birth_certificate';
  photoMatches: boolean;
  // patient: first + last name and birth month/year typed from the document; guardian: full name + relationship confirmed
  firstName?: string; lastName?: string; birthYear?: number; birthMonth?: number;
  fullName?: string; relationshipConfirmed?: boolean;
};

/**
 * Staff look at the original document (type only, never its number or an image), compare the photo, and type what the
 * document shows; the server compares it with the record and answers only matched / not matched (the record itself is
 * never shown). At most 3 failed attempts per person per order within 12 hours (then admin escalation); 15 checks per
 * hour per staff member (rate limit in the route). No override.
 */
export async function staffIdentityCheck(deps: Deps, actor: SessionInfo, sessionId: string, input: IdentityCheckInput, meta: AuditMeta) {
  return withTx(deps.db, async (tx) => {
    const s = (await tx.query<{ registration_id: string; staff_user_id: string; completed_at: Date | null; expired: boolean; branch_id: string }>(
      'SELECT registration_id, staff_user_id, completed_at, (expires_at <= now()) AS expired, branch_id FROM collection_sessions WHERE id = $1', [sessionId])).rows[0];
    if (!s || s.staff_user_id !== actor.userId) throw Errors.notFound();
    if (s.completed_at || s.expired) throw conflict('SESSION_CLOSED', 'This scan is no longer open. Please scan again.');
    if (!(await assignedBranch(tx, actor.userId, s.branch_id))) throw new AppError(403, 'BRANCH_NOT_AUTHORIZED', 'You are no longer assigned to this branch.');
    const reg = (await tx.query<{ patient_id: string; contact_full_name: string; first_name: string; last_name: string; by: number | null; bm: number | null; dob: string | null }>(
      `SELECT r.patient_id, r.contact_full_name, p.first_name, p.last_name, p.birth_year AS by, p.birth_month AS bm, p.date_of_birth::text AS dob
         FROM registrations r JOIN patients p ON p.id = r.patient_id WHERE r.id = $1 FOR UPDATE OF r`, [s.registration_id])).rows[0]!;
    const consent = await consentState(tx, s.registration_id);
    if (input.subject === 'guardian' && consent?.signer.role !== 'guardian') throw invalid('GUARDIAN_NOT_APPLICABLE', 'This order was signed by the customer; no guardian check is needed.');
    const failed = Number((await tx.query<{ n: string }>(
      `SELECT count(*) AS n FROM identity_verifications WHERE registration_id = $1 AND subject = $2 AND status = 'failed' AND created_at > now() - interval '12 hours'`,
      [s.registration_id, input.subject])).rows[0]!.n);
    if (failed >= MAX_FAILED_PER_VISIT) {
      await audit(tx, { ...meta, action: 'identity.attempts_exceeded', outcome: 'denied', targetType: 'registration', targetId: s.registration_id, metadata: { subject: input.subject } });
      throw conflict('IDENTITY_ATTEMPTS_EXCEEDED', 'Too many failed checks for this person. A LinusBio MENA administrator must review this order.');
    }
    let reason: string | null = null;
    if (!input.photoMatches) reason = 'photo_mismatch';
    else if (input.subject === 'patient') {
      const [year, month] = reg.dob ? [Number(reg.dob.slice(0, 4)), Number(reg.dob.slice(5, 7))] : [reg.by, reg.bm];
      if (foldName(input.firstName ?? '') !== foldName(reg.first_name) || foldName(input.lastName ?? '') !== foldName(reg.last_name)) reason = 'name_mismatch';
      else if (input.birthYear !== year || input.birthMonth !== month) reason = 'birth_mismatch';
    } else {
      if (!input.relationshipConfirmed) reason = 'relationship_not_confirmed';
      else if (foldName(input.fullName ?? '') !== foldName(reg.contact_full_name)) reason = 'name_mismatch';
    }
    const status = reason ? 'failed' : 'verified';
    await tx.query(
      `INSERT INTO identity_verifications (collection_session_id, registration_id, patient_id, method, status, patient_version_at, performed_by, subject, document_type, failure_reason)
       SELECT $1, $2, p.id, 'staff_blind_match', $3, p.updated_at, $4, $5, $6, $7 FROM patients p WHERE p.id = $8`,
      [sessionId, s.registration_id, status, actor.userId, input.subject, input.documentType, reason, reg.patient_id]);
    await audit(tx, {
      ...meta, action: 'identity.verification_recorded', outcome: reason ? 'failure' : 'success', targetType: 'registration', targetId: s.registration_id,
      metadata: { method: 'staff_blind_match', subject: input.subject, status, documentType: input.documentType, collectionSessionId: sessionId },
    });
    // The staff member learns only matched / not matched and how many attempts remain.
    return { subject: input.subject, status, attemptsLeft: reason ? Math.max(0, MAX_FAILED_PER_VISIT - failed - 1) : null };
  });
}

/** Guardian verification state for a session: verified / failed / pending, or not applicable. */
export async function guardianVerification(db: Queryable, sessionId: string | null, registrationId: string): Promise<'verified' | 'failed' | 'pending' | 'not_applicable'> {
  const c = (await db.query<{ signer_role: string }>('SELECT signer_role FROM order_consents WHERE registration_id = $1', [registrationId])).rows[0];
  if (!c || c.signer_role !== 'guardian') return 'not_applicable';
  if (!sessionId) return 'pending';
  const v = (await db.query<{ status: string }>(
    `SELECT status FROM identity_verifications WHERE collection_session_id = $1 AND subject = 'guardian' ORDER BY id DESC LIMIT 1`, [sessionId])).rows[0];
  return v ? (v.status === 'verified' ? 'verified' : 'failed') : 'pending';
}

// ---- Payment status ----------------------------------------------------------------------------------

const PAYMENT_NEXT: Record<string, string[]> = { unpaid: ['paid', 'cancelled'], paid: ['refunded', 'cancelled'], cancelled: [], refunded: [] };

export async function paymentStatus(db: Queryable, registrationId: string) {
  const p = (await db.query<{ status: string; paid_at: Date | null; reference: string | null; created_at: Date }>(
    'SELECT status, paid_at, reference, created_at FROM order_payment_events WHERE registration_id = $1 ORDER BY id DESC LIMIT 1', [registrationId])).rows[0];
  return p ? { status: p.status, paidAt: iso(p.paid_at), reference: p.reference, changedAt: iso(p.created_at) } : { status: 'unpaid', paidAt: null, reference: null, changedAt: null };
}

/** Records a payment status change. "Paid" needs valid mandatory consent (4/4 in force); no amounts, no processing. */
export async function recordPayment(deps: Deps, actor: SessionInfo, registrationId: string,
  input: { status: 'paid' | 'cancelled' | 'refunded'; paidAt?: string; reference?: string | null; note?: string | null }, meta: AuditMeta) {
  return withTx(deps.db, async (tx) => {
    const reg = await orderForActor(tx, actor, registrationId, true); // registration lock: serialises with withdrawal and collection
    const cur = await paymentStatus(tx, reg.id);
    if (!PAYMENT_NEXT[cur.status]!.includes(input.status)) throw conflict('PAYMENT_TRANSITION_NOT_ALLOWED', `A payment that is ${cur.status} cannot become ${input.status}.`, { current: cur.status });
    if (input.status === 'paid') {
      const checks = await orderChecks(tx, reg.id);
      if (!checks.paymentEligible) throw conflict('PAYMENT_NOT_ELIGIBLE', 'Payment cannot be accepted: the mandatory consent for this order is not valid.', { problems: checks.problems.filter((p) => p.startsWith('CONSENT')) });
    }
    const paidAt = input.status === 'paid' ? (input.paidAt ? new Date(input.paidAt) : new Date()) : null;
    if (paidAt && (Number.isNaN(paidAt.getTime()) || paidAt.getTime() > Date.now() + 5 * 60_000)) throw invalid('VALIDATION_FAILED', 'Enter a valid payment date and time (not in the future).');
    await tx.query(
      `INSERT INTO order_payment_events (registration_id, status, paid_at, reference, note, actor_user_id, actor_role) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [reg.id, input.status, paidAt, input.reference?.trim() || null, input.note?.trim() || null, actor.userId, primaryRole(actor.roles)]);
    await audit(tx, { ...meta, action: `payment.${input.status}`, outcome: 'success', targetType: 'registration', targetId: reg.id, metadata: { from: cur.status, to: input.status, reference: input.reference ?? null } });
    return paymentStatus(tx, reg.id);
  });
}

// ---- Wareed home visits ----------------------------------------------------------------------------------

export const HOME_VISIT_STATUSES = ['requested', 'awaiting_contact', 'contact_attempted', 'contacted', 'scheduled', 'staff_assigned', 'completed', 'cancelled', 'reschedule_required'] as const;

export async function homeVisitState(db: Queryable, registrationId: string) {
  const ev = (await db.query<{ status: string; appointment_at: Date | null; assigned_user_id: string | null; created_at: Date; name: string | null }>(
    `SELECT e.status, e.appointment_at, e.assigned_user_id, e.created_at, u.full_name AS name FROM home_visit_events e LEFT JOIN users u ON u.id = e.assigned_user_id
      WHERE e.registration_id = $1 ORDER BY e.id`, [registrationId])).rows;
  if (!ev.length) return null;
  const last = ev.at(-1)!;
  const appt = [...ev].reverse().find((e) => e.appointment_at);
  const assigned = [...ev].reverse().find((e) => e.assigned_user_id);
  return {
    status: last.status, changedAt: iso(last.created_at), appointmentAt: iso(appt?.appointment_at),
    assignedTo: assigned ? { userId: assigned.assigned_user_id, name: assigned.name } : null,
    contactAttempts: ev.filter((e) => e.status === 'contact_attempted').length,
  };
}

/** Partner staff (assigned branch) or admins record the coordination of a Wareed home visit. "completed" is set by collection. */
export async function recordHomeVisit(deps: Deps, actor: SessionInfo, registrationId: string,
  input: { status: Exclude<(typeof HOME_VISIT_STATUSES)[number], 'requested' | 'completed'>; appointmentAt?: string; assignedUserId?: string; note?: string | null }, meta: AuditMeta) {
  return withTx(deps.db, async (tx) => {
    const reg = await orderForActor(tx, actor, registrationId, true);
    if (reg.collection_method !== 'wareed_home') throw conflict('NOT_A_HOME_VISIT', 'This order is not a Wareed home visit.');
    const cur = await homeVisitState(tx, reg.id);
    if (cur && (cur.status === 'completed' || cur.status === 'cancelled')) throw conflict('HOME_VISIT_CLOSED', 'This home visit is already closed.');
    // 7 Dec 2026: the visit is arranged with the staff of ONE Wareed branch: assign the branch before scheduling or staff.
    if ((input.status === 'scheduled' || input.status === 'staff_assigned') && !reg.branch_id) {
      throw conflict('BRANCH_NOT_ASSIGNED', 'Assign the Wareed branch for this home visit first.');
    }
    let appointment: Date | null = null;
    if (input.status === 'scheduled') {
      appointment = input.appointmentAt ? new Date(input.appointmentAt) : null;
      if (!appointment || Number.isNaN(appointment.getTime())) throw invalid('VALIDATION_FAILED', 'Enter the appointment date and time.');
    }
    if (input.status === 'staff_assigned') {
      if (!input.assignedUserId) throw invalid('VALIDATION_FAILED', 'Choose the collection staff member.');
      const ok = await tx.query(
        `SELECT 1 FROM users u JOIN user_roles ur ON ur.user_id = u.id AND ur.role_key = 'collection_staff' JOIN staff_effective_branches a ON a.user_id = u.id AND a.branch_id = $2 AND a.revoked_at IS NULL
          WHERE u.id = $1 AND u.status = 'active'`, [input.assignedUserId, reg.branch_id]);
      if (!ok.rowCount) throw invalid('STAFF_NOT_AUTHORIZED', 'Only active collection staff of this branch can be assigned.');
    }
    await tx.query(
      `INSERT INTO home_visit_events (registration_id, status, appointment_at, assigned_user_id, note, actor_user_id, actor_role) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [reg.id, input.status, appointment, input.status === 'staff_assigned' ? input.assignedUserId : null, input.note?.trim() || null, actor.userId, primaryRole(actor.roles)]);
    await audit(tx, { ...meta, action: `home_visit.${input.status}`, outcome: 'success', targetType: 'registration', targetId: reg.id });
    return homeVisitState(tx, reg.id);
  });
}

/**
 * Home visits of the staff member's branches, with the MINIMUM contact data needed to arrange the visit. Since 7 Dec 2026
 * also the requests that have no branch yet (for coordinators who may assign one, listed first).
 */
export async function staffHomeVisits(deps: Deps, actor: SessionInfo, meta: AuditMeta) {
  const unassigned = await coordinatesUnassignedVisits(deps.db, actor.userId);
  const { rows } = await deps.db.query<{ id: string; tracking_id: string; customer_code: string | null; first_name: string; last_name: string; contact_full_name: string; contact_phone: string | null; branch_id: string | null; code: string | null; status: string }>(
    `SELECT r.id, r.tracking_id, u.customer_code, p.first_name, p.last_name, r.contact_full_name, r.contact_phone, r.branch_id, b.code, r.status
       FROM registrations r JOIN users u ON u.id = r.account_user_id JOIN patients p ON p.id = r.patient_id LEFT JOIN collection_branches b ON b.id = r.branch_id
      WHERE r.collection_method = 'wareed_home' AND r.status IN ('registration_completed', 'awaiting_sample_collection', 'sample_collected')
        AND ((r.branch_id IS NULL AND $2::boolean)
             OR EXISTS (SELECT 1 FROM staff_effective_branches a WHERE a.branch_id = r.branch_id AND a.user_id = $1 AND a.revoked_at IS NULL))
      ORDER BY (r.branch_id IS NULL) DESC, r.created_at LIMIT 200`, [actor.userId, unassigned]);
  const items = [];
  for (const r of rows) {
    items.push({
      registrationId: r.id, orderId: r.tracking_id, customerId: r.customer_code, branchId: r.branch_id, branchCode: r.code, orderStatus: r.status,
      patientInitials: patientInitials(r.first_name, r.last_name),
      contact: { name: r.contact_full_name, mobile: r.contact_phone }, // minimum contact for arranging the visit
      homeLocation: await readHomeLocation(deps.db, deps, r.id), // where the visit takes place (encrypted at rest)
      visit: await homeVisitState(deps.db, r.id), payment: await paymentStatus(deps.db, r.id), checks: indicatorChecks(await orderChecks(deps.db, r.id)),
    });
  }
  await audit(deps.db, { ...meta, action: 'home_visit.list_viewed', outcome: 'success', fieldsAccessed: ['registration.contact_full_name', 'registration.contact_phone', 'home_visit.location'], metadata: { count: items.length } });
  return items;
}

/** Branches a coordinator may assign a home visit to: their own active assignments at partner branches offering home visits. */
export async function coordinatorBranches(db: Queryable, userId: string) {
  const { rows } = await db.query<{ id: string; code: string; name_en: string; name_ar: string; city_en: string; city_ar: string }>(
    `SELECT b.id, b.code, b.name_en, b.name_ar, b.city_en, b.city_ar FROM staff_effective_branches a
       JOIN collection_branches b ON b.id = a.branch_id AND b.active AND b.traced_home AND b.partner_id IS NOT NULL
      WHERE a.user_id = $1 AND a.revoked_at IS NULL ORDER BY b.sort_order, b.code`, [userId]);
  return rows.map((b) => ({ id: b.id, code: b.code, nameEn: b.name_en, nameAr: b.name_ar, cityEn: b.city_en, cityAr: b.city_ar }));
}

/**
 * 7 Dec 2026 (owner correction): the home-visit coordinator assigns the Wareed branch of a home visit registered without
 * one, after reviewing the request, location and contact. Always an explicit choice by a person (never automatic, never
 * by proximity alone); only one of the coordinator's own branches; recorded as a first assignment (from no branch) with
 * an audit entry. Changing it afterwards is an administrator's branch transfer.
 */
export async function assignHomeVisitBranch(deps: Deps, actor: SessionInfo, registrationId: string, input: { branchId: string; note?: string | null }, meta: AuditMeta) {
  return withTx(deps.db, async (tx) => {
    const reg = await orderForActor(tx, actor, registrationId, true);
    if (reg.collection_method !== 'wareed_home') throw conflict('NOT_A_HOME_VISIT', 'This order is not a Wareed home visit.');
    if (reg.branch_id) throw conflict('BRANCH_ALREADY_ASSIGNED', 'A Wareed branch is already assigned to this home visit. An administrator can transfer it.');
    if (reg.status !== 'awaiting_sample_collection') throw conflict('REGISTRATION_INACTIVE', 'This order is no longer awaiting collection.');
    const cur = await homeVisitState(tx, reg.id);
    if (cur && (cur.status === 'completed' || cur.status === 'cancelled')) throw conflict('HOME_VISIT_CLOSED', 'This home visit is already closed.');
    const branch = (await tx.query<{ id: string; code: string }>(
      `SELECT id, code FROM collection_branches WHERE id = $1 AND active AND traced_home AND partner_id IS NOT NULL FOR SHARE`, [input.branchId])).rows[0];
    if (!branch) throw invalid('BRANCH_INACTIVE', 'Choose an active Wareed branch that offers home visits.');
    const isAdmin = actor.roles.includes('admin') || actor.roles.includes('super_admin');
    if (!isAdmin && !(await assignedBranch(tx, actor.userId, branch.id))) throw new AppError(403, 'BRANCH_NOT_AUTHORIZED', 'You can only assign one of your own branches.');
    await tx.query('UPDATE registrations SET branch_id = $2 WHERE id = $1', [reg.id, branch.id]);
    await tx.query(
      `INSERT INTO registration_branch_transfers (registration_id, from_branch_id, to_branch_id, reason, transferred_by, actor_role) VALUES ($1, NULL, $2, $3, $4, $5)`,
      [reg.id, branch.id, input.note?.trim() || 'Home visit: Wareed branch assigned by the coordinator', actor.userId, primaryRole(actor.roles)]);
    await audit(tx, { ...meta, action: 'home_visit.branch_assigned', outcome: 'success', targetType: 'registration', targetId: reg.id,
      metadata: { branch: branch.code, orderId: reg.tracking_id } });
    return { branchId: branch.id, branchCode: branch.code, visit: await homeVisitState(tx, reg.id) };
  });
}

// ---- Home self-collection kits (adults only; customer-declared) ----------------------------------------------

export const HOME_KIT_STATUSES = ['requested', 'kit_assigned', 'kit_prepared', 'kit_dispatched', 'kit_received_by_customer', 'customer_declared_collection',
  'awaiting_sample_return', 'sample_returned', 'forwarded_to_laboratory', 'cancelled'] as const;

export async function homeKitState(db: Queryable, registrationId: string) {
  const ev = (await db.query<{ status: string; courier: string | null; tracking_number: string | null; declared_at: Date | null; created_at: Date; kit_code: string | null; actor_role: string | null }>(
    `SELECT e.status, e.courier, e.tracking_number, e.declared_at, e.created_at, k.kit_code, e.actor_role FROM home_kit_events e LEFT JOIN kits k ON k.id = e.kit_id
      WHERE e.registration_id = $1 ORDER BY e.id`, [registrationId])).rows;
  if (!ev.length) return null;
  const last = ev.at(-1)!;
  const out = [...ev].reverse().find((e) => e.status === 'kit_dispatched');
  const ret = [...ev].reverse().find((e) => e.status === 'awaiting_sample_return' && e.courier);
  const decl = [...ev].reverse().find((e) => e.status === 'customer_declared_collection');
  return {
    status: last.status, changedAt: iso(last.created_at), kitId: [...ev].reverse().find((e) => e.kit_code)?.kit_code ?? null,
    outbound: out ? { courier: out.courier, trackingNumber: out.tracking_number, at: iso(out.created_at) } : null,
    return: ret ? { courier: ret.courier, trackingNumber: ret.tracking_number, at: iso(ret.created_at) } : null,
    declaredCollectionAt: iso(decl?.declared_at), // customer-declared, not staff-verified
    history: ev.map((e) => ({ status: e.status, at: iso(e.created_at), byRole: e.actor_role })),
  };
}

async function homeKitEvent(tx: Queryable, registrationId: string, status: string, actor: { userId: string | null; role: string | null },
  extra: { kitId?: string | null; courier?: string | null; trackingNumber?: string | null; declaredAt?: Date | null; note?: string | null } = {}) {
  await tx.query(
    `INSERT INTO home_kit_events (registration_id, status, kit_id, courier, tracking_number, declared_at, note, actor_user_id, actor_role) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [registrationId, status, extra.kitId ?? null, extra.courier ?? null, extra.trackingNumber?.trim() || null, extra.declaredAt ?? null, extra.note?.trim() || null, actor.userId, actor.role]);
}

/** LinusBio MENA assigns a kit from inventory to a home-kit order (not consumed, not linked elsewhere). */
export async function assignHomeKit(deps: Deps, actor: SessionInfo, registrationId: string, code: string, meta: AuditMeta) {
  return withTx(deps.db, async (tx) => {
    const reg = (await tx.query<{ id: string; collection_method: string; status: string; patient_id: string; branch_id: string | null; partner_id: string | null; tracking_id: string }>(
      `SELECT r.id, r.collection_method, r.status, r.patient_id, r.branch_id, b.partner_id, r.tracking_id FROM registrations r LEFT JOIN collection_branches b ON b.id = r.branch_id WHERE r.id = $1 FOR UPDATE OF r`, [registrationId])).rows[0];
    if (!reg) throw Errors.notFound();
    if (reg.collection_method !== 'home_kit') throw conflict('NOT_A_HOME_KIT', 'This order is not a home self-collection kit.');
    // 7 Dec 2026: a courier-returned home kit is registered without a branch; the receiving branch is assigned first
    // (Registrations → order → Assign branch), because that branch's staff receive the returned kit.
    if (!reg.branch_id) throw conflict('BRANCH_NOT_ASSIGNED', 'Assign the receiving Wareed branch to this order first.');
    if (reg.status !== 'awaiting_sample_collection') throw conflict('REGISTRATION_INACTIVE', 'A kit can only be assigned before the sample is returned.');
    if (!reg.partner_id) throw conflict('BRANCH_HAS_NO_PARTNER', 'The order’s branch is not linked to a partner organisation.');
    if (await activeKit(tx, reg.id)) throw conflict('ORDER_HAS_KIT', 'This order already has a kit.');
    const k = await resolveKit(tx, deps, code);
    if (!k) throw new AppError(404, 'KIT_NOT_RECOGNISED', 'This is not a recognised TRACED kit label.');
    const kit = (await tx.query<{ id: string; kit_code: string; status: string }>('SELECT id, kit_code, status FROM kits WHERE id = $1 FOR UPDATE', [k.id])).rows[0]!;
    if (kit.status === 'consumed') throw conflict('KIT_CONSUMED', 'This kit was already used for a sample and can never be reused.');
    if (!['generated', 'allocated', 'received'].includes(kit.status)) throw conflict('KIT_UNAVAILABLE', 'This kit is not available for a home kit.');
    await tx.query(`INSERT INTO kit_assignments (kit_id, registration_id, patient_id, partner_id, branch_id, assigned_by) VALUES ($1,$2,$3,$4,$5,$6)`,
      [kit.id, reg.id, reg.patient_id, reg.partner_id, reg.branch_id, actor.userId]);
    await tx.query(`UPDATE kits SET status = 'assigned', status_changed_at = now() WHERE id = $1`, [kit.id]);
    await tx.query(`INSERT INTO kit_events (kit_id, event_type, from_status, to_status, actor_user_id, actor_role, reason) VALUES ($1, 'linked', $2, 'assigned', $3, $4, 'home kit')`,
      [kit.id, kit.status, actor.userId, meta.actorRole]);
    await homeKitEvent(tx, reg.id, 'kit_assigned', { userId: actor.userId, role: primaryRole(actor.roles) }, { kitId: kit.id });
    await audit(tx, { ...meta, action: 'home_kit.assigned', outcome: 'success', targetType: 'registration', targetId: reg.id, metadata: { kitId: kit.kit_code, orderId: reg.tracking_id } });
    return homeKitState(tx, reg.id);
  });
}

const ADMIN_NEXT: Record<string, string[]> = { kit_assigned: ['kit_prepared'], kit_prepared: ['kit_dispatched'] };

/** Admin preparation / dispatch to the customer (manual courier + tracking number), or cancellation. */
export async function recordHomeKitAdmin(deps: Deps, actor: SessionInfo, registrationId: string,
  input: { status: 'kit_prepared' | 'kit_dispatched' | 'cancelled'; courier?: 'dhl' | 'aramex' | 'smsa' | 'other'; trackingNumber?: string; note?: string | null }, meta: AuditMeta) {
  return withTx(deps.db, async (tx) => {
    const reg = (await tx.query<{ id: string; collection_method: string }>('SELECT id, collection_method FROM registrations WHERE id = $1 FOR UPDATE', [registrationId])).rows[0];
    if (!reg) throw Errors.notFound();
    if (reg.collection_method !== 'home_kit') throw conflict('NOT_A_HOME_KIT', 'This order is not a home self-collection kit.');
    const cur = await homeKitState(tx, reg.id);
    const status = cur?.status ?? 'requested';
    if (input.status === 'cancelled') {
      if (['sample_returned', 'forwarded_to_laboratory', 'cancelled'].includes(status)) throw conflict('HOME_KIT_TRANSITION_NOT_ALLOWED', 'This home kit can no longer be cancelled.');
    } else if (!(ADMIN_NEXT[status] ?? []).includes(input.status)) {
      throw conflict('HOME_KIT_TRANSITION_NOT_ALLOWED', `A home kit that is ${status} cannot become ${input.status}.`);
    }
    if (input.status === 'kit_dispatched' && (!input.courier || !input.trackingNumber?.trim())) throw invalid('DISPATCH_DETAILS_REQUIRED', 'Enter the courier and the tracking number.');
    await homeKitEvent(tx, reg.id, input.status, { userId: actor.userId, role: primaryRole(actor.roles) },
      { courier: input.courier ?? null, trackingNumber: input.trackingNumber ?? null, note: input.note ?? null });
    // K2 (D9): a cancelled home kit releases its kit; once dispatched it may be with the customer, so it is quarantined.
    if (input.status === 'cancelled') {
      await releaseOrderKit(tx, reg.id, actor.userId, primaryRole(actor.roles), `home kit cancelled${input.note ? `: ${input.note}` : ''}`,
        !['requested', 'kit_assigned', 'kit_prepared'].includes(status));
    }
    await audit(tx, { ...meta, action: `home_kit.${input.status}`, outcome: 'success', targetType: 'registration', targetId: reg.id });
    return homeKitState(tx, reg.id);
  });
}

/**
 * Customer steps: kit received, collection DECLARED (never staff-verified), return shipment details. Declaring
 * collection needs valid mandatory consent and the required sample information without hair products in 48 h.
 */
export async function recordHomeKitCustomer(deps: Deps, userId: string, registrationId: string,
  input: { action: 'received' } | { action: 'declare_collection'; declaredAt: string; confirm: true } | { action: 'return'; courier: 'wareed' | 'dhl' | 'aramex'; trackingNumber?: string }, meta: AuditMeta) {
  return withTx(deps.db, async (tx) => {
    const reg = (await tx.query<{ id: string; collection_method: string; status: string; home_kit_handover: string | null }>(
      'SELECT id, collection_method, status, home_kit_handover FROM registrations WHERE id = $1 AND account_user_id = $2 FOR UPDATE', [registrationId, userId])).rows[0];
    if (!reg) throw Errors.notFound();
    if (reg.collection_method !== 'home_kit') throw conflict('NOT_A_HOME_KIT', 'This order is not a home self-collection kit.');
    const status = (await homeKitState(tx, reg.id))?.status ?? 'requested';
    const who = { userId, role: 'customer' };
    if (input.action === 'received') {
      if (status !== 'kit_dispatched') throw conflict('HOME_KIT_TRANSITION_NOT_ALLOWED', 'The kit has not been dispatched to you yet.');
      await homeKitEvent(tx, reg.id, 'kit_received_by_customer', who);
    } else if (input.action === 'declare_collection') {
      if (!['kit_received_by_customer', 'kit_dispatched'].includes(status)) throw conflict('HOME_KIT_TRANSITION_NOT_ALLOWED', 'Collection can be declared once you have the kit.');
      const checks = await orderChecks(tx, reg.id);
      const blocking = checks.problems.filter((p) => p !== 'KIT_NOT_LINKED');
      if (blocking.length) throw conflict(blocking[0]!, 'The order is not eligible for sample collection.', { problems: blocking });
      const at = new Date(input.declaredAt);
      if (Number.isNaN(at.getTime()) || at.getTime() > Date.now() + 5 * 60_000 || at.getTime() < Date.now() - 30 * 86_400_000) {
        throw invalid('VALIDATION_FAILED', 'Enter when you took the sample (within the last 30 days, not in the future).');
      }
      if (status === 'kit_dispatched') await homeKitEvent(tx, reg.id, 'kit_received_by_customer', who);
      await homeKitEvent(tx, reg.id, 'customer_declared_collection', who, { declaredAt: at });
      await homeKitEvent(tx, reg.id, 'awaiting_sample_return', who);
    } else {
      if (status !== 'awaiting_sample_return') throw conflict('HOME_KIT_TRANSITION_NOT_ALLOWED', 'Declare your sample collection first.');
      if (input.courier !== 'wareed' && !input.trackingNumber?.trim()) throw invalid('VALIDATION_FAILED', 'Enter the courier tracking number.');
      await homeKitEvent(tx, reg.id, 'awaiting_sample_return', who, { courier: input.courier, trackingNumber: input.courier === 'wareed' ? null : input.trackingNumber ?? null });
    }
    await audit(tx, { ...meta, action: `home_kit.customer_${input.action}`, outcome: 'success', targetType: 'registration', targetId: reg.id });
    return homeKitState(tx, reg.id);
  });
}

/**
 * Partner staff at the order's branch receive the returned kit (Wareed drop-off or courier delivery to the branch):
 * the sample is created as CUSTOMER-DECLARED (no staff collection, no staff identity check), the kit is consumed.
 */
export async function receiveReturnedHomeKit(deps: Deps, actor: SessionInfo, code: string, meta: AuditMeta) {
  return withTx(deps.db, async (tx: pg.PoolClient) => {
    const k = await resolveKit(tx, deps, code);
    if (!k) throw new AppError(404, 'KIT_NOT_RECOGNISED', 'This is not a recognised TRACED kit label for your branch.');
    const link = (await tx.query<{ registration_id: string; branch_id: string }>(
      `SELECT a.registration_id, r.branch_id FROM kit_assignments a JOIN registrations r ON r.id = a.registration_id WHERE a.kit_id = $1 AND a.released_at IS NULL`, [k.id])).rows[0];
    if (!link || !(await assignedBranch(tx, actor.userId, link.branch_id))) throw new AppError(404, 'KIT_NOT_RECOGNISED', 'This is not a recognised TRACED kit label for your branch.');
    const reg = (await tx.query<{ id: string; status: string; tracking_id: string; collection_method: string; branch_id: string }>(
      'SELECT id, status, tracking_id, collection_method, branch_id FROM registrations WHERE id = $1 FOR UPDATE', [link.registration_id])).rows[0]!;
    if (reg.collection_method !== 'home_kit') throw conflict('NOT_A_HOME_KIT', 'This kit belongs to a branch collection, not a home kit.');
    const st = await homeKitState(tx, reg.id);
    if (st?.status !== 'awaiting_sample_return') throw conflict('HOME_KIT_TRANSITION_NOT_ALLOWED', 'This home kit is not awaiting its sample return.');
    const checks = await orderChecks(tx, reg.id);
    if (!checks.canCollect) throw conflict(checks.problems[0]!, 'The order is not eligible for laboratory processing.', { problems: checks.problems });
    if (reg.status !== 'awaiting_sample_collection') throw conflict('REGISTRATION_INACTIVE', 'This order can no longer receive a sample.');
    const kit = (await tx.query<{ id: string; status: string; kit_code: string }>('SELECT id, status, kit_code FROM kits WHERE id = $1 FOR UPDATE', [k.id])).rows[0]!;
    if (kit.status !== 'assigned') throw conflict('KIT_CONSUMED', 'This kit was already used for a sample and can never be reused.');
    const declared = st.declaredCollectionAt ? new Date(st.declaredCollectionAt) : new Date();
    const sample = (await tx.query<{ id: string }>(
      `INSERT INTO samples (registration_id, branch_id, collected_by, collected_at, collection_mode, declared_collected_at, checklist, kit_ref)
       VALUES ($1, $2, $3, $4, 'customer_declared', $4, '[]'::jsonb, $5) RETURNING id`,
      [reg.id, reg.branch_id, actor.userId, declared, kit.id])).rows[0]!;
    await recordInitialCustody(tx, { id: sample.id, registrationId: reg.id, branchId: reg.branch_id }, actor.userId);
    await tx.query(`UPDATE kits SET status = 'consumed', status_changed_at = now() WHERE id = $1`, [kit.id]);
    await tx.query(`INSERT INTO kit_events (kit_id, event_type, from_status, to_status, branch_id, actor_user_id, actor_role, reason) VALUES ($1, 'consumed', 'assigned', 'consumed', $2, $3, $4, 'home kit returned')`,
      [kit.id, reg.branch_id, actor.userId, meta.actorRole]);
    await tx.query(`UPDATE registrations SET status = 'sample_collected' WHERE id = $1`, [reg.id]);
    await tx.query(`INSERT INTO registration_status_history (registration_id, from_status, to_status, changed_by, actor_role, reason) VALUES ($1, 'awaiting_sample_collection', 'sample_collected', $2, $3, 'home kit returned (customer-declared collection)')`,
      [reg.id, actor.userId, primaryRole(actor.roles)]);
    await tx.query(`UPDATE customer_qr_tokens SET status = 'used', used_at = now() WHERE registration_id = $1 AND status = 'active'`, [reg.id]);
    await homeKitEvent(tx, reg.id, 'sample_returned', { userId: actor.userId, role: primaryRole(actor.roles) });
    await audit(tx, { ...meta, action: 'home_kit.sample_returned', outcome: 'success', targetType: 'registration', targetId: reg.id, metadata: { kitId: kit.kit_code, collectionMode: 'customer_declared' } });
    return { orderId: reg.tracking_id, sample: { id: sample.id, kitId: kit.kit_code }, collectionMode: 'customer_declared' as const };
  });
}

// ---- Collection staff indicators (no answers, no choices, no signatures) ---------------------------------------

type Indicator = 'completed' | 'incomplete' | 'pending' | 'refused' | 'withdrawn' | 'renewal_required' | 'skipped' | 'partial' | 'not_applicable';

export function indicatorChecks(c: OrderChecks) {
  return { paymentEligible: c.paymentEligible, collectionEligible: c.canCollect, blockedReasons: c.problems, kitLinked: c.kitLinked };
}

/**
 * What ordinary collection staff may know about an order: identifiers, initials, age, gender and completion
 * indicators. Built from an explicit allowlist; never consent choices, signatures, documents or answers.
 */
/** The partner's own order ID (Partner ID) is required before staff collect a consent-pack order at a partner branch. */
export const partnerRefRequired = (consentPack: boolean, collectionMethod: string, branchPartnerId: string | null) =>
  consentPack && collectionMethod !== 'home_kit' && Boolean(branchPartnerId);

export async function staffOrderIndicators(db: Queryable, registrationId: string, sessionId: string | null) {
  const r = (await db.query<{ tracking_id: string; status: string; collection_method: string; customer_code: string | null; first_name: string; last_name: string; dob: string; gender: string;
    partner_ref: string | null; branch_code: string | null; branch_partner: string | null }>(
    `SELECT r.tracking_id, r.status, r.collection_method, u.customer_code, p.first_name, p.last_name, p.gender, b.code AS branch_code, b.partner_id AS branch_partner,
            patient_birth_text(p.date_of_birth, p.birth_year, p.birth_month, p.dob_precision) AS dob,
            (SELECT o.external_ref FROM order_partner_refs o WHERE o.registration_id = r.id AND o.superseded_at IS NULL LIMIT 1) AS partner_ref
       FROM registrations r JOIN users u ON u.id = r.account_user_id JOIN patients p ON p.id = r.patient_id LEFT JOIN collection_branches b ON b.id = r.branch_id WHERE r.id = $1`,
    [registrationId])).rows[0]!;
  const consent = await consentState(db, registrationId);
  const checks = await orderChecks(db, registrationId);
  const q = consent ? await readAnswersStatus(db, registrationId) : null;
  const sample = (await db.query<{ id: string; status: string; collected_at: Date; kit_code: string | null }>(
    `SELECT s.id, s.status, s.collected_at, k.kit_code FROM samples s LEFT JOIN kits k ON k.id = s.kit_ref WHERE s.registration_id = $1 ORDER BY s.collected_at DESC, s.id DESC LIMIT 1`, [registrationId])).rows[0];
  const kit = await activeKit(db, registrationId);
  const report = sample ? (await db.query<{ status: string }>('SELECT status FROM report_files WHERE sample_id = $1 ORDER BY version DESC LIMIT 1', [sample.id])).rows[0] : undefined;
  const patientIdentity = sessionId ? (await db.query<{ status: string }>(
    // Same rule as at collection: a verification made before a correction of the patient's details no longer counts.
    `SELECT CASE WHEN v.patient_version_at = p.updated_at THEN v.status ELSE 'pending' END AS status
       FROM identity_verifications v JOIN patients p ON p.id = v.patient_id
      WHERE v.collection_session_id = $1 AND v.subject = 'patient' ORDER BY v.id DESC LIMIT 1`, [sessionId])).rows[0]?.status ?? 'pending' : null;
  const required = ['C1', 'C2', 'C3', 'C4'] as const;
  const a = ageParts(r.dob, riyadhToday());
  // Session-level checks (identity, guardian, collection method) also block collection; shown with their reasons.
  const guardianV = await guardianVerification(db, sessionId, registrationId);
  const blocked: string[] = [...checks.problems];
  // 7 Dec 2026 (owner): identity and guardian document checks are no longer collection requirements.
  // D10: every staff-collected sample needs the order's linked permanent kit (enforced at collection as KIT_REQUIRED),
  // also for orders placed without the consent pack, so the screen never shows "eligible" when collection would refuse.
  if (!kit && (!sample || sample.status === 'rejected') && r.collection_method !== 'home_kit' && !blocked.includes('KIT_NOT_LINKED')) blocked.push('KIT_NOT_LINKED');
  if (r.collection_method === 'home_kit') blocked.push('COLLECTION_METHOD_HOME_KIT');
  else if (partnerRefRequired(checks.consentPack, r.collection_method, r.branch_partner) && !r.partner_ref) blocked.push('PARTNER_REF_MISSING');
  const consentIndicator: Indicator = !consent ? 'not_applicable' : checks.consent === 'withdrawn' ? 'withdrawn' : checks.consent === 'renewal_required' ? 'renewal_required' : 'completed';
  const shipment = !sample ? 'not_started' : ['collected', 'packaged', 'ready_for_dispatch'].includes(sample.status) ? sample.status : sample.status === 'rejected' ? 'rejected' : 'dispatched_or_later';
  return {
    identifiers: { kitId: kit?.kit_code ?? sample?.kit_code ?? null, customerId: r.customer_code, orderId: r.tracking_id, partnerRef: r.partner_ref, lisId: sample ? await activeLisId(db, sample.id) : null },
    patient: { initials: patientInitials(r.first_name, r.last_name), age: a ? { years: a.years, ...(a.approximate ? { approximate: true } : {}) } : null, gender: r.gender },
    collectionMethod: r.collection_method, branchCode: r.branch_code, orderStatus: r.status,
    indicators: {
      mandatoryConsent: { status: consentIndicator, given: consent ? required.filter((k) => consent.items[k].value).length : null, total: consent ? 4 : null },
      requiredQuestionnaire: (q ? (q.sampleComplete ? 'completed' : 'incomplete') : 'not_applicable') as Indicator,
      residenceSection: (q ? (q.residence ? 'completed' : 'incomplete') : 'not_applicable') as Indicator,
      optionalQuestionnaire: (q ? q.lifestyle : 'not_applicable') as Indicator,
      guardianAuthorization: (consent ? (consent.signer.role === 'guardian' ? 'completed' : 'not_applicable') : 'not_applicable') as Indicator,
      guardianVerification: guardianV,
      identityVerification: patientIdentity,
      kitAssociation: kit ? 'valid' : 'missing',
    },
    payment: { ...(await paymentStatus(db, registrationId)), eligible: checks.paymentEligible },
    collection: { eligible: blocked.length === 0, blockedReasons: blocked, status: sample ? 'collected' : 'not_collected', collectedAt: iso(sample?.collected_at) },
    shipmentStatus: shipment, laboratoryStatus: sample && !['collected', 'packaged', 'ready_for_dispatch', 'dispatched', 'in_transit'].includes(sample.status) ? sample.status : null,
    reportStatus: report ? report.status : 'not_uploaded', // upload status only (release is Milestone 5)
    homeVisit: r.collection_method === 'wareed_home' ? await homeVisitState(db, registrationId) : null,
  };
}

/** Questionnaire completion only (no answers): required complete / incomplete; optional completed / partial / skipped. */
async function readAnswersStatus(db: Queryable, registrationId: string) {
  const rows = (await db.query<{ section: string; complete: boolean }>(
    `SELECT DISTINCT ON (section) section, complete FROM questionnaire_answers WHERE registration_id = $1 ORDER BY section, id DESC`, [registrationId])).rows;
  const s = rows.find((x) => x.section === 'sample');
  const l = rows.find((x) => x.section === 'lifestyle');
  return { sampleComplete: Boolean(s?.complete), residence: Boolean(rows.find((x) => x.section === 'residence')), lifestyle: !l ? 'skipped' : l.complete ? 'completed' : 'partial' };
}

// ---- Customer order progress (own orders) ---------------------------------------------------------------------------

export async function customerOrderProgress(deps: Deps, registrationId: string) {
  const db = deps.db;
  const reg = (await db.query<{ collection_method: string; home_kit_handover: string | null; status: string }>(
    'SELECT collection_method, home_kit_handover, status FROM registrations WHERE id = $1', [registrationId])).rows[0]!;
  const checks = await orderChecks(db, registrationId);
  const consent = await consentState(db, registrationId);
  const q = consent ? await readAnswers(db, deps, registrationId, ['sample', 'lifestyle']) : null;
  const sample = (await db.query<{ id: string; status: string; collected_at: Date; collection_mode: string }>(
    'SELECT id, status, collected_at, collection_mode FROM samples WHERE registration_id = $1 ORDER BY collected_at DESC, id DESC LIMIT 1', [registrationId])).rows[0];
  const dispatched = sample ? (await db.query<{ occurred_at: Date }>(`SELECT occurred_at FROM custody_events WHERE sample_id = $1 AND to_status = 'dispatched' ORDER BY id DESC LIMIT 1`, [sample.id])).rows[0] : undefined;
  const received = sample ? (await db.query<{ occurred_at: Date }>(`SELECT occurred_at FROM custody_events WHERE sample_id = $1 AND to_status = 'received_by_laboratory' ORDER BY id DESC LIMIT 1`, [sample.id])).rows[0] : undefined;
  return {
    collectionMethod: reg.collection_method, homeKitHandover: reg.home_kit_handover,
    consent: !consent ? 'not_applicable' : checks.consent,
    requiredQuestionnaire: !consent ? 'not_applicable' : q?.sample?.complete ? 'completed' : 'incomplete',
    optionalQuestionnaire: !consent ? 'not_applicable' : !q?.lifestyle ? 'skipped' : q.lifestyle.complete ? 'completed' : 'partial',
    payment: (await paymentStatus(db, registrationId)).status,
    homeVisit: reg.collection_method === 'wareed_home' ? await homeVisitState(db, registrationId).then((v) => v && { status: v.status, appointmentAt: v.appointmentAt }) : null,
    homeKit: reg.collection_method === 'home_kit' ? await homeKitState(db, registrationId).then((k) => k && { status: k.status, kitId: k.kitId, outbound: k.outbound, return: k.return, declaredCollectionAt: k.declaredCollectionAt }) : null,
    collection: sample ? { at: iso(sample.collected_at), mode: sample.collection_mode } : null,
    // Migration 0025: received at LinusBio MENA for shipment preparation (date only; no logistics internals).
    preparation: sample ? await db.query<{ occurred_at: Date }>(`SELECT occurred_at FROM custody_events WHERE sample_id = $1 AND to_status = 'received_at_mena' ORDER BY id DESC LIMIT 1`, [sample.id]).then((r) => (r.rows[0] ? { receivedAt: iso(r.rows[0].occurred_at) } : null)) : null,
    shipment: dispatched ? { dispatchedAt: iso(dispatched.occurred_at) } : null,
    laboratory: received ? { receivedAt: iso(received.occurred_at), status: sample!.status } : null,
    reportAvailable: sample?.status === 'report_available',
    // Milestone 5: report stage (uploaded → under review → physician review → ready → released). Only an authorised
    // release makes a report available; a laboratory upload alone never completes the order.
    report: deps.config.reportRelease ? await customerReportStage(db, registrationId) : null,
  };
}

/**
 * Source rule (Part C §1): with hair products in the last 48 hours the sample is not taken. Passing time alone never
 * clears it: authorised staff record a reassessment (the customer confirms at the branch) as a NEW, append-only
 * version of section 1 (the original answer stays). Staff never read the answers: the server copies them and changes
 * only this item.
 */
export async function reassessHairProducts(deps: Deps, actor: SessionInfo, sessionId: string, meta: AuditMeta) {
  return withTx(deps.db, async (tx) => {
    const s = (await tx.query<{ registration_id: string; staff_user_id: string; completed_at: Date | null; expired: boolean; branch_id: string }>(
      'SELECT registration_id, staff_user_id, completed_at, (expires_at <= now()) AS expired, branch_id FROM collection_sessions WHERE id = $1', [sessionId])).rows[0];
    if (!s || s.staff_user_id !== actor.userId) throw Errors.notFound();
    if (s.completed_at || s.expired) throw conflict('SESSION_CLOSED', 'This scan is no longer open. Please scan again.');
    if (!(await assignedBranch(tx, actor.userId, s.branch_id))) throw new AppError(403, 'BRANCH_NOT_AUTHORIZED', 'You are no longer assigned to this branch.');
    const reg = (await tx.query<{ patient_id: string; pack: string | null }>(
      'SELECT r.patient_id, oc.pack_version_id AS pack FROM registrations r LEFT JOIN order_consents oc ON oc.registration_id = r.id WHERE r.id = $1 FOR UPDATE OF r', [s.registration_id])).rows[0]!;
    const cur = (await readAnswers(tx, deps, s.registration_id, ['sample'])).sample;
    if (!cur || !reg.pack || cur.answers.hairProducts48h !== 'yes') throw conflict('NO_REASSESSMENT_NEEDED', 'This order has no hair-product restriction to reassess.');
    await saveAnswers(tx, deps, { id: s.registration_id, patientId: reg.patient_id, packVersionId: reg.pack }, 'sample', { ...cur.answers, hairProducts48h: 'no' }, true, { userId: actor.userId, role: 'collection_staff' });
    await audit(tx, { ...meta, action: 'questionnaire.hair_products_reassessed', outcome: 'success', targetType: 'registration', targetId: s.registration_id, metadata: { collectionSessionId: sessionId } });
    return { reassessed: true };
  });
}
