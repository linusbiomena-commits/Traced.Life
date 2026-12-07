import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { STAFF_SAMPLE_KEYS } from '../src/modules/custody/custody.service.ts';
import { ensurePartnerRef, linkTestKit } from './helpers/kits.ts';
import { menaClient } from './helpers/mena.ts';
import { assignBranch, customerWithRegistration, decodeQrPng, getBinary } from './helpers/registration.ts';
import { setupTestApp, type TestClient, type TestEnv } from './helpers/test-app.ts';

// Owner decision D16 (6 Dec 2026): Partner Portal + LinusBio MENA physical pickup. Partner Staff mark samples ready for MENA
// pickup (no courier, no dispatch); LinusBio MENA scans each Kit QR at the branch and confirms the pickup (one kit or a
// batch, each recorded on its own), then confirms arrival at Central Inventory with a second scan. Synthetic data only.
let t: TestEnv;
let LAB = '';
let branch: Record<string, string>;
let OTHER = ''; // another branch id
let staff: Awaited<ReturnType<TestEnv['staff']>>;
let staffOther: Awaited<ReturnType<TestEnv['staff']>>;
let mena: TestClient;
let lab: Awaited<ReturnType<TestEnv['labOperator']>>;
let admin: Awaited<ReturnType<TestEnv['mfaStaff']>>;

beforeAll(async () => {
  t = await setupTestApp();
  LAB = await t.devLabId();
  branch = Object.fromEntries((await t.db.query<{ code: string; id: string }>('SELECT code, id FROM collection_branches')).rows.map((r) => [r.code, r.id]));
  OTHER = Object.entries(branch).find(([code]) => code !== 'DEV-RUH-01')![1];
  staff = await t.staff(['collection_staff']);
  await assignBranch(t, staff.userId, branch['DEV-RUH-01']!);
  staffOther = await t.staff(['collection_staff']);
  await assignBranch(t, staffOther.userId, OTHER);
  mena = await menaClient(t);
  lab = await t.labOperator();
  admin = await t.mfaStaff(['admin']);
}, 120_000);
afterAll(async () => t.close());

const RUH = () => branch['DEV-RUH-01']!;
/** A collected sample at DEV-RUH-01 (or `at` another branch with its staff), moved to `until` by Partner Staff. */
async function sample(until: 'collected' | 'packaged' | 'ready' = 'ready', at?: { branchId: string; who: TestClient }) {
  const bId = at?.branchId ?? RUH();
  const who = at?.who ?? staff.c;
  const cust = await customerWithRegistration(t, { branchId: bId });
  const png = await getBinary(t, cust.c, `/me/registrations/${cust.registration.id}/qr.png`);
  const r = (await who.post('/staff/qr/validate', { code: decodeQrPng(png.body)!, branchId: bId })).body;
  const v = r;
  const kit = await linkTestKit(t, who, v.collectionSessionId);
  await ensurePartnerRef(who, v.collectionSessionId);
  const col = await who.post(`/staff/collection-sessions/${v.collectionSessionId}/collect`, { instructionsId: r.collectionInstructions.id, checklist: r.collectionInstructions.checklist.map((i: { id: string }) => i.id) });
  expect(col.status, JSON.stringify(col.body)).toBe(200);
  if (until !== 'collected') expect((await staffAct(kit.qr, 'package', 'collected', {}, who)).status).toBe(200);
  if (until === 'ready') {
    const res = await staffAct(kit.qr, 'ready_for_dispatch', 'packaged', { condition: 'intact', remarks: 'sealed bag, cool box' }, who);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  }
  return { kit, cust, sampleId: col.body.collection.sample.id as string };
}
const staffAct = (code: string, action: string, expectedStatus: string, extra: Record<string, unknown> = {}, who: TestClient = staff.c) =>
  who.post('/staff/samples/action', { code, action, expectedStatus, idempotencyKey: randomUUID(), ...extra });
const menaAct = (code: string, action: string, expectedStatus: string, extra: Record<string, unknown> = {}) =>
  mena.post('/admin/mena/samples/action', { code, action, expectedStatus, idempotencyKey: randomUUID(), ...extra });
const confirm = (codes: string[], branchId = RUH(), who: TestClient = mena, condition = 'intact') =>
  who.post('/admin/mena/pickups/confirm', { branchId, items: codes.map((code) => ({ code, idempotencyKey: randomUUID(), condition })) });
const status = async (id: string) => (await t.db.query<{ status: string }>('SELECT status FROM samples WHERE id = $1', [id])).rows[0]!.status;
const today = () => new Date().toISOString().slice(0, 10);

describe('D16: Partner Staff mark ready for MENA pickup (no courier, no dispatch)', () => {
  it('ready requires the package condition and records the identifiers; the partner can no longer dispatch', async () => {
    const s = await sample('packaged');
    expect((await staffAct(s.kit.qr, 'ready_for_dispatch', 'packaged')).body.error.code).toBe('CONDITION_REQUIRED');
    const r = await staffAct(s.kit.qr, 'ready_for_dispatch', 'packaged', { condition: 'intact', remarks: 'bag 1' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.status).toBe('ready_for_dispatch');
    expect(Object.keys(r.body.sample).sort()).toEqual(STAFF_SAMPLE_KEYS);
    expect(r.body.sample.readyForPickup).toMatchObject({ packageCondition: 'intact', notes: 'bag 1' });
    expect(r.body.sample.allowedActions).toEqual([]); // nothing more for the partner: no dispatch action exists
    const ev = (await t.db.query<{ handover: Record<string, string>; condition: string; recorded_by: string; location_type: string }>(
      `SELECT handover, condition, recorded_by, location_type FROM custody_events WHERE sample_id = $1 AND to_status = 'ready_for_dispatch'`, [s.sampleId])).rows[0]!;
    expect(ev).toMatchObject({ condition: 'intact', recorded_by: staff.userId, location_type: 'branch' });
    expect(ev.handover).toMatchObject({ readyFor: 'mena_pickup', packagingStatus: 'packaged', custody: 'partner', originBranch: 'DEV-RUH-01', originPartner: 'WAREED',
      kitId: s.kit.kitId, orderId: s.cust.registration.trackingId, customerId: expect.stringMatching(/^CUS-SA-/), partnerId: expect.stringMatching(/^WRD-T/) });
    // The retired domestic dispatch is refused by the backend, with or without courier details; nothing changes.
    for (const extra of [{}, { condition: 'intact' }, { condition: 'intact', courier: 'SMSA', shipmentTrackingNumber: 'DOM-1' }]) {
      expect((await staffAct(s.kit.qr, 'dispatch_to_mena', 'ready_for_dispatch', extra)).body.error.code).toBe('DOMESTIC_DISPATCH_RETIRED');
    }
    expect((await staffAct(s.kit.qr, 'dispatch', 'ready_for_dispatch', { laboratoryId: LAB, courier: 'X', shipmentTrackingNumber: 'Y' })).body.error.code).toBe('DIRECT_LAB_DISPATCH_NOT_ALLOWED');
    expect((await staffAct(s.kit.qr, 'pickup_from_partner', 'ready_for_dispatch', { condition: 'intact' })).body.error.code).toBe('ACTION_NOT_ALLOWED');
    expect(await status(s.sampleId)).toBe('ready_for_dispatch');
    // Partner Staff cannot prepare or dispatch an international shipment.
    expect((await staff.c.post('/admin/mena/shipments', { laboratoryId: LAB, courier: 'DHL', trackingNumber: 'X1', shipmentDate: today(), sampleIds: [s.sampleId] })).status).toBe(403);
  });
});

describe('D16: LinusBio MENA Partner Pickups', () => {
  it('queue, branch counts and the kit check show logistics data only (database counts)', async () => {
    const s = await sample('ready');
    const b = (await mena.get('/admin/mena/pickups/branches')).body.items.find((x: { id: string }) => x.id === RUH());
    const db = (await t.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM samples WHERE branch_id = $1 AND status = 'ready_for_dispatch' AND legacy_quarantined_at IS NULL`, [RUH()])).rows[0]!.n;
    expect(b).toMatchObject({ code: 'DEV-RUH-01', partner: { code: 'WAREED' }, waiting: db });
    const q = (await mena.get(`/admin/mena/pickups?branchId=${RUH()}`)).body.items;
    const row = q.find((x: { kitId: string }) => x.kitId === s.kit.kitId);
    expect(row).toMatchObject({ status: 'ready_for_dispatch', partner: { code: 'WAREED' }, branch: { code: 'DEV-RUH-01' }, packageCondition: 'intact', notes: 'sealed bag, cool box', pickup: null });
    expect(row.readyAt).toBeTruthy();
    expect(JSON.stringify(q)).not.toMatch(/patientAge|patientGender|initials|firstName|dateOfBirth|questionnaire|consent|CUS-SA-|email/i);
    expect((await mena.get(`/admin/mena/pickups?q=${s.kit.kitId}`)).body.items.map((x: { kitId: string }) => x.kitId)).toEqual([s.kit.kitId]);
    expect((await mena.get('/admin/mena/pickups?partner=NOPE')).body.items).toEqual([]);
    expect((await mena.get(`/admin/mena/pickups?branchId=${OTHER}&q=${s.kit.kitId}`)).body.items).toEqual([]);
    // Admins may monitor the queue but not pick up; partner and lab users have no access.
    expect((await admin.c.get('/admin/mena/pickups')).status).toBe(200);
    expect((await staff.c.get('/admin/mena/pickups')).status).toBe(403);
    expect((await lab.c.get('/admin/mena/pickups')).status).toBe(403);
    // Kit check (changes nothing).
    expect((await mena.post('/admin/mena/pickups/check', { branchId: RUH(), code: s.kit.qr })).body).toMatchObject({ kitId: s.kit.kitId, eligible: true, problem: null });
    expect((await mena.post('/admin/mena/pickups/check', { branchId: OTHER, code: s.kit.qr })).body).toMatchObject({ eligible: false, problem: 'PICKUP_WRONG_BRANCH', branchCode: null });
    expect((await mena.post('/admin/mena/pickups/check', { branchId: RUH(), code: 'TRC-SA-99999' })).body).toMatchObject({ eligible: false, problem: 'KIT_NOT_RECOGNISED' });
    expect(await status(s.sampleId)).toBe('ready_for_dispatch');
  });

  it('negative cases are refused and change nothing: before packaging, before ready, wrong branch, wrong QR, wrong users', async () => {
    const col = await sample('collected');
    const pkg = await sample('packaged');
    const rdy = await sample('ready');
    const res = (await confirm([col.kit.qr, pkg.kit.qr, 'not-a-kit-label', 'TRC-SA-99999'])).body;
    expect(res.results.map((r: { error: string }) => r.error)).toEqual(['NOT_READY_FOR_PICKUP', 'NOT_READY_FOR_PICKUP', 'KIT_NOT_RECOGNISED', 'KIT_NOT_RECOGNISED']);
    expect(res).toMatchObject({ confirmed: 0, refused: 4 });
    expect(await status(col.sampleId)).toBe('collected');
    expect(await status(pkg.sampleId)).toBe('packaged');
    // Unauthorised branch: the kit belongs to DEV-RUH-01.
    expect((await confirm([rdy.kit.qr], OTHER)).body.results[0]).toMatchObject({ ok: false, error: 'PICKUP_WRONG_BRANCH', kitId: null });
    // Partner, lab and admin users cannot confirm a pickup (frontend AND backend).
    expect((await confirm([rdy.kit.qr], RUH(), staff.c)).status).toBe(403);
    expect((await confirm([rdy.kit.qr], RUH(), lab.c)).status).toBe(403);
    expect((await confirm([rdy.kit.qr], RUH(), admin.c)).status).toBe(403);
    expect((await mena.post('/admin/mena/samples/action', { code: rdy.kit.qr, action: 'pickup_from_partner', expectedStatus: 'ready_for_dispatch', idempotencyKey: randomUUID(), condition: 'intact' })).status).toBe(422); // only through Partner Pickups
    expect(await status(rdy.sampleId)).toBe('ready_for_dispatch');
    // Arrival before pickup is refused.
    expect((await menaAct(rdy.kit.qr, 'receive_at_mena', 'ready_for_dispatch', { condition: 'intact' })).body.error.code).toBe('TRANSITION_NOT_ALLOWED');
    // Lab cannot see a pre-shipment kit.
    expect((await lab.c.post('/lab/samples/scan', { code: rdy.kit.qr })).body.error.code).toBe('SAMPLE_NOT_RECOGNISED');
    // Package condition is required for a pickup.
    expect((await mena.post('/admin/mena/pickups/confirm', { branchId: RUH(), items: [{ code: rdy.kit.qr, idempotencyKey: randomUUID() }] })).status).toBe(422);
  });

  it('batch pickup: each scanned kit verified and recorded on its own; duplicates and ineligible kits reported; unscanned kits untouched', async () => {
    const a = await sample('ready'); const b = await sample('ready'); const c = await sample('ready'); const p = await sample('packaged');
    const res = (await confirm([a.kit.qr, b.kit.kitId, a.kit.kitId.toLowerCase(), p.kit.qr], RUH(), mena, 'intact')).body;
    expect(res.results).toEqual([
      expect.objectContaining({ kitId: a.kit.kitId, ok: true, status: 'picked_up_from_partner' }),
      expect.objectContaining({ kitId: b.kit.kitId, ok: true, status: 'picked_up_from_partner' }),
      expect.objectContaining({ kitId: a.kit.kitId, ok: false, error: 'DUPLICATE_IN_BATCH' }),
      expect.objectContaining({ kitId: p.kit.kitId, ok: false, error: 'NOT_READY_FOR_PICKUP' }),
    ]);
    expect(await status(c.sampleId)).toBe('ready_for_dispatch'); // not scanned → not picked up
    expect(await status(p.sampleId)).toBe('packaged');
    const evs = (await t.db.query<{ sample_id: string; handover: Record<string, string>; location_type: string; actor_role: string; identified_by: string; branch_id: string }>(
      `SELECT sample_id, handover, location_type, actor_role, identified_by, branch_id FROM custody_events WHERE to_status = 'picked_up_from_partner' AND sample_id = ANY($1::uuid[]) ORDER BY id`, [[a.sampleId, b.sampleId]])).rows;
    expect(evs).toHaveLength(2); // one custody record per kit, never merged
    expect(evs[0]!.handover.pickupBatch).toMatch(/^PB-/);
    expect(evs[0]!.handover.pickupBatch).toBe(evs[1]!.handover.pickupBatch);
    expect(evs.map((e) => e.identified_by)).toEqual(['kit_qr', 'kit_id_entry']);
    expect(evs[0]).toMatchObject({ location_type: 'branch', actor_role: 'mena_inventory', branch_id: RUH() });
    expect(evs[0]!.handover).toMatchObject({ pickedUpBy: 'linusbio_mena', originBranch: 'DEV-RUH-01', originPartner: 'WAREED', readyMarkedBy: staff.userId, pickupLocation: 'partner_branch:DEV-RUH-01', verification: 'kit_label_scanned_at_pickup' });
    expect(evs[0]!.handover.courier).toBeUndefined();
    // Duplicate pickup later is refused; arrival is a separate scan; duplicate arrival refused.
    expect((await confirm([a.kit.qr])).body.results[0]).toMatchObject({ ok: false, error: 'ALREADY_PICKED_UP' });
    expect((await t.db.query(`SELECT 1 FROM custody_events WHERE sample_id = $1 AND to_status = 'picked_up_from_partner'`, [a.sampleId])).rowCount).toBe(1);
    // Shipment before arrival is refused.
    expect((await mena.post('/admin/mena/shipments', { laboratoryId: LAB, courier: 'DHL', trackingNumber: 'AWB-1', shipmentDate: today(), sampleIds: [a.sampleId] })).body.error.code).toBe('NOT_READY_FOR_SHIPMENT');
    const arr = await menaAct(a.kit.qr, 'receive_at_mena', 'picked_up_from_partner', { condition: 'intact', remarks: 'no discrepancies' });
    expect(arr.status, JSON.stringify(arr.body)).toBe(200);
    expect(arr.body.sample.menaPickup).toMatchObject({ packageCondition: 'intact' });
    expect(arr.body.sample.menaReceipt).toMatchObject({ condition: 'intact', notes: 'no discrepancies' });
    expect((await menaAct(a.kit.qr, 'receive_at_mena', 'picked_up_from_partner', { condition: 'intact' })).body.error.code).toBe('STATUS_CHANGED');
    const recv = (await t.db.query<{ handover: Record<string, string>; location_type: string }>(`SELECT handover, location_type FROM custody_events WHERE sample_id = $1 AND to_status = 'received_at_mena'`, [a.sampleId])).rows[0]!;
    expect(recv).toMatchObject({ location_type: 'central_inventory', handover: { receivedFrom: 'mena_pickup', centralLocation: 'LBM-MENA-CI', verification: 'kit_label_scanned_on_receipt' } });
    // Shipment before inspection (received, not accepted) and of a held kit is refused.
    expect((await mena.post('/admin/mena/shipments', { laboratoryId: LAB, courier: 'DHL', trackingNumber: 'AWB-2', shipmentDate: today(), sampleIds: [a.sampleId] })).body.error.code).toBe('NOT_READY_FOR_SHIPMENT');
    await menaAct(a.kit.qr, 'hold_at_mena', 'received_at_mena', { remarks: 'check label' });
    expect((await mena.post('/admin/mena/shipments', { laboratoryId: LAB, courier: 'DHL', trackingNumber: 'AWB-3', shipmentDate: today(), sampleIds: [a.sampleId] })).body.error.code).toBe('NOT_READY_FOR_SHIPMENT');
    // Queue views: picked up (in transit to MENA) and received.
    expect((await mena.get('/admin/mena/pickups?status=picked_up')).body.items.map((x: { kitId: string }) => x.kitId)).toContain(b.kit.kitId);
    expect((await mena.get('/admin/mena/pickups?status=received')).body.items.map((x: { kitId: string }) => x.kitId)).toContain(a.kit.kitId);
  });

  it('partner-level pickup (7 Dec 2026): kits from every branch of the chosen partner, each recorded against its own branch', async () => {
    const a = await sample('ready');
    const b = await sample('ready', { branchId: OTHER, who: staffOther.c });
    const otherCode = Object.entries(branch).find(([, id]) => id === OTHER)![0];
    expect((await mena.post('/admin/mena/pickups/check', { partner: 'WAREED', code: b.kit.qr })).body).toMatchObject({ kitId: b.kit.kitId, eligible: true, problem: null, branchCode: otherCode });
    expect((await mena.post('/admin/mena/pickups/check', { partner: 'WAREED', code: b.kit.qr })).body.branchId).toBeUndefined();
    await t.db.query(`INSERT INTO partners (code, name_en, name_ar) VALUES ('TESTPART', 'Synthetic partner', 'شريك تجريبي') ON CONFLICT (code) DO NOTHING`);
    expect((await mena.post('/admin/mena/pickups/check', { partner: 'TESTPART', code: a.kit.qr })).body).toMatchObject({ eligible: false, problem: 'PICKUP_WRONG_PARTNER', kitId: a.kit.kitId });
    expect((await mena.post('/admin/mena/pickups/check', { code: a.kit.qr })).body.error.code).toBe('PICKUP_PARTNER_REQUIRED');
    expect((await mena.post('/admin/mena/pickups/check', { partner: 'WAREED', branchId: RUH(), code: a.kit.qr })).body.error.code).toBe('PICKUP_PARTNER_REQUIRED');
    expect((await mena.post('/admin/mena/pickups/confirm', { partner: 'NO-SUCH', items: [{ code: a.kit.qr, idempotencyKey: randomUUID(), condition: 'intact' }] })).body.error.code).toBe('PICKUP_PARTNER_REQUIRED');
    const wrong = (await mena.post('/admin/mena/pickups/confirm', { partner: 'TESTPART', items: [{ code: a.kit.qr, idempotencyKey: randomUUID(), condition: 'intact' }] })).body;
    expect(wrong.results).toEqual([{ kitId: null, ok: false, error: 'PICKUP_WRONG_PARTNER' }]);
    expect(await status(a.sampleId)).toBe('ready_for_dispatch');
    const res = (await mena.post('/admin/mena/pickups/confirm', { partner: 'WAREED', items: [a, b].map((x) => ({ code: x.kit.qr, idempotencyKey: randomUUID(), condition: 'intact' })) })).body;
    expect(res).toMatchObject({ confirmed: 2, refused: 0 });
    const evs = (await t.db.query<{ sample_id: string; branch_id: string }>(
      `SELECT sample_id, branch_id FROM custody_events WHERE to_status = 'picked_up_from_partner' AND sample_id = ANY($1::uuid[]) ORDER BY id`, [[a.sampleId, b.sampleId]])).rows;
    expect(evs).toEqual([{ sample_id: a.sampleId, branch_id: RUH() }, { sample_id: b.sampleId, branch_id: OTHER }]);
    const q = (await mena.get('/admin/mena/pickups?status=picked_up&partner=WAREED')).body.items.map((x: { kitId: string }) => x.kitId);
    expect(q).toEqual(expect.arrayContaining([a.kit.kitId, b.kit.kitId]));
  });

  it('partner handover acknowledgement: only after the pickup, only by staff of that branch, append-only, never a status change', async () => {
    const s = await sample('ready');
    const ack = (who: TestClient, note?: string) => who.post('/staff/samples/acknowledge-handover', { code: s.kit.qr, ...(note ? { note } : {}) });
    expect((await ack(staff.c)).body.error.code).toBe('PICKUP_NOT_CONFIRMED');
    expect((await confirm([s.kit.qr])).body.results[0].ok).toBe(true);
    expect((await ack(staffOther.c)).body.error.code).toBe('BRANCH_NOT_AUTHORIZED');
    expect((await ack(mena)).status).toBe(403);
    const r = await ack(staff.c, 'handed over 2 bags');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ acknowledged: true, replayed: false });
    expect(r.body.sample.pickup.partnerAcknowledgedAt).toBeTruthy();
    expect((await ack(staff.c)).body).toMatchObject({ acknowledged: true, replayed: true });
    const rows = (await t.db.query<{ acknowledged_by: string; note: string }>('SELECT acknowledged_by, note FROM custody_handover_acknowledgements WHERE sample_id = $1', [s.sampleId])).rows;
    expect(rows).toEqual([{ acknowledged_by: staff.userId, note: 'handed over 2 bags' }]);
    expect(await status(s.sampleId)).toBe('picked_up_from_partner');
    await expect(t.db.query('UPDATE custody_handover_acknowledgements SET note = $2 WHERE sample_id = $1', [s.sampleId, 'x'])).rejects.toThrow();
    await expect(t.db.query('DELETE FROM custody_handover_acknowledgements WHERE sample_id = $1', [s.sampleId])).rejects.toThrow();
    // MENA sees the acknowledgement in the queue; the central Kit Details timeline shows every step with organisation.
    const q = (await mena.get(`/admin/mena/pickups?status=picked_up&q=${s.kit.kitId}`)).body.items[0];
    expect(q.pickup.partnerAcknowledgedAt).toBeTruthy();
    const d = (await admin.c.post('/admin/kits/scan', { code: s.kit.qr })).body.details;
    const pick = d.timeline.find((e: { event: string }) => e.event === 'picked_up_from_partner');
    expect(pick).toMatchObject({ kind: 'custody', role: 'mena_inventory', ref: expect.stringContaining('LinusBio MENA @ WAREED DEV-RUH-01') });
    expect(d.timeline.find((e: { event: string }) => e.event === 'handover_acknowledged')).toMatchObject({ role: 'collection_staff', reason: 'handed over 2 bags' });
    // Customer progress: the pickup is when the sample leaves the partner (no internals).
    const mine = (await s.cust.c.get(`/me/registrations/${s.cust.registration.id}`)).body.registration;
    expect(mine.timeline.map((x: { step: string }) => x.step)).toEqual(['registration_completed', 'sample_collected', 'sample_dispatched']);
    expect(JSON.stringify(mine.timeline)).not.toMatch(/mena_inventory|handed over|DEV-RUH/);
  });

  it('partner inventory counts come from the database with branch isolation', async () => {
    const mine = (await staff.c.get('/staff/kits/summary')).body;
    const db = (await t.db.query<Record<string, number>>(
      `SELECT count(*) FILTER (WHERE status = 'ready_for_dispatch')::int AS ready, count(*) FILTER (WHERE status = 'packaged')::int AS packaged, count(*) FILTER (WHERE status = 'collected')::int AS collected
         FROM samples WHERE branch_id = $1 AND legacy_quarantined_at IS NULL AND kit_ref IS NOT NULL`, [RUH()])).rows[0]!;
    expect(mine).toMatchObject({ awaitingPickup: db.ready, packaged: db.packaged, collected: db.collected });
    expect(mine.pickedUp).toBeGreaterThan(0);
    expect(Object.keys(mine).sort()).toEqual(['available', 'awaitingPickup', 'collected', 'history', 'incoming', 'linked', 'packaged', 'pickedUp']);
    const other = (await staffOther.c.get('/staff/kits/summary')).body;
    // The other branch's own counts (it has one kit picked up by the partner-level pickup test); never RUH's.
    const odb = (await t.db.query<Record<string, number>>(
      `SELECT count(*) FILTER (WHERE status = 'ready_for_dispatch')::int AS ready, count(*) FILTER (WHERE status = 'collected')::int AS collected
         FROM samples WHERE branch_id = $1 AND legacy_quarantined_at IS NULL AND kit_ref IS NOT NULL`, [OTHER])).rows[0]!;
    expect(other).toMatchObject({ awaitingPickup: odb.ready, collected: odb.collected, packaged: 0 });
    expect(other.pickedUp).toBeLessThan(mine.pickedUp);
    expect((await mena.get('/staff/kits/summary')).status).toBe(403);
  });

  it('historical partner dispatches stay valid: courier data kept, still receivable, no pickup fabricated', async () => {
    const s = await sample('ready');
    // A record created before D16 (as on the pilot): partner dispatch with courier details.
    await t.db.query(`UPDATE samples SET status = 'dispatched_to_mena' WHERE id = $1`, [s.sampleId]);
    await t.db.query(`UPDATE registrations SET status = 'dispatched_to_mena' WHERE id = $1`, [s.cust.registration.id]);
    await t.db.query(
      `INSERT INTO custody_events (sample_id, registration_id, event_type, from_status, to_status, recorded_by, actor_role, location_type, branch_id, identified_by, condition, handover)
       SELECT id, registration_id, 'transition', 'ready_for_dispatch', 'dispatched_to_mena', collected_by, 'collection_staff', 'branch', branch_id, 'kit_qr', 'intact',
              '{"courier":"Wareed van","shipmentTrackingNumber":"WRD-OLD-1","handedOverBy":"collection_branch","centralLocation":"LBM-MENA-CI","verification":"dispatch_record_only"}'
         FROM samples WHERE id = $1`, [s.sampleId]);
    const view = (await staff.c.post('/staff/samples/scan', { code: s.kit.qr })).body.sample;
    expect(view.dispatch).toMatchObject({ to: 'mena', courier: 'Wareed van', shipmentTrackingNumber: 'WRD-OLD-1' });
    expect(view.pickup).toBeNull();
    expect((await confirm([s.kit.qr])).body.results[0]).toMatchObject({ ok: false, error: 'ALREADY_PICKED_UP' });
    const rec = await menaAct(s.kit.qr, 'receive_at_mena', 'dispatched_to_mena', { condition: 'intact' });
    expect(rec.status, JSON.stringify(rec.body)).toBe(200);
    expect(rec.body.sample.menaDispatch).toMatchObject({ courier: 'Wareed van', trackingNumber: 'WRD-OLD-1' });
    expect(rec.body.sample.menaPickup).toBeNull();
    const ev = (await t.db.query<{ to_status: string; handover: Record<string, string> }>('SELECT to_status, handover FROM custody_events WHERE sample_id = $1 ORDER BY id', [s.sampleId])).rows;
    expect(ev.map((e) => e.to_status)).toEqual(['collected', 'packaged', 'ready_for_dispatch', 'dispatched_to_mena', 'received_at_mena']);
    expect(ev.at(-1)!.handover.receivedFrom).toBe('partner_branch_shipment');
  });
});
