// Phase 9 Milestone 4 routes: staff (identity/guardian checks, payment, home visits, home-kit returns), admin (home kits,
// payment, complete operations record, data-rights queue) and customer (order progress, home-kit steps, Part D).
import { Hono } from 'hono';
import { z } from 'zod';
import { actorFrom, type AppContext, type AppEnv, type Deps } from '../../context.ts';
import { AppError, Errors } from '../../lib/errors.ts';
import { check, parseBody } from '../../lib/validate.ts';
import { enforceRateLimit } from '../../middleware/rate-limit.ts';
import { requirePermission, requireVerifiedEmail } from '../../middleware/rbac.ts';
import { audit } from '../audit/audit.service.ts';
import { patientInitials } from '../identifiers/identifiers.service.ts';
import { PART_D } from '../../content/consent-pack/lbm-trc-con-001-v1.0.ts'; // Part D is identical in every revision
import { readHomeLocation } from '../registrations/home-location.ts';
import {
  assignHomeKit, assignHomeVisitBranch, coordinatorBranches, customerOrderProgress, reassessHairProducts, homeKitState, homeVisitState, paymentStatus, receiveReturnedHomeKit, recordHomeKitAdmin, recordHomeKitCustomer,
  recordHomeVisit, recordPayment, staffHomeVisits, staffIdentityCheck,
} from './operations.service.ts';
import { adminRequest, adminRequests, ownRequests, REQUEST_KINDS, resolveRequest, submitRequest } from './data-rights.ts';

const uuid = z.uuid();
const idParam = (c: AppContext) => {
  const id = c.req.param('id');
  if (!id || !uuid.safeParse(id).success) throw Errors.notFound();
  return id;
};
const note = z.string().trim().min(1).max(500).nullable().optional();
const paymentBody = z.strictObject({
  status: z.enum(['paid', 'cancelled', 'refunded']),
  paidAt: z.iso.datetime({ offset: true }).optional(),
  reference: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9/._ -]{1,59}$/).nullable().optional(),
  note,
});
const homeVisitBody = z.strictObject({
  status: z.enum(['awaiting_contact', 'contact_attempted', 'contacted', 'scheduled', 'staff_assigned', 'cancelled', 'reschedule_required']),
  appointmentAt: z.iso.datetime({ offset: true }).optional(),
  assignedUserId: uuid.optional(),
  note,
});
const sessionReg = async (deps: Deps, c: AppContext) => {
  const s = (await deps.db.query<{ registration_id: string; staff_user_id: string }>('SELECT registration_id, staff_user_id FROM collection_sessions WHERE id = $1', [idParam(c)])).rows[0];
  if (!s || s.staff_user_id !== c.get('session')!.userId) throw Errors.notFound();
  return s.registration_id;
};

export function staffOperationRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();
  const { db } = deps;
  const collect = requirePermission(deps, 'collection.scan', 'collection.collect');

  // Staff-led identity (patient) and guardian verification: blind match, attempt limits, no override.
  r.post('/collection-sessions/:id/identity/check', collect, async (c) => {
    const id = idParam(c);
    const body = await parseBody(c, z.strictObject({
      subject: z.enum(['patient', 'guardian']),
      documentType: z.enum(['national_id', 'iqama', 'passport', 'gcc_id', 'family_card', 'birth_certificate']),
      photoMatches: z.boolean(),
      firstName: z.string().trim().max(100).optional(), lastName: z.string().trim().max(100).optional(),
      birthYear: z.number().int().min(1900).max(2100).optional(), birthMonth: z.number().int().min(1).max(12).optional(),
      fullName: z.string().trim().max(200).optional(), relationshipConfirmed: z.boolean().optional(),
    }));
    await enforceRateLimit(db, { key: `identity_check:user:${c.get('session')!.userId}`, limit: 15, windowSeconds: 3600 });
    return c.json(await staffIdentityCheck(deps, c.get('session')!, id, body, actorFrom(c)));
  });

  // Part C §1: authorised reassessment of the 48-hour hair-product restriction (customer confirms at the branch).
  r.post('/collection-sessions/:id/hair-products-reassessment', collect, async (c) => {
    await parseBody(c, z.strictObject({ customerConfirmsNoProducts48h: z.literal(true) }));
    return c.json(await reassessHairProducts(deps, c.get('session')!, idParam(c), actorFrom(c)));
  });

  r.post('/collection-sessions/:id/payment', requirePermission(deps, 'collection.scan', 'payment.record'), async (c) => {
    const regId = await sessionReg(deps, c);
    const body = await parseBody(c, paymentBody);
    await enforceRateLimit(db, { key: `payment:user:${c.get('session')!.userId}`, limit: 120, windowSeconds: 3600 });
    return c.json({ payment: await recordPayment(deps, c.get('session')!, regId, body, actorFrom(c)) });
  });

  // Wareed home visits of the staff member's branches (minimum contact data for coordination).
  const visits = requirePermission(deps, 'collection.scan', 'home_visit.manage');
  r.get('/home-visits', visits, async (c) => c.json({ items: await staffHomeVisits(deps, c.get('session')!, actorFrom(c)) }));
  r.post('/home-visits/:id/events', visits, async (c) => {
    const body = await parseBody(c, homeVisitBody);
    await enforceRateLimit(db, { key: `home_visit:user:${c.get('session')!.userId}`, limit: 240, windowSeconds: 3600 });
    return c.json({ visit: await recordHomeVisit(deps, c.get('session')!, idParam(c), body, actorFrom(c)) });
  });
  r.post('/home-visits/:id/payment', requirePermission(deps, 'collection.scan', 'payment.record', 'home_visit.manage'), async (c) => {
    const body = await parseBody(c, paymentBody);
    await enforceRateLimit(db, { key: `payment:user:${c.get('session')!.userId}`, limit: 120, windowSeconds: 3600 });
    return c.json({ payment: await recordPayment(deps, c.get('session')!, idParam(c), body, actorFrom(c)) });
  });
  // Active collection staff of the staff member's branches (to assign a home visit), with their branches (the visit's
  // branch decides who can be assigned).
  r.get('/home-visits/staff', visits, async (c) => {
    const { rows } = await db.query<{ id: string; full_name: string | null; email: string; branch_ids: string[] }>(
      `SELECT u.id, u.full_name, u.email, array_agg(DISTINCT a.branch_id)::text[] AS branch_ids FROM users u JOIN user_roles ur ON ur.user_id = u.id AND ur.role_key = 'collection_staff'
         JOIN staff_effective_branches a ON a.user_id = u.id AND a.revoked_at IS NULL
        WHERE u.status = 'active' AND a.branch_id IN (SELECT branch_id FROM staff_effective_branches WHERE user_id = $1 AND revoked_at IS NULL)
        GROUP BY u.id, u.full_name, u.email ORDER BY u.full_name`, [c.get('session')!.userId]);
    return c.json({ items: rows.map((u) => ({ id: u.id, name: u.full_name ?? u.email, branchIds: u.branch_ids })) });
  });
  // 7 Dec 2026: the coordinator's own branches that offer home visits, and the explicit branch assignment.
  r.get('/home-visits/branches', visits, async (c) => c.json({ items: await coordinatorBranches(db, c.get('session')!.userId) }));
  r.post('/home-visits/:id/branch', visits, async (c) => {
    const body = await parseBody(c, z.strictObject({ branchId: uuid, note: z.string().trim().min(5).max(500).nullable().optional() }));
    await enforceRateLimit(db, { key: `home_visit:user:${c.get('session')!.userId}`, limit: 240, windowSeconds: 3600 });
    return c.json(await assignHomeVisitBranch(deps, c.get('session')!, idParam(c), body, actorFrom(c)));
  });

  // Collection staff: the home visits assigned to them (appointment, order, initials; NO customer contact data).
  r.get('/home-visits/assigned', collect, async (c) => {
    const { rows } = await db.query<{ id: string; tracking_id: string; first_name: string; last_name: string; status: string }>(
      `SELECT r.id, r.tracking_id, p.first_name, p.last_name, r.status FROM registrations r JOIN patients p ON p.id = r.patient_id
        WHERE r.collection_method = 'wareed_home' AND r.status IN ('awaiting_sample_collection', 'sample_collected')
          AND (SELECT e.assigned_user_id FROM home_visit_events e WHERE e.registration_id = r.id AND e.assigned_user_id IS NOT NULL ORDER BY e.id DESC LIMIT 1) = $1
        ORDER BY r.created_at LIMIT 100`, [c.get('session')!.userId]);
    const items = [];
    for (const x of rows) {
      const v = await homeVisitState(db, x.id);
      items.push({ orderId: x.tracking_id, patientInitials: patientInitials(x.first_name, x.last_name), orderStatus: x.status, visit: v && { status: v.status, appointmentAt: v.appointmentAt } });
    }
    return c.json({ items });
  });

  // Home self-collection: the returned kit is received at the branch (customer-declared sample).
  r.post('/home-kits/return', collect, async (c) => {
    const body = await parseBody(c, z.strictObject({ code: z.string().trim().min(1).max(300) }));
    await enforceRateLimit(db, { key: `home_kit_return:user:${c.get('session')!.userId}`, limit: 120, windowSeconds: 3600 });
    return c.json(await receiveReturnedHomeKit(deps, c.get('session')!, body.code, actorFrom(c)));
  });

  // Destination laboratories for dispatch (operational list).
  r.get('/laboratories', requirePermission(deps, 'collection.scan', 'custody.record_branch'), async (c) => {
    const { rows } = await db.query<{ id: string; code: string; name: string }>('SELECT id, code, name FROM laboratories WHERE active ORDER BY code');
    return c.json({ items: rows });
  });
  return r;
}

export function adminOperationRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();
  const { db } = deps;
  const kits = requirePermission(deps, 'home_kit.manage');

  r.get('/home-kits', kits, async (c) => {
    const { rows } = await db.query<{ id: string; tracking_id: string; customer_code: string | null; created_at: Date; status: string; code: string | null }>(
      `SELECT r.id, r.tracking_id, u.customer_code, r.created_at, r.status, b.code FROM registrations r JOIN users u ON u.id = r.account_user_id LEFT JOIN collection_branches b ON b.id = r.branch_id
        WHERE r.collection_method = 'home_kit' ORDER BY r.created_at DESC LIMIT 200`);
    const items = [];
    for (const x of rows) items.push({ registrationId: x.id, orderId: x.tracking_id, customerId: x.customer_code, branchCode: x.code, orderStatus: x.status, createdAt: x.created_at.toISOString(), kit: await homeKitState(db, x.id) });
    return c.json({ items });
  });
  r.post('/home-kits/:id/assign', kits, async (c) => {
    const body = await parseBody(c, z.strictObject({ code: z.string().trim().min(1).max(300) }));
    return c.json({ kit: await assignHomeKit(deps, c.get('session')!, idParam(c), body.code, actorFrom(c)) });
  });
  r.post('/home-kits/:id/events', kits, async (c) => {
    const body = await parseBody(c, z.strictObject({
      status: z.enum(['kit_prepared', 'kit_dispatched', 'cancelled']), courier: z.enum(['dhl', 'aramex', 'smsa', 'other']).optional(),
      trackingNumber: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9/._ -]{1,59}$/).optional(), note,
    }));
    return c.json({ kit: await recordHomeKitAdmin(deps, c.get('session')!, idParam(c), body, actorFrom(c)) });
  });

  r.post('/registrations/:id/payment', requirePermission(deps, 'registration.read_full', 'payment.record'), async (c) => {
    const body = await parseBody(c, paymentBody);
    return c.json({ payment: await recordPayment(deps, c.get('session')!, idParam(c), body, actorFrom(c)) });
  });
  r.post('/registrations/:id/home-visit', requirePermission(deps, 'registration.read_full', 'home_visit.manage'), async (c) => {
    const body = await parseBody(c, homeVisitBody);
    return c.json({ visit: await recordHomeVisit(deps, c.get('session')!, idParam(c), body, actorFrom(c)) });
  });

  /** Complete operations record of an order (admins): payment, home visit, home kit, identity checks, data-rights requests. */
  r.get('/registrations/:id/operations', requirePermission(deps, 'registration.read_full'), async (c) => {
    const id = idParam(c);
    if (!(await db.query('SELECT 1 FROM registrations WHERE id = $1', [id])).rowCount) throw Errors.notFound();
    const iso = (d: Date | null) => (d ? d.toISOString() : null);
    const payments = (await db.query<{ status: string; paid_at: Date | null; reference: string | null; note: string | null; created_at: Date; email: string; actor_role: string | null }>(
      'SELECT e.status, e.paid_at, e.reference, e.note, e.created_at, u.email, e.actor_role FROM order_payment_events e JOIN users u ON u.id = e.actor_user_id WHERE e.registration_id = $1 ORDER BY e.id', [id])).rows;
    const visits = (await db.query<{ status: string; appointment_at: Date | null; note: string | null; created_at: Date; actor_role: string | null; assignee: string | null }>(
      'SELECT e.status, e.appointment_at, e.note, e.created_at, e.actor_role, a.full_name AS assignee FROM home_visit_events e LEFT JOIN users a ON a.id = e.assigned_user_id WHERE e.registration_id = $1 ORDER BY e.id', [id])).rows;
    const identity = (await db.query<{ subject: string; method: string; status: string; document_type: string | null; failure_reason: string | null; created_at: Date; email: string | null }>(
      'SELECT v.subject, v.method, v.status, v.document_type, v.failure_reason, v.created_at, u.email FROM identity_verifications v LEFT JOIN users u ON u.id = v.performed_by WHERE v.registration_id = $1 ORDER BY v.id', [id])).rows;
    const requests = (await db.query<{ id: string }>('SELECT id FROM data_rights_requests WHERE registration_id = $1 ORDER BY created_at', [id])).rows;
    await audit(db, { ...actorFrom(c), action: 'registration.operations_viewed', outcome: 'success', targetType: 'registration', targetId: id });
    return c.json({
      payment: { current: await paymentStatus(db, id), history: payments.map((p) => ({ status: p.status, paidAt: iso(p.paid_at), reference: p.reference, note: p.note, at: iso(p.created_at), by: p.email, role: p.actor_role })) },
      homeVisit: { current: await homeVisitState(db, id), history: visits.map((v) => ({ status: v.status, appointmentAt: iso(v.appointment_at), assignee: v.assignee, note: v.note, at: iso(v.created_at), role: v.actor_role })),
        location: await readHomeLocation(db, deps, id) },
      homeKit: await homeKitState(db, id),
      identity: identity.map((v) => ({ subject: v.subject, method: v.method, status: v.status, documentType: v.document_type, failureReason: v.failure_reason, at: iso(v.created_at), by: v.email })),
      dataRightsRequests: requests.length ? (await adminRequests(deps, false)).filter((q) => requests.some((x) => x.id === q!.id)) : [],
    });
  });

  const rights = requirePermission(deps, 'data_rights.manage');
  r.get('/data-rights', rights, async (c) => {
    const q = check(z.strictObject({ open: z.enum(['0', '1']).default('1') }), c.req.query());
    return c.json({ items: await adminRequests(deps, q.open === '1') });
  });
  r.get('/data-rights/:id', rights, async (c) => c.json({ request: await adminRequest(deps, idParam(c), actorFrom(c)) }));
  r.post('/data-rights/:id/events', rights, async (c) => {
    const body = await parseBody(c, z.strictObject({ status: z.enum(['in_review', 'completed', 'rejected']), note: z.string().trim().min(3).max(1000) }));
    return c.json({ request: await resolveRequest(deps, c.get('session')!, idParam(c), body, actorFrom(c)) });
  });
  return r;
}

export function meOperationRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();
  const { db } = deps;
  const canRead = [requireVerifiedEmail, requirePermission(deps, 'registration.read_own')] as const;
  const own = async (c: AppContext) => {
    const id = idParam(c);
    if (!(await db.query('SELECT 1 FROM registrations WHERE id = $1 AND account_user_id = $2', [id, c.get('session')!.userId])).rowCount) throw Errors.notFound();
    return id;
  };

  r.get('/registrations/:id/progress', ...canRead, async (c) => c.json({ progress: await customerOrderProgress(deps, await own(c)) }));

  r.post('/registrations/:id/home-kit', ...canRead, async (c) => {
    const id = await own(c);
    const body = await parseBody(c, z.discriminatedUnion('action', [
      z.strictObject({ action: z.literal('received') }),
      z.strictObject({ action: z.literal('declare_collection'), declaredAt: z.iso.datetime({ offset: true }), confirm: z.literal(true) }),
      z.strictObject({ action: z.literal('return'), courier: z.enum(['wareed', 'dhl', 'aramex']), trackingNumber: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9/._ -]{1,59}$/).optional() }),
    ]));
    await enforceRateLimit(db, { key: `home_kit_customer:user:${c.get('session')!.userId}`, limit: 60, windowSeconds: 3600 });
    return c.json({ homeKit: await recordHomeKitCustomer(deps, c.get('session')!.userId, id, body, actorFrom(c)) });
  });

  // Digital Part D: the form text (exact pack wording, placeholders kept), own requests, a new request.
  r.get('/data-rights/form', ...canRead, (c) => c.json({ form: PART_D }));
  r.get('/data-rights', ...canRead, async (c) => c.json({ items: await ownRequests(deps, c.get('session')!.userId) }));
  r.post('/data-rights', ...canRead, async (c) => {
    const body = await parseBody(c, z.strictObject({
      registrationId: uuid.nullable().optional(),
      requesterRole: z.enum(['customer', 'guardian']),
      requests: z.array(z.enum(REQUEST_KINDS)).min(1).max(7),
      details: z.string().trim().max(2000).nullable().optional(),
      replyChannel: z.enum(['account_email', 'account_mobile']),
      signatureName: z.string().trim().min(1).max(200),
      confirm: z.literal(true),
    }));
    await enforceRateLimit(db, { key: `data_rights:user:${c.get('session')!.userId}`, limit: 10, windowSeconds: 3600 });
    if (body.requests.includes('withdraw_required') && !body.registrationId) throw new AppError(422, 'ORDER_REQUIRED', 'Choose the order whose consent you want to withdraw.');
    return c.json({ request: await submitRequest(deps, { userId: c.get('session')!.userId }, body, actorFrom(c)) }, 201);
  });
  return r;
}
