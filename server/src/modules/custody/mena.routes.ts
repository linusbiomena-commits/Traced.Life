// Migration 0025: LinusBio MENA Central Inventory (admin portal). Least privilege:
//   mena.view    — inventory counts and queues, shipments, logistics-level kit scan (admins: monitoring)
//   mena.pickup  — D16: physical pickup at partner branches (scan each Kit QR, confirm the pickup)
//   mena.receive — arrival at Central Inventory and inspection (accept / hold / reject)
//   mena.ship    — international shipment preparation and "Dispatch to Laboratory"
// Logistics data only: never names, initials, age, gender, birth data, answers or consent information.
import { Hono } from 'hono';
import { z } from 'zod';
import { actorFrom, type AppEnv, type Deps } from '../../context.ts';
import { AppError, Errors } from '../../lib/errors.ts';
import { check, parseBody } from '../../lib/validate.ts';
import { enforceRateLimit } from '../../middleware/rate-limit.ts';
import { requirePermission } from '../../middleware/rbac.ts';
import { audit } from '../audit/audit.service.ts';
import { resolveKit } from '../identifiers/kits.ts';
import { listKits } from '../identifiers/inventory.ts';
import { menaSampleView, recordCustodyAction, REJECTION_REASONS, resolveSample } from './custody.service.ts';
import {
  cancelShipment, dispatchShipment, getShipment, inventorySamples, inventorySummary, KIT_VIEWS, listShipments, prepareShipment, readyForShipment, SAMPLE_VIEWS,
} from './shipments.ts';
import { checkPickup, confirmPickups, pickupBranches, pickupQueue, type PickupScope } from './pickups.ts';

const uuid = z.uuid();
const MENA_ACTIONS = ['receive_at_mena', 'accept_for_shipment', 'hold_at_mena', 'reject_at_mena'] as const;

export function menaRoutes(deps: Deps) {
  const { db } = deps;
  const r = new Hono<AppEnv>();
  const view = requirePermission(deps, 'mena.view');
  const receive = requirePermission(deps, 'mena.view', 'mena.receive');
  const ship = requirePermission(deps, 'mena.view', 'mena.ship');
  const pickup = requirePermission(deps, 'mena.view', 'mena.pickup');

  r.get('/mena/summary', view, async (c) => c.json(await inventorySummary(db)));

  r.get('/mena/samples', view, async (c) => {
    const q = check(z.strictObject({ view: z.enum(Object.keys(SAMPLE_VIEWS) as [keyof typeof SAMPLE_VIEWS]) }), c.req.query());
    return c.json({ items: await inventorySamples(db, q.view) });
  });

  r.get('/mena/kits', view, async (c) => {
    const q = check(z.strictObject({ view: z.enum(Object.keys(KIT_VIEWS) as [keyof typeof KIT_VIEWS]), page: z.coerce.number().int().min(1).max(10000).optional() }), c.req.query());
    const out = [];
    for (const status of KIT_VIEWS[q.view]) out.push(...(await listKits(db, { status, page: q.page } as never)).items);
    return c.json({ items: out });
  });

  /** Scan the permanent Kit QR (or type the Kit ID): logistics view and the actions allowed now. Changes nothing. */
  r.post('/mena/scan', view, async (c) => {
    const { code } = await parseBody(c, z.strictObject({ code: z.string().trim().min(1).max(300) }));
    const s = c.get('session')!;
    await enforceRateLimit(db, { key: `mena_scan:user:${s.userId}`, limit: 240, windowSeconds: 3600 });
    const kit = await resolveKit(db, deps, code, { allowTypedPilotRange: true }); // read-only logistics lookup
    if (!kit) throw new AppError(404, 'KIT_NOT_RECOGNISED', 'This is not a recognised TRACED kit label.');
    let sample;
    try { sample = (await resolveSample(db, deps, code)).sample; } catch {
      // A kit without a collected sample: unused inventory, not a biological sample.
      const k = (await db.query<{ kit_code: string; status: string }>('SELECT kit_code, status FROM kits WHERE id = $1', [kit.id])).rows[0]!;
      return c.json({ kit: { kitId: k.kit_code, status: k.status }, sample: null });
    }
    await audit(db, { ...actorFrom(c), action: 'mena.kit_scanned', outcome: 'success', targetType: 'sample', targetId: sample.id, fieldsAccessed: ['order.identifiers', 'sample.custody'] });
    const v = await menaSampleView(db, sample);
    // Actions are offered only to holders of the matching permission (the server checks again on submit).
    return c.json({ kit: { kitId: sample.kit_code, status: 'consumed' }, sample: { ...v, allowedActions: s.permissions.has('mena.receive') ? v.allowedActions : [] } });
  });

  r.post('/mena/samples/action', receive, async (c) => {
    const body = await parseBody(c, z.strictObject({
      code: z.string().trim().min(1).max(300), action: z.enum(MENA_ACTIONS), expectedStatus: z.string().trim().max(40), idempotencyKey: uuid,
      condition: z.enum(['intact', 'damaged']).optional(), reasonCategory: z.enum(REJECTION_REASONS).optional(), remarks: z.string().trim().max(1000).optional(),
    }));
    await enforceRateLimit(db, { key: `mena_action:user:${c.get('session')!.userId}`, limit: 300, windowSeconds: 3600 });
    const result = await recordCustodyAction(deps, c.get('session')!, 'central', body as never, actorFrom(c));
    const { sample } = await resolveSample(db, deps, body.code);
    return c.json({ ...result, sample: await menaSampleView(db, sample) });
  });

  // ---- D16: Partner Pickups (physical collection at partner branches) -------------------------------------
  // 7 Dec 2026 (owner): the employee chooses the partner; kits from all of its branches are accepted. A single branch
  // (branchId) is still accepted. Exactly one of the two.
  const partnerCode = z.string().trim().regex(/^[A-Z0-9-]{2,32}$/);
  const pickupScope = (b: { branchId?: string; partner?: string }): PickupScope => {
    if ((b.branchId === undefined) === (b.partner === undefined)) throw new AppError(422, 'PICKUP_PARTNER_REQUIRED', 'Choose the partner you are collecting from.');
    return b.partner !== undefined ? { partner: b.partner } : { branchId: b.branchId! };
  };
  r.get('/mena/pickups/branches', view, async (c) => c.json({ items: await pickupBranches(db) }));
  r.get('/mena/pickups', view, async (c) => {
    const q = check(z.strictObject({
      status: z.enum(['ready', 'picked_up', 'received']).default('ready'), partner: z.string().trim().regex(/^[A-Z0-9-]{2,32}$/).optional(),
      branchId: uuid.optional(), q: z.string().trim().max(40).optional(),
    }), c.req.query());
    return c.json({ items: await pickupQueue(db, q) });
  });
  /** Verifies one scanned kit for the chosen branch. Changes nothing. */
  r.post('/mena/pickups/check', pickup, async (c) => {
    const body = await parseBody(c, z.strictObject({ branchId: uuid.optional(), partner: partnerCode.optional(), code: z.string().trim().min(1).max(300) }));
    await enforceRateLimit(db, { key: `mena_scan:user:${c.get('session')!.userId}`, limit: 240, windowSeconds: 3600 });
    const res = await checkPickup(deps, pickupScope(body), body.code);
    if (res.sampleId) await audit(db, { ...actorFrom(c), action: 'mena.pickup_checked', outcome: res.eligible ? 'success' : 'failure', targetType: 'sample', targetId: res.sampleId, metadata: { problem: res.problem } });
    const { sampleId: _omit, branchId: _b, ...out } = res;
    return c.json(out);
  });
  /** "Confirm pickup from Partner" for the scanned kits (one or several); each kit is verified and recorded on its own. */
  r.post('/mena/pickups/confirm', pickup, async (c) => {
    const body = await parseBody(c, z.strictObject({
      branchId: uuid.optional(), partner: partnerCode.optional(),
      items: z.array(z.strictObject({ code: z.string().trim().min(1).max(300), idempotencyKey: uuid, condition: z.enum(['intact', 'damaged']), remarks: z.string().trim().max(1000).optional() })).min(1).max(100),
    }));
    await enforceRateLimit(db, { key: `mena_action:user:${c.get('session')!.userId}`, limit: 300, windowSeconds: 3600 });
    return c.json(await confirmPickups(deps, c.get('session')!, pickupScope(body), body.items, actorFrom(c)));
  });

  // ---- International shipments --------------------------------------------------------------------
  r.get('/mena/laboratories', view, async (c) => c.json({ items: (await db.query('SELECT id, code, name, country FROM laboratories WHERE active ORDER BY code')).rows }));
  r.get('/mena/ready', view, async (c) => c.json({ items: await readyForShipment(db) }));
  r.get('/mena/shipments', view, async (c) => {
    const q = check(z.strictObject({ status: z.enum(['prepared', 'dispatched', 'cancelled']).optional() }), c.req.query());
    return c.json({ items: await listShipments(db, q.status) });
  });
  r.get('/mena/shipments/:id', view, async (c) => {
    const id = c.req.param('id');
    if (!uuid.safeParse(id).success) throw Errors.notFound();
    return c.json({ shipment: await getShipment(db, id) });
  });
  r.post('/mena/shipments', ship, async (c) => {
    const body = await parseBody(c, z.strictObject({
      laboratoryId: uuid, courier: z.string().trim().min(2).max(120), trackingNumber: z.string().trim().min(2).max(120),
      shipmentDate: z.iso.date(), expectedDelivery: z.iso.date().optional(), notes: z.string().trim().max(1000).optional(),
      sampleIds: z.array(uuid).min(1).max(200),
    }));
    await enforceRateLimit(db, { key: `mena_ship:user:${c.get('session')!.userId}`, limit: 120, windowSeconds: 3600 });
    return c.json({ shipment: await prepareShipment(deps, c.get('session')!, body, actorFrom(c)) }, 201);
  });
  r.post('/mena/shipments/:id/dispatch', ship, async (c) => {
    const id = c.req.param('id');
    if (!uuid.safeParse(id).success) throw Errors.notFound();
    return c.json({ shipment: await dispatchShipment(deps, c.get('session')!, id, actorFrom(c)) });
  });
  r.post('/mena/shipments/:id/cancel', ship, async (c) => {
    const id = c.req.param('id');
    if (!uuid.safeParse(id).success) throw Errors.notFound();
    const { reason } = await parseBody(c, z.strictObject({ reason: z.string().trim().min(5).max(500) }));
    return c.json({ shipment: await cancelShipment(deps, c.get('session')!, id, reason, actorFrom(c)) });
  });
  return r;
}
