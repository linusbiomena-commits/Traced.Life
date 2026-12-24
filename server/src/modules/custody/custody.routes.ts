import { assertLabAccess } from '../operations/lab-view.ts';
import { Hono } from 'hono';
import { z } from 'zod';
import { actorFrom, type AppContext, type AppEnv, type Deps } from '../../context.ts';
import { AppError, Errors } from '../../lib/errors.ts';
import { check, parseBody } from '../../lib/validate.ts';
import { enforceRateLimit } from '../../middleware/rate-limit.ts';
import { requirePermission } from '../../middleware/rbac.ts';
import { audit } from '../audit/audit.service.ts';
import {
  acknowledgeHandover, ACTIONS, assertBranchAccess, authorizeRecollection, correctCustody, labSampleView, loadSample,
  recordCustodyAction, REJECTION_REASONS, resolveSample, SAMPLE_STATUSES, staffSampleView, type CustodyAction,
} from './custody.service.ts';
import { CHUNK_BYTES } from '../reports/reports.service.ts';

const uuid = z.uuid();
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const idParam = (c: AppContext) => {
  const id = c.req.param('id');
  if (!id || !uuid.safeParse(id).success) throw Errors.notFound();
  return id;
};
const actionBody = z.strictObject({
  code: z.string().trim().min(1).max(300),
  // 'dispatch' (former direct partner-to-laboratory dispatch) and 'dispatch_to_mena' (D16: retired partner courier
  // dispatch) are accepted only to answer with an explicit refusal.
  action: z.enum(['dispatch', 'dispatch_to_mena', ...Object.keys(ACTIONS)] as [string, ...string[]]),
  expectedStatus: z.enum(SAMPLE_STATUSES as [string, ...string[]]),
  idempotencyKey: uuid,
  courier: z.string().trim().max(120).optional(),
  shipmentTrackingNumber: z.string().trim().max(120).optional(),
  condition: z.enum(['intact', 'damaged']).optional(),
  reasonCategory: z.enum(REJECTION_REASONS).optional(),
  remarks: z.string().trim().max(1000).optional(),
  reportDeliveryConfirmed: z.boolean().optional(),
  // Milestone 4 (manual shipment record; no courier integration).
  laboratoryId: uuid.optional(),
  shipmentReference: z.string().trim().max(120).optional(),
  custodyNote: z.string().trim().max(1000).optional(),
});
const scanBody = z.strictObject({ code: z.string().trim().min(1).max(300) });

// ---- Partner Staff (role collection_staff): branch custody (package, ready for MENA pickup, handover acknowledgement) ----
export function staffCustodyRoutes(deps: Deps) {
  const { db } = deps;
  const r = new Hono<AppEnv>();
  const branch = requirePermission(deps, 'collection.scan', 'custody.record_branch');

  /** Samples at the staff member's assigned branches that still need branch-side steps. */
  r.get('/samples', branch, async (c) => {
    const q = check(z.strictObject({ branchId: uuid.optional(), status: z.enum(['collected', 'packaged', 'ready_for_dispatch', 'picked_up_from_partner', 'dispatched_to_mena']).optional() }), c.req.query());
    const s = c.get('session')!;
    const { rows } = await db.query(
      `SELECT sm.id, sm.status, sm.status_changed_at, sm.collected_at, r.tracking_id, k.kit_code, b.code, b.name_en, b.name_ar, b.city_en, b.city_ar
         FROM samples sm JOIN registrations r ON r.id = sm.registration_id JOIN collection_branches b ON b.id = sm.branch_id LEFT JOIN kits k ON k.id = sm.kit_ref
        WHERE sm.branch_id IN (SELECT branch_id FROM staff_effective_branches WHERE user_id = $1 AND revoked_at IS NULL)
          AND ($2::uuid IS NULL OR sm.branch_id = $2) AND sm.status = ANY($3::text[])
          -- D16: picked-up / historically dispatched kits stay listed for 30 days (handover acknowledgement, reference).
          AND (sm.status NOT IN ('picked_up_from_partner', 'dispatched_to_mena') OR sm.status_changed_at > now() - interval '30 days')
        ORDER BY sm.status_changed_at DESC LIMIT 200`,
      [s.userId, q.branchId ?? null, q.status ? [q.status] : ['collected', 'packaged', 'ready_for_dispatch', 'picked_up_from_partner', 'dispatched_to_mena']]);
    return c.json({
      items: rows.map((x) => ({
        id: x.id, trackingId: x.tracking_id, kitId: x.kit_code, status: x.status, statusChangedAt: iso(x.status_changed_at), collectedAt: iso(x.collected_at),
        branch: { code: x.code, nameEn: x.name_en, nameAr: x.name_ar, cityEn: x.city_en, cityAr: x.city_ar },
      })),
    });
  });

  /** Identifies a sample from its label (QR or typed ID). Never changes its status. */
  r.post('/samples/scan', branch, async (c) => {
    const { code } = await parseBody(c, scanBody);
    const s = c.get('session')!;
    await enforceRateLimit(db, { key: `sample_scan:user:${s.userId}`, limit: 120, windowSeconds: 60 });
    const { sample, identifiedBy } = await resolveSample(db, deps, code);
    await assertBranchAccess(db, s, sample, actorFrom(c));
    await audit(db, { ...actorFrom(c), action: 'sample.scanned', outcome: 'success', targetType: 'sample', targetId: sample.id, fieldsAccessed: ['patient.age', 'patient.date_of_birth', 'patient.gender'], metadata: { identifiedBy, side: 'branch' } });
    return c.json({ sample: await staffSampleView(db, sample) });
  });

  r.post('/samples/action', branch, async (c) => {
    const body = await parseBody(c, actionBody);
    await enforceRateLimit(db, { key: `custody_action:user:${c.get('session')!.userId}`, limit: 120, windowSeconds: 3600 });
    const result = await recordCustodyAction(deps, c.get('session')!, 'branch', body as never, actorFrom(c));
    const { sample } = await resolveSample(db, deps, body.code);
    return c.json({ ...result, sample: await staffSampleView(db, sample) });
  });

  /** D16: the signed-in partner employee acknowledges that they handed this kit to LinusBio MENA (after MENA's pickup). */
  r.post('/samples/acknowledge-handover', branch, async (c) => {
    const body = await parseBody(c, z.strictObject({ code: z.string().trim().min(1).max(300), note: z.string().trim().max(1000).optional() }));
    await enforceRateLimit(db, { key: `custody_action:user:${c.get('session')!.userId}`, limit: 120, windowSeconds: 3600 });
    const result = await acknowledgeHandover(deps, c.get('session')!, body.code, body.note, actorFrom(c));
    const { sample } = await resolveSample(db, deps, body.code);
    return c.json({ ...result, sample: await staffSampleView(db, sample) });
  });

  return r;
}

// ---- Laboratory operators -----------------------------------------------------------------
export function labRoutes(deps: Deps) {
  const { db } = deps;
  const r = new Hono<AppEnv>();
  const lab = requirePermission(deps, 'custody.record_lab');

  r.get('/me', lab, async (c) => {
    const s = c.get('session')!;
    const { rows } = await db.query<{ full_name: string | null }>('SELECT full_name FROM users WHERE id = $1', [s.userId]);
    const reports = deps.config.reports;
    // K1: the laboratories this operator is assigned to (an operator without one sees no samples at all).
    const labs = (await db.query<{ code: string; name: string }>(
      `SELECT l.code, l.name FROM staff_lab_assignments a JOIN laboratories l ON l.id = a.laboratory_id
        WHERE a.user_id = $1 AND a.revoked_at IS NULL AND l.active ORDER BY l.code`, [s.userId])).rows;
    return c.json({
      operator: { name: rows[0]?.full_name ?? null, email: s.email, locale: s.locale },
      laboratories: labs,
      // Phase 9 Package 1: whether this operator can upload PDF reports here, and the limits.
      reportUpload: reports && s.permissions.has('report.upload') ? { maxBytes: reports.maxBytes, chunkBytes: CHUNK_BYTES } : null,
    });
  });

  /** Expected incoming samples, samples in the laboratory, and today's figures. Operational data only. */
  r.get('/dashboard', lab, async (c) => {
    const list = async (statuses: string[]) => (await db.query(
      `SELECT sm.id, sm.status, sm.status_changed_at, r.tracking_id, k.kit_code, b.code, b.name_en, b.name_ar, b.city_en, b.city_ar, u.customer_code,
              (SELECT o.external_ref FROM order_partner_refs o WHERE o.registration_id = r.id AND o.superseded_at IS NULL LIMIT 1) AS partner_ref,
              (SELECT a.lis_id FROM lab_accessions a WHERE a.sample_id = sm.id AND a.superseded_at IS NULL LIMIT 1) AS lis_id,
              (SELECT e.handover FROM custody_events e WHERE e.sample_id = sm.id AND e.to_status = 'dispatched' ORDER BY e.id DESC LIMIT 1) AS dispatch,
              (SELECT e.occurred_at FROM custody_events e WHERE e.sample_id = sm.id AND e.to_status = 'dispatched' ORDER BY e.id DESC LIMIT 1) AS dispatched_at
         FROM samples sm JOIN registrations r ON r.id = sm.registration_id JOIN users u ON u.id = r.account_user_id JOIN collection_branches b ON b.id = sm.branch_id LEFT JOIN kits k ON k.id = sm.kit_ref
        WHERE sm.status = ANY($1::text[])
          -- K1: only samples routed to one of this operator's laboratories (unrouted samples are never listed).
          AND sm.laboratory_id IN (SELECT a.laboratory_id FROM staff_lab_assignments a WHERE a.user_id = $2 AND a.revoked_at IS NULL)
        ORDER BY sm.status_changed_at LIMIT 200`, [statuses, c.get('session')!.userId])).rows.map((x) => ({
      id: x.id, trackingId: x.tracking_id, kitId: x.kit_code, status: x.status, statusChangedAt: iso(x.status_changed_at),
      branch: { code: x.code, nameEn: x.name_en, nameAr: x.name_ar, cityEn: x.city_en, cityAr: x.city_ar },
      // Migration 0025: the international shipment by LinusBio MENA (identifiers the laboratory may already see).
      dispatch: x.dispatch ? { courier: x.dispatch.courier ?? null, shipmentTrackingNumber: x.dispatch.shipmentTrackingNumber ?? null, at: iso(x.dispatched_at) } : null,
      identifiers: { kitId: x.kit_code, customerId: x.customer_code, orderId: x.tracking_id, partnerId: x.partner_ref ?? null, lisId: x.lis_id ?? null },
    }));
    const today = (await db.query<{ received: string; reports: string }>(
      `SELECT count(*) FILTER (WHERE e.to_status = 'received_by_laboratory') AS received, count(*) FILTER (WHERE e.to_status = 'report_available') AS reports
         FROM custody_events e JOIN samples sm ON sm.id = e.sample_id
        WHERE (e.occurred_at AT TIME ZONE 'Asia/Riyadh')::date = (now() AT TIME ZONE 'Asia/Riyadh')::date
          AND sm.laboratory_id IN (SELECT a.laboratory_id FROM staff_lab_assignments a WHERE a.user_id = $1 AND a.revoked_at IS NULL)`, [c.get('session')!.userId])).rows[0]!;
    return c.json({
      incoming: await list(['dispatched', 'in_transit']),
      inLaboratory: await list(['received_by_laboratory', 'analysis_in_progress', 'analysis_completed']),
      today: { received: Number(today.received), reportsAvailable: Number(today.reports) },
    });
  });

  r.post('/samples/scan', lab, async (c) => {
    const { code } = await parseBody(c, scanBody);
    await enforceRateLimit(db, { key: `sample_scan:user:${c.get('session')!.userId}`, limit: 120, windowSeconds: 60 });
    const { sample, identifiedBy } = await resolveSample(db, deps, code);
    await assertLabAccess(db, c.get('session')!.userId, sample); // another laboratory's sample looks unknown
    await audit(db, { ...actorFrom(c), action: 'sample.scanned', outcome: 'success', targetType: 'sample', targetId: sample.id,
      fieldsAccessed: ['patient.initials', 'patient.age', 'patient.date_of_birth', 'patient.gender', 'questionnaire.sample', 'questionnaire.residence', 'questionnaire.lifestyle'], metadata: { identifiedBy, side: 'laboratory' } });
    return c.json({ sample: await labSampleView(db, sample, deps) });
  });

  r.post('/samples/action', lab, async (c) => {
    const body = await parseBody(c, actionBody);
    await enforceRateLimit(db, { key: `custody_action:user:${c.get('session')!.userId}`, limit: 300, windowSeconds: 3600 });
    await assertLabAccess(db, c.get('session')!.userId, (await resolveSample(db, deps, body.code)).sample);
    const result = await recordCustodyAction(deps, c.get('session')!, 'laboratory', body as never, actorFrom(c));
    const { sample } = await resolveSample(db, deps, body.code);
    return c.json({ ...result, sample: await labSampleView(db, sample, deps) });
  });

  /** Samples this laboratory has handled (operational data only; K1: the operator's own laboratories only). */
  r.get('/history', lab, async (c) => {
    const q = check(z.strictObject({ status: z.enum(SAMPLE_STATUSES as [string, ...string[]]).optional(), q: z.string().trim().max(40).optional() }), c.req.query());
    const { rows } = await db.query(
      `SELECT sm.id, sm.status, sm.status_changed_at, r.tracking_id, k.kit_code, b.code,
              (SELECT max(e.occurred_at) FROM custody_events e WHERE e.sample_id = sm.id AND e.location_type = 'laboratory') AS last_lab_event
         FROM samples sm JOIN registrations r ON r.id = sm.registration_id JOIN collection_branches b ON b.id = sm.branch_id LEFT JOIN kits k ON k.id = sm.kit_ref
        WHERE EXISTS (SELECT 1 FROM custody_events e WHERE e.sample_id = sm.id AND e.location_type = 'laboratory')
          AND sm.laboratory_id IN (SELECT a.laboratory_id FROM staff_lab_assignments a WHERE a.user_id = $3 AND a.revoked_at IS NULL)
          AND ($1::text IS NULL OR sm.status = $1) AND ($2::text IS NULL OR k.kit_code = upper($2) OR r.tracking_id = upper($2))
        ORDER BY last_lab_event DESC LIMIT 200`, [q.status ?? null, q.q ?? null, c.get('session')!.userId]);
    return c.json({ items: rows.map((x) => ({ id: x.id, trackingId: x.tracking_id, kitId: x.kit_code, status: x.status, statusChangedAt: iso(x.status_changed_at), branchCode: x.code, lastLaboratoryEventAt: iso(x.last_lab_event) })) });
  });
  return r;
}

// ---- Administration: custody list, detail, correction, recollection -------------------------
export function adminCustodyRoutes(deps: Deps) {
  const { db } = deps;
  const r = new Hono<AppEnv>();
  const read = requirePermission(deps, 'registration.read_full');

  r.get('/samples', read, async (c) => {
    const q = check(z.strictObject({
      q: z.string().trim().max(60).optional(), status: z.enum(SAMPLE_STATUSES as [string, ...string[]]).optional(), branchId: uuid.optional(),
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    }), c.req.query());
    const params: unknown[] = [];
    const where: string[] = [];
    const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
    if (q.q) where.push(`(upper(k.kit_code) = upper(${p(q.q)}) OR upper(r.tracking_id) = upper(${p(q.q)}))`); // Kit ID or Order ID
    if (q.status) where.push(`sm.status = ${p(q.status)}`);
    if (q.branchId) where.push(`sm.branch_id = ${p(q.branchId)}`);
    if (q.from) where.push(`(sm.collected_at AT TIME ZONE 'Asia/Riyadh')::date >= ${p(q.from)}::date`);
    if (q.to) where.push(`(sm.collected_at AT TIME ZONE 'Asia/Riyadh')::date <= ${p(q.to)}::date`);
    const { rows } = await db.query(
      `SELECT sm.id, sm.status, sm.status_changed_at, sm.collected_at, sm.legacy_quarantined_at, r.id AS registration_id, r.tracking_id, k.kit_code, b.code, b.name_en, b.name_ar
         FROM samples sm JOIN registrations r ON r.id = sm.registration_id JOIN collection_branches b ON b.id = sm.branch_id LEFT JOIN kits k ON k.id = sm.kit_ref
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY sm.collected_at DESC LIMIT 300`, params);
    const counts = await db.query<{ status: string; n: string }>('SELECT status, count(*) AS n FROM samples GROUP BY status');
    return c.json({
      counts: Object.fromEntries(counts.rows.map((x) => [x.status, Number(x.n)])),
      items: rows.map((x) => ({ id: x.id, kitId: x.kit_code, trackingId: x.tracking_id, registrationId: x.registration_id, quarantined: Boolean(x.legacy_quarantined_at), status: x.status, statusChangedAt: iso(x.status_changed_at), collectedAt: iso(x.collected_at), branch: { code: x.code, nameEn: x.name_en, nameAr: x.name_ar } })),
    });
  });

  r.get('/samples/:id', read, async (c) => {
    const id = idParam(c);
    const s = await loadSample(db, id);
    if (!s) throw Errors.notFound();
    const events = await db.query(
      `SELECT e.id, e.event_type, e.from_status, e.to_status, e.occurred_at, e.actor_role, e.location_type, e.identified_by, e.handover, e.condition,
              e.reason_category, e.remarks, e.corrects_event_id, u.email AS recorded_by_email, b.code AS branch_code
         FROM custody_events e JOIN users u ON u.id = e.recorded_by LEFT JOIN collection_branches b ON b.id = e.branch_id
        WHERE e.sample_id = $1 ORDER BY e.id`, [id]);
    const others = await db.query(`SELECT s.id, k.kit_code, s.status FROM samples s LEFT JOIN kits k ON k.id = s.kit_ref WHERE s.registration_id = $1 ORDER BY s.collected_at, s.id`, [s.registration_id]);
    const recollection = await db.query(`SELECT a.reason, a.created_at, u.email FROM recollection_authorizations a JOIN users u ON u.id = a.authorized_by WHERE a.rejected_sample_id = $1`, [id]);
    const latest = others.rows.at(-1);
    await audit(db, { ...actorFrom(c), action: 'sample.viewed', outcome: 'success', targetType: 'sample', targetId: id });
    const sess = c.get('session')!;
    return c.json({
      sample: {
        id: s.id, kitId: s.kit_code, trackingId: s.tracking_id, registrationId: s.registration_id, sampleType: 'hair', status: s.status,
        quarantined: s.legacy_quarantined_at ? { at: iso(s.legacy_quarantined_at) } : null,
        statusChangedAt: iso(s.status_changed_at), collectedAt: iso(s.collected_at),
        branch: { code: s.b_code, nameEn: s.b_name_en, nameAr: s.b_name_ar, cityEn: s.b_city_en, cityAr: s.b_city_ar },
        events: events.rows.map((e) => ({
          id: Number(e.id), type: e.event_type, from: e.from_status, to: e.to_status, at: iso(e.occurred_at), recordedBy: e.recorded_by_email, actorRole: e.actor_role,
          locationType: e.location_type, branchCode: e.branch_code, identifiedBy: e.identified_by, handover: e.handover, condition: e.condition,
          reasonCategory: e.reason_category, remarks: e.remarks, correctsEventId: e.corrects_event_id ? Number(e.corrects_event_id) : null,
        })),
        registrationSamples: others.rows.map((x) => ({ id: x.id, kitId: x.kit_code, status: x.status })),
        recollection: recollection.rows[0] ? { reason: recollection.rows[0].reason, at: iso(recollection.rows[0].created_at), by: recollection.rows[0].email } : null,
      },
      permissions: {
        correct: sess.permissions.has('custody.correct'),
        authorizeRecollection: sess.permissions.has('registration.manage') && s.status === 'rejected' && s.reg_status === 'rejected' && latest?.id === s.id && !recollection.rows[0],
      },
    });
  });

  // K1: an unrouted sample (dispatched before a destination laboratory was required) is invisible to laboratories
  // until an administrator names its laboratory. Set once only (the database refuses a change once set), audited.
  r.post('/samples/:id/laboratory', requirePermission(deps, 'registration.read_full', 'custody.correct'), async (c) => {
    const id = c.req.param('id');
    if (!z.uuid().safeParse(id).success) throw Errors.notFound();
    const body = await parseBody(c, z.strictObject({ laboratoryId: uuid, reason: z.string().trim().min(5).max(500) }));
    const lab = (await db.query<{ code: string }>('SELECT code FROM laboratories WHERE id = $1 AND active', [body.laboratoryId])).rows[0];
    if (!lab) throw new AppError(422, 'LABORATORY_INVALID', 'Choose an active laboratory.');
    const upd = await db.query('UPDATE samples SET laboratory_id = $2 WHERE id = $1 AND laboratory_id IS NULL', [id, body.laboratoryId]);
    if (!upd.rowCount) {
      if (!(await db.query('SELECT 1 FROM samples WHERE id = $1', [id])).rowCount) throw Errors.notFound();
      throw new AppError(409, 'LABORATORY_ALREADY_SET', 'This sample already has a destination laboratory.');
    }
    await audit(db, { ...actorFrom(c), action: 'sample.laboratory_assigned', outcome: 'success', targetType: 'sample', targetId: id, metadata: { laboratory: lab.code, reason: body.reason } });
    return c.json({ assigned: true, laboratory: lab.code });
  });

  r.post('/samples/:id/correct', requirePermission(deps, 'registration.read_full', 'custody.correct'), async (c) => {
    const id = idParam(c);
    const body = await parseBody(c, z.strictObject({ eventId: z.number().int().positive(), toStatus: z.enum(SAMPLE_STATUSES as [string, ...string[]]), reason: z.string().trim().min(5).max(500) }));
    await enforceRateLimit(db, { key: `custody_correct:user:${c.get('session')!.userId}`, limit: 60, windowSeconds: 3600 });
    await correctCustody(deps, c.get('session')!, id, body as never, actorFrom(c));
    return c.json({ status: 'corrected' });
  });

  r.post('/registrations/:id/recollection', requirePermission(deps, 'registration.read_full', 'registration.manage'), async (c) => {
    const id = idParam(c);
    const body = await parseBody(c, z.strictObject({ reason: z.string().trim().min(5).max(500) }));
    await enforceRateLimit(db, { key: `recollection:user:${c.get('session')!.userId}`, limit: 30, windowSeconds: 3600 });
    return c.json({ status: 'recollection_authorized', ...(await authorizeRecollection(deps, c.get('session')!, id, body.reason, actorFrom(c))) });
  });

  return r;
}

