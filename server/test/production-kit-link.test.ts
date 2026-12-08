import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { receivedKits } from './helpers/kits.ts';
import { menaPickup } from './helpers/mena.ts';
import { assignBranch, decodeQrPng, getBinary, register, yearsAgo } from './helpers/registration.ts';
import { setupTestApp, type TestEnv } from './helpers/test-app.ts';

// Production incident (8 Dec 2026): in the live Partner Portal every production kit TRC-SA-00001… was refused at "Link kit"
// with KIT_QR_SCAN_REQUIRED although staff SCANNED its production QR. Production treats a TYPED Kit ID up to TRC-SA-00197
// as ambiguous with the closed pilot (owner decision 7 Dec 2026). The portal resolved the scanned QR to its Kit ID, showed
// it, and then sent the displayed Kit ID text instead of the scanned QR, so the server saw a typed pilot-range Kit ID.
// These tests run the whole partner flow with the production pilot range switched on. Synthetic data only.
let t: TestEnv;
let branch: Record<string, string>;
let admin: Awaited<ReturnType<TestEnv['mfaStaff']>>;
let staff: Awaited<ReturnType<TestEnv['staff']>>;

beforeAll(async () => {
  t = await setupTestApp();
  branch = Object.fromEntries((await t.db.query<{ code: string; id: string }>('SELECT code, id FROM collection_branches')).rows.map((r) => [r.code, r.id]));
  admin = await t.mfaStaff(['admin']);
  staff = await t.staff(['collection_staff']);
  await assignBranch(t, staff.userId, branch['DEV-RUH-01']!);
  t.config.consentPack = true;
  t.config.pilotKitSeqMax = 1_000_000; // every kit of this run is inside the "pilot range", as TRC-SA-00001…00197 in production
}, 120_000);
afterAll(async () => { t.config.pilotKitSeqMax = null; await t.close(); });

const ADULT = { relationship: 'self', patient: { firstName: 'Noura', lastName: 'Al-Qahtani', dateOfBirth: yearsAgo(34), gender: 'female' } };

async function scannedOrder() {
  const cust = await t.customer();
  const res = await register(cust.c, ADULT);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const regId = res.body.registration.id as string;
  const qr = decodeQrPng((await getBinary(t, cust.c, `/me/registrations/${regId}/qr.png`)).body)!;
  const v = (await staff.c.post('/staff/qr/validate', { code: qr, branchId: branch['DEV-RUH-01'] })).body;
  expect(v.qrValid, JSON.stringify(v)).toBe(true);
  return { regId, sid: v.collectionSessionId as string };
}
const link = (sid: string, body: Record<string, unknown>) => staff.c.post(`/staff/collection-sessions/${sid}/link`, body);

describe('production kit linking in the reused pilot Kit ID range', () => {
  it('a scanned production Kit QR links with the Wareed Partner ID; the three identifiers stay separate', async () => {
    const { regId, sid } = await scannedOrder();
    const [kit] = await receivedKits(t, admin.c, staff.c, branch['DEV-RUH-01']!, 1);
    // What the portal does on a scan: look the QR up (shows the Kit ID), then Link kit with the SAME scanned QR.
    const lookup = await staff.c.post('/staff/kits/lookup', { code: kit!.qr });
    expect(lookup.status, JSON.stringify(lookup.body)).toBe(200);
    expect(lookup.body.kit.kitId).toBe(kit!.kitId);
    const partnerRef = `WRD-${randomUUID().slice(0, 8)}`;
    const res = await link(sid, { partnerRef, code: kit!.qr });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ kitId: kit!.kitId, partnerRef });
    const order = (await staff.c.get(`/staff/collection-sessions/${sid}/order`)).body.order;
    const tracking = (await t.db.query<{ tracking_id: string }>('SELECT tracking_id FROM registrations WHERE id = $1', [regId])).rows[0]!.tracking_id;
    expect(order.identifiers).toMatchObject({ kitId: kit!.kitId, partnerRef });
    expect(new Set([tracking, kit!.kitId, partnerRef]).size).toBe(3);
    expect(order.collection.blockedReasons ?? []).not.toContain('KIT_NOT_LINKED');
  });

  it('the typed Kit ID (the old portal behaviour) is still refused and saves nothing, not even the Partner ID', async () => {
    const { regId, sid } = await scannedOrder();
    const [kit] = await receivedKits(t, admin.c, staff.c, branch['DEV-RUH-01']!, 1);
    const res = await link(sid, { partnerRef: `WRD-${randomUUID().slice(0, 8)}`, code: kit!.kitId });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('KIT_QR_SCAN_REQUIRED');
    expect((await t.db.query('SELECT count(*)::int AS n FROM order_partner_refs WHERE registration_id = $1', [regId])).rows[0]!.n).toBe(0);
    expect((await t.db.query('SELECT count(*)::int AS n FROM kit_assignments WHERE registration_id = $1', [regId])).rows[0]!.n).toBe(0);
  });

  it('refuses an unknown Kit QR, a wrong Kit ID and a kit already linked to another order', async () => {
    const a = await scannedOrder();
    const b = await scannedOrder();
    const [kit] = await receivedKits(t, admin.c, staff.c, branch['DEV-RUH-01']!, 1);
    const unknown = await link(a.sid, { partnerRef: 'WRD-UNKNOWN1', code: `k2_${'A'.repeat(43)}` });
    expect(unknown.status).toBe(404);
    const wrong = await link(a.sid, { partnerRef: 'WRD-WRONG001', code: 'TRC-SA-999999' });
    expect(wrong.status).toBe(404);
    expect((await link(a.sid, { partnerRef: `WRD-${randomUUID().slice(0, 8)}`, code: kit!.qr })).status).toBe(200);
    const again = await link(b.sid, { partnerRef: `WRD-${randomUUID().slice(0, 8)}`, code: kit!.qr });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('KIT_ALREADY_ASSIGNED');
  });

  it('after linking, physical receipt, packaging and "ready for MENA pickup" work, and MENA can pick the kit up', async () => {
    const { regId, sid } = await scannedOrder();
    const [kit] = await receivedKits(t, admin.c, staff.c, branch['DEV-RUH-01']!, 1);
    expect((await link(sid, { partnerRef: `WRD-${randomUUID().slice(0, 8)}`, code: kit!.qr })).status).toBe(200);
    const rx = await staff.c.post(`/staff/collection-sessions/${sid}/receive-kit`, { kitId: kit!.kitId, kitCondition: 'intact' });
    expect(rx.status, JSON.stringify(rx.body)).toBe(200);
    expect(rx.body.collection).toMatchObject({ status: 'sample_collected', collectionMode: 'kit_received', sample: { kitId: kit!.kitId } });
    // The Samples page scans the kit QR (a typed pilot-range Kit ID would be refused there too).
    const act = (action: string, expectedStatus: string, extra: Record<string, unknown> = {}) =>
      staff.c.post('/staff/samples/action', { code: kit!.qr, action, expectedStatus, idempotencyKey: randomUUID(), ...extra });
    expect((await act('package', 'collected')).status).toBe(200);
    expect((await act('ready_for_dispatch', 'packaged', { condition: 'intact' })).status).toBe(200);
    const pickup = await menaPickup(t, kit!.qr);
    expect(pickup.status, JSON.stringify(pickup.body)).toBe(200);
    expect(pickup.body.results[0].ok, JSON.stringify(pickup.body)).toBe(true);
    const ev = (await t.db.query<{ to_status: string }>('SELECT to_status FROM custody_events WHERE registration_id = $1 ORDER BY id', [regId])).rows.map((r) => r.to_status);
    expect(ev).toEqual(['collected', 'packaged', 'ready_for_dispatch', 'picked_up_from_partner']);
  });
});
