import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MENA_SAMPLE_KEYS } from '../src/modules/custody/custody.service.ts';
import { ensurePartnerRef, linkTestKit } from './helpers/kits.ts';
import { menaClient, menaPickup } from './helpers/mena.ts';
import { assignBranch, customerWithRegistration, decodeQrPng, getBinary } from './helpers/registration.ts';
import { setupTestApp, type TestClient, type TestEnv } from './helpers/test-app.ts';

// Migration 0025 (owner instruction, 1 Dec 2026): Wareed → LinusBio MENA Central Inventory → courier → US laboratory.
// The same permanent Kit QR is used at every step; five business identifiers only; synthetic data only.
let t: TestEnv;
let LAB_A = '';
let LAB_B = '';
let branch: Record<string, string>;
let staff: Awaited<ReturnType<TestEnv['staff']>>;
let mena: TestClient;
let labA: Awaited<ReturnType<TestEnv['labOperator']>>;
let admin: Awaited<ReturnType<TestEnv['mfaStaff']>>;

beforeAll(async () => {
  t = await setupTestApp();
  LAB_A = await t.devLabId();
  LAB_B = (await t.db.query<{ id: string }>(`INSERT INTO laboratories (code, name, country) VALUES ('TEST-LAB-B', 'Synthetic laboratory B', 'US') RETURNING id`)).rows[0]!.id;
  branch = Object.fromEntries((await t.db.query<{ code: string; id: string }>('SELECT code, id FROM collection_branches')).rows.map((r) => [r.code, r.id]));
  staff = await t.staff(['collection_staff']);
  await assignBranch(t, staff.userId, branch['DEV-RUH-01']!);
  mena = await menaClient(t);
  labA = await t.labOperator(); // assigned to the development laboratory (LAB_A)
  admin = await t.mfaStaff(['admin']);
}, 120_000);
afterAll(async () => t.close());

/** A collected, packaged sample at DEV-RUH-01, ready for dispatch to LinusBio MENA. */
async function ready() {
  const cust = await customerWithRegistration(t, { branchId: branch['DEV-RUH-01'] });
  const png = await getBinary(t, cust.c, `/me/registrations/${cust.registration.id}/qr.png`);
  const v = (await staff.c.post('/staff/qr/validate', { code: decodeQrPng(png.body)!, branchId: branch['DEV-RUH-01'] })).body;
  const r = (await staff.c.post(`/staff/collection-sessions/${v.collectionSessionId}/identity/dev`, { outcome: 'verified' })).body;
  const kit = await linkTestKit(t, staff.c, v.collectionSessionId);
  await ensurePartnerRef(staff.c, v.collectionSessionId);
  const col = await staff.c.post(`/staff/collection-sessions/${v.collectionSessionId}/collect`, { instructionsId: r.collectionInstructions.id, checklist: r.collectionInstructions.checklist.map((i: { id: string }) => i.id) });
  expect(col.status, JSON.stringify(col.body)).toBe(200);
  for (const [action, expectedStatus] of [['package', 'collected'], ['ready_for_dispatch', 'packaged']]) {
    expect((await staff.c.post('/staff/samples/action', { code: kit.qr, action, expectedStatus, idempotencyKey: randomUUID(), ...(action === 'ready_for_dispatch' ? { condition: 'intact' } : {}) })).status).toBe(200);
  }
  return { kit, cust, sampleId: col.body.collection.sample.id as string };
}
const staffAct = (code: string, action: string, expectedStatus: string, extra: Record<string, unknown> = {}) =>
  staff.c.post('/staff/samples/action', { code, action, expectedStatus, idempotencyKey: randomUUID(), ...extra });
const menaAct = (c: TestClient, code: string, action: string, expectedStatus: string, extra: Record<string, unknown> = {}) =>
  c.post('/admin/mena/samples/action', { code, action, expectedStatus, idempotencyKey: randomUUID(), ...extra });
const today = () => new Date().toISOString().slice(0, 10);
const ship = (sampleIds: string[], laboratoryId = LAB_A, extra: Record<string, unknown> = {}) =>
  mena.post('/admin/mena/shipments', { laboratoryId, courier: 'DHL Express', trackingNumber: `AWB-${randomUUID().slice(0, 8)}`, shipmentDate: today(), sampleIds, ...extra });

describe('Wareed → LinusBio MENA → laboratory', () => {
  it('full route with the same permanent Kit QR; the laboratory sees the kit only after the international dispatch', async () => {
    const s = await ready();
    // Direct partner-to-laboratory dispatch is refused.
    expect((await staffAct(s.kit.qr, 'dispatch', 'ready_for_dispatch', { courier: 'X', shipmentTrackingNumber: 'Y', laboratoryId: LAB_A })).body.error.code).toBe('DIRECT_LAB_DISPATCH_NOT_ALLOWED');
    // MENA cannot receive before the pickup.
    expect((await menaAct(mena, s.kit.qr, 'receive_at_mena', 'ready_for_dispatch', { condition: 'intact' })).body.error.code).toBe('TRANSITION_NOT_ALLOWED');
    // D16: the partner no longer dispatches (backend refusal, courier data or not).
    expect((await staffAct(s.kit.qr, 'dispatch_to_mena', 'ready_for_dispatch', { condition: 'intact', courier: 'Wareed van', shipmentTrackingNumber: 'WRD-DOM-1' })).body.error.code).toBe('DOMESTIC_DISPATCH_RETIRED');
    // LinusBio MENA picks the kit up at the branch (Kit QR scanned; package condition; no courier).
    const d = await menaPickup(t, s.kit.qr, { remarks: 'cool box 1' });
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    expect(d.body.results[0]).toMatchObject({ ok: true, status: 'picked_up_from_partner', kitId: s.kit.kitId });
    // Collection staff cannot confirm MENA receipt (no MENA permission).
    expect((await staff.c.post('/admin/mena/samples/action', { code: s.kit.qr, action: 'receive_at_mena', expectedStatus: 'picked_up_from_partner', idempotencyKey: randomUUID(), condition: 'intact' })).status).toBe(403);
    // An admin may monitor but not receive (least privilege).
    expect((await menaAct(admin.c, s.kit.qr, 'receive_at_mena', 'picked_up_from_partner', { condition: 'intact' })).status).toBe(403);
    // Not visible to the laboratory yet.
    expect((await labA.c.post('/lab/samples/scan', { code: s.kit.qr })).body.error.code).toBe('SAMPLE_NOT_RECOGNISED');
    // MENA incoming queue lists it with the four identifiers known at this stage, never patient data.
    const queue = (await mena.get('/admin/mena/samples?view=awaiting_receipt')).body.items;
    const row = queue.find((x: { kitId: string }) => x.kitId === s.kit.kitId);
    expect(row).toMatchObject({ kitId: s.kit.kitId, orderId: s.cust.registration.trackingId, customerId: expect.stringMatching(/^CUS-SA-/), partnerId: expect.stringMatching(/^WRD-T/), originPartner: 'WAREED', status: 'picked_up_from_partner' });
    expect(row.dispatchToMena).toBeNull();
    expect(row.menaPickup).toMatchObject({ packageCondition: 'intact' });
    // Scan at MENA (Kit QR): logistics view only.
    const scan = (await mena.post('/admin/mena/scan', { code: s.kit.qr })).body.sample;
    expect(Object.keys(scan).sort()).toEqual(MENA_SAMPLE_KEYS);
    expect(scan.allowedActions).toEqual(['receive_at_mena']);
    expect(JSON.stringify(scan)).not.toMatch(/patientAge|patientGender|initials|firstName|dateOfBirth|questionnaire|consent/i);
    // Receipt (condition required), duplicate receipt refused.
    expect((await menaAct(mena, s.kit.qr, 'receive_at_mena', 'picked_up_from_partner')).body.error.code).toBe('CONDITION_REQUIRED');
    const rec = await menaAct(mena, s.kit.qr, 'receive_at_mena', 'picked_up_from_partner', { condition: 'intact', remarks: 'seal intact' });
    expect(rec.status, JSON.stringify(rec.body)).toBe(200);
    expect(rec.body.sample.menaReceipt).toMatchObject({ condition: 'intact', notes: 'seal intact' });
    expect((await menaAct(mena, s.kit.qr, 'receive_at_mena', 'picked_up_from_partner', { condition: 'intact' })).body.error.code).toBe('STATUS_CHANGED');
    // International dispatch before acceptance is refused.
    expect((await ship([s.sampleId])).body.error.code).toBe('NOT_READY_FOR_SHIPMENT');
    // Hold (reason required) blocks shipment; acceptance resolves it.
    expect((await menaAct(mena, s.kit.qr, 'hold_at_mena', 'received_at_mena')).body.error.code).toBe('REMARKS_REQUIRED');
    expect((await menaAct(mena, s.kit.qr, 'hold_at_mena', 'received_at_mena', { remarks: 'Paperwork check' })).body.status).toBe('on_hold_at_mena');
    expect((await ship([s.sampleId])).body.error.code).toBe('NOT_READY_FOR_SHIPMENT');
    // Accepting from hold records how it was resolved; the hold stays visible on the record afterwards.
    expect((await menaAct(mena, s.kit.qr, 'accept_for_shipment', 'on_hold_at_mena')).body.error.code).toBe('HOLD_RESOLUTION_REQUIRED');
    const resolved = await menaAct(mena, s.kit.qr, 'accept_for_shipment', 'on_hold_at_mena', { remarks: 'Paperwork confirmed' });
    expect(resolved.body.status).toBe('ready_for_shipment');
    expect(resolved.body.sample.menaHold).toMatchObject({ reason: 'Paperwork check' });
    // The generic action endpoint never dispatches internationally.
    expect((await menaAct(mena, s.kit.qr, 'dispatch_to_laboratory', 'ready_for_shipment')).status).toBe(422);
    // Shipment: collection staff cannot create one; MENA prepares and dispatches.
    expect((await staff.c.post('/admin/mena/shipments', { laboratoryId: LAB_A, courier: 'DHL', trackingNumber: 'X1', shipmentDate: today(), sampleIds: [s.sampleId] })).status).toBe(403);
    const sh = await ship([s.sampleId], LAB_A, { courier: 'FedEx', trackingNumber: 'FX-778899', expectedDelivery: today(), notes: 'dry ice not required' });
    expect(sh.status, JSON.stringify(sh.body)).toBe(201);
    expect(sh.body.shipment.items.map((i: { kitId: string }) => i.kitId)).toEqual([s.kit.kitId]);
    expect((await labA.c.post('/lab/samples/scan', { code: s.kit.qr })).body.error.code).toBe('SAMPLE_NOT_RECOGNISED'); // prepared ≠ dispatched
    const disp = await mena.post(`/admin/mena/shipments/${sh.body.shipment.id}/dispatch`, {});
    expect(disp.status, JSON.stringify(disp.body)).toBe(200);
    expect(disp.body.shipment).toMatchObject({ status: 'dispatched', courier: 'FedEx', trackingNumber: 'FX-778899' });
    expect((await mena.post(`/admin/mena/shipments/${sh.body.shipment.id}/dispatch`, {})).body.error.code).toBe('SHIPMENT_NOT_OPEN');
    // Laboratory: incoming queue, first scan → receipt; duplicate receipt refused.
    const dash = (await labA.c.get('/lab/dashboard')).body;
    expect(JSON.stringify(dash)).toContain(s.kit.kitId);
    const first = (await labA.c.post('/lab/samples/scan', { code: s.kit.qr })).body.sample;
    expect(first).toMatchObject({ status: 'dispatched', allowedActions: ['receive', 'reject'] });
    expect(first.dispatch).toMatchObject({ courier: 'FedEx', shipmentTrackingNumber: 'FX-778899' });
    expect(first.identifiers).toMatchObject({ kitId: s.kit.kitId, orderId: s.cust.registration.trackingId });
    const lr = await labA.c.post('/lab/samples/action', { code: s.kit.qr, action: 'receive', expectedStatus: 'dispatched', idempotencyKey: randomUUID(), condition: 'intact' });
    expect(lr.status).toBe(200);
    expect((await labA.c.post('/lab/samples/action', { code: s.kit.qr, action: 'receive', expectedStatus: 'dispatched', idempotencyKey: randomUUID(), condition: 'intact' })).body.error.code).toBe('STATUS_CHANGED');
    // Full custody history with the responsible side of each step; the customer sees no logistics internals.
    const ev = (await t.db.query<{ to_status: string; location_type: string }>('SELECT to_status, location_type FROM custody_events WHERE sample_id = $1 ORDER BY id', [s.sampleId])).rows;
    expect(ev.map((e) => `${e.location_type}:${e.to_status}`)).toEqual([
      'branch:collected', 'branch:packaged', 'branch:ready_for_dispatch', 'branch:picked_up_from_partner', 'central_inventory:received_at_mena',
      'central_inventory:on_hold_at_mena', 'central_inventory:ready_for_shipment', 'central_inventory:dispatched', 'laboratory:received_by_laboratory']);
    const mine = (await s.cust.c.get(`/me/registrations/${s.cust.registration.id}`)).body.registration;
    expect(mine.timeline.map((x: { step: string }) => x.step)).toEqual(['registration_completed', 'sample_collected', 'sample_dispatched', 'received_at_linusbio', 'sent_to_laboratory', 'received_by_laboratory']);
    expect(JSON.stringify(mine.timeline)).not.toMatch(/FedEx|FX-778899|Wareed van|Paperwork/);
    // No sixth identifier: the courier number is stored only as a logistics reference.
    expect((await t.db.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'samples' AND column_name IN ('sample_code', 'sample_seq', 'kit_id')`)).rowCount).toBe(0);
  });

  it('consolidated shipment: several kits, each keeps its own records; all-or-nothing dispatch', async () => {
    const a = await ready(); const b = await ready();
    for (const x of [a, b]) {
      await menaPickup(t, x.kit.qr);
      await menaAct(mena, x.kit.qr, 'receive_at_mena', 'picked_up_from_partner', { condition: 'intact' });
      await menaAct(mena, x.kit.qr, 'accept_for_shipment', 'received_at_mena');
    }
    const ready_ = (await mena.get('/admin/mena/ready')).body.items.map((x: { kitId: string }) => x.kitId);
    expect(ready_).toEqual(expect.arrayContaining([a.kit.kitId, b.kit.kitId]));
    const sh = await ship([a.sampleId, b.sampleId]);
    expect(sh.status).toBe(201);
    // A kit cannot be in two prepared shipments.
    expect((await ship([a.sampleId])).body.error.code).toBe('ALREADY_IN_SHIPMENT');
    // One kit put on hold after preparation: the whole dispatch is refused and nothing moves.
    await menaAct(mena, b.kit.qr, 'hold_at_mena', 'ready_for_shipment', { remarks: 'damaged outer bag' });
    expect((await mena.post(`/admin/mena/shipments/${sh.body.shipment.id}/dispatch`, {})).body.error.code).toBe('NOT_READY_FOR_SHIPMENT');
    expect((await t.db.query<{ status: string }>('SELECT status FROM samples WHERE id = $1', [a.sampleId])).rows[0]!.status).toBe('ready_for_shipment');
    // Cancel, resolve, ship again (history kept).
    expect((await mena.post(`/admin/mena/shipments/${sh.body.shipment.id}/cancel`, { reason: 'one kit on hold' })).body.shipment.status).toBe('cancelled');
    await menaAct(mena, b.kit.qr, 'accept_for_shipment', 'on_hold_at_mena', { remarks: 'resolved' });
    const sh2 = await ship([a.sampleId, b.sampleId]);
    const disp = await mena.post(`/admin/mena/shipments/${sh2.body.shipment.id}/dispatch`, {});
    expect(disp.status, JSON.stringify(disp.body)).toBe(200);
    const rows = (await t.db.query<{ registration_id: string; laboratory_id: string; status: string }>('SELECT registration_id, laboratory_id, status FROM samples WHERE id = ANY($1::uuid[])', [[a.sampleId, b.sampleId]])).rows;
    expect(rows.every((r) => r.status === 'dispatched' && r.laboratory_id === LAB_A)).toBe(true);
    expect(new Set(rows.map((r) => r.registration_id)).size).toBe(2); // records are not merged
    expect((await t.db.query('SELECT 1 FROM lab_shipment_items WHERE shipment_id = $1', [sh.body.shipment.id])).rowCount).toBe(2); // cancelled shipment kept
  });

  it('K1: another laboratory never sees a kit shipped to laboratory A; the laboratory is fixed by the shipment', async () => {
    const s = await ready();
    await menaPickup(t, s.kit.qr);
    await menaAct(mena, s.kit.qr, 'receive_at_mena', 'picked_up_from_partner', { condition: 'intact' });
    await menaAct(mena, s.kit.qr, 'accept_for_shipment', 'received_at_mena');
    const sh = await ship([s.sampleId], LAB_B);
    await mena.post(`/admin/mena/shipments/${sh.body.shipment.id}/dispatch`, {});
    expect((await labA.c.post('/lab/samples/scan', { code: s.kit.qr })).body.error.code).toBe('SAMPLE_NOT_RECOGNISED');
    expect(JSON.stringify((await labA.c.get('/lab/dashboard')).body)).not.toContain(s.kit.kitId);
    // The portal tells an operator which laboratory the account works for, or that it has none (owner report 1 Dec).
    expect((await labA.c.get('/lab/me')).body.laboratories.map((l: { code: string }) => l.code)).toContain('DEV-LAB-01');
    const unassigned = await t.mfaStaff(['lab_operator']);
    expect((await unassigned.c.get('/lab/me')).body.laboratories).toEqual([]);
  });

  it('rejection at MENA needs a reason, keeps the Kit ID and history, and the order can be recollected with a new kit', async () => {
    const s = await ready();
    await menaPickup(t, s.kit.qr, { condition: 'damaged', remarks: 'outer bag torn' });
    await menaAct(mena, s.kit.qr, 'receive_at_mena', 'picked_up_from_partner', { condition: 'damaged', remarks: 'tube cracked' });
    expect((await menaAct(mena, s.kit.qr, 'reject_at_mena', 'received_at_mena')).body.error.code).toBe('REJECTION_REASON_REQUIRED');
    expect((await menaAct(mena, s.kit.qr, 'reject_at_mena', 'received_at_mena', { reasonCategory: 'damaged_packaging' })).body.status).toBe('rejected');
    expect((await ship([s.sampleId])).body.error.code).toBe('NOT_READY_FOR_SHIPMENT');
    const rec = await admin.c.post(`/admin/registrations/${s.cust.registration.id}/recollection`, { reason: 'Damaged at MENA receipt; recollect' });
    expect(rec.status, JSON.stringify(rec.body)).toBe(200);
    expect(rec.body.rejectedKitId).toBe(s.kit.kitId);
  });

  it('legacy direct dispatch (before 0025): corrected by an appended admin event, then received at MENA and shipped to its fixed laboratory', async () => {
    const s = await ready();
    // Simulate a record created under the retired direct-dispatch workflow (as TRC-SA-00001 on the pilot).
    await t.db.query(`UPDATE samples SET status = 'dispatched', laboratory_id = $2 WHERE id = $1`, [s.sampleId, LAB_A]);
    await t.db.query(`UPDATE registrations SET status = 'dispatched' WHERE id = $1`, [s.cust.registration.id]);
    const legacy = (await t.db.query<{ id: string }>(
      `INSERT INTO custody_events (sample_id, registration_id, event_type, from_status, to_status, recorded_by, actor_role, location_type, branch_id, identified_by, handover)
       SELECT id, registration_id, 'transition', 'ready_for_dispatch', 'dispatched', collected_by, 'collection_staff', 'branch', branch_id, 'kit_qr', '{"courier":"DHL","shipmentTrackingNumber":"DHL-00001","destinationLaboratory":"DEV-LAB-01"}'
         FROM samples WHERE id = $1 RETURNING id`, [s.sampleId])).rows[0]!.id;
    // Correction: appended (never edited), with a reason; the original event stays.
    const cor = await admin.c.post(`/admin/samples/${s.sampleId}/correct`, { eventId: Number(legacy), toStatus: 'dispatched_to_mena', reason: 'Direct laboratory dispatch under the retired workflow; route via LinusBio MENA' });
    expect(cor.status, JSON.stringify(cor.body)).toBe(200);
    expect((await labA.c.post('/lab/samples/scan', { code: s.kit.qr })).body.error.code).toBe('SAMPLE_NOT_RECOGNISED'); // hidden until shipped by MENA
    expect((await menaAct(mena, s.kit.qr, 'receive_at_mena', 'dispatched_to_mena', { condition: 'intact' })).status).toBe(200);
    await menaAct(mena, s.kit.qr, 'accept_for_shipment', 'received_at_mena');
    expect((await ship([s.sampleId], LAB_B)).body.error.code).toBe('LABORATORY_FIXED');
    const sh = await ship([s.sampleId], LAB_A);
    expect((await mena.post(`/admin/mena/shipments/${sh.body.shipment.id}/dispatch`, {})).status).toBe(200);
    const ev = (await t.db.query<{ event_type: string; to_status: string }>('SELECT event_type, to_status FROM custody_events WHERE sample_id = $1 ORDER BY id', [s.sampleId])).rows;
    expect(ev.map((e) => `${e.event_type}:${e.to_status}`).slice(-5)).toEqual(['transition:dispatched', 'correction:dispatched_to_mena', 'transition:received_at_mena', 'transition:ready_for_shipment', 'transition:dispatched']);
  });

  it('inventory summary uses database counts and keeps unused kits apart from collected samples', async () => {
    const sum = (await mena.get('/admin/mena/summary')).body;
    const db = (await t.db.query<{ n: string }>(`SELECT count(*) AS n FROM samples WHERE status = 'rejected' AND legacy_quarantined_at IS NULL`)).rows[0]!.n;
    expect(sum.samples.rejected).toBe(Number(db));
    expect(Object.keys(sum.kits).sort()).toEqual(['allocated', 'damaged', 'linked', 'partner_received', 'unused']);
    expect(Object.keys(sum.samples).sort()).toEqual(['at_laboratory', 'awaiting_pickup', 'awaiting_receipt', 'dispatched', 'in_transit', 'on_hold', 'ready_for_shipment', 'received', 'rejected']);
    expect((await staff.c.get('/admin/mena/summary')).status).toBe(403);
    expect((await labA.c.get('/admin/mena/summary')).status).toBe(403);
  });
  // Production incident (9 Dec 2026): "Dispatch to Laboratory" refused every production kit with KIT_QR_SCAN_REQUIRED.
  // The server re-resolved each shipment kit by its stored Kit ID, which production refuses as a TYPED pilot-range Kit ID
  // (TRC-SA-00001…00197). Kits were identified by Kit QR at MENA receipt; the shipment dispatch must accept them.
  it('dispatch works for kits inside the production pilot Kit ID range; typed Kit IDs stay refused elsewhere', async () => {
    const s = await ready();
    await menaPickup(t, s.kit.qr);
    await menaAct(mena, s.kit.qr, 'receive_at_mena', 'picked_up_from_partner', { condition: 'intact' });
    await menaAct(mena, s.kit.qr, 'accept_for_shipment', 'received_at_mena');
    const sh = await ship([s.sampleId]);
    expect(sh.status, JSON.stringify(sh.body)).toBe(201);
    t.config.pilotKitSeqMax = 1_000_000; // every kit of this run is inside the "pilot range", as in production
    try {
      expect((await staffAct(s.kit.kitId, 'package', 'collected')).body.error?.code).toBe('KIT_QR_SCAN_REQUIRED'); // guard intact
      const disp = await mena.post(`/admin/mena/shipments/${sh.body.shipment.id}/dispatch`, {});
      expect(disp.status, JSON.stringify(disp.body)).toBe(200);
      expect(disp.body.shipment.status).toBe('dispatched');
      expect((await t.db.query<{ status: string }>('SELECT status FROM samples WHERE id = $1', [s.sampleId])).rows[0]!.status).toBe('dispatched');
    } finally { t.config.pilotKitSeqMax = null; }
  });
});
