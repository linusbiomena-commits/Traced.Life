import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { receivedKits } from './helpers/kits.ts';
import { assignBranch, decodeQrPng, getBinary, register, yearsAgo } from './helpers/registration.ts';
import { setupTestApp, type TestClient, type TestEnv } from './helpers/test-app.ts';

// Owner instruction (1 Dec 2026): Collection Staff workflow simplification and collection eligibility. Partner ID and
// permanent kit are linked by ONE action in ONE transaction; eligibility lists the exact outstanding requirements; the
// area of collection stays required until an approved amendment of LBM-TRC-CON-001 (never defaulted). Synthetic data.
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
}, 120_000);
afterAll(async () => t.close());

const ADULT = { relationship: 'self', patient: { firstName: 'Noura', lastName: 'Al-Qahtani', dateOfBirth: yearsAgo(34), gender: 'female' } };
type View = { collectionSessionId: string; collectionInstructions: { id: string; checklist: { id: string }[] }; collectionAreaRequired: boolean };

async function openSession(identity = true): Promise<{ v: View; regId: string }> {
  t.config.consentPack = true;
  const cust = await t.customer();
  const res = await register(cust.c, ADULT);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const regId = res.body.registration.id as string;
  const png = await getBinary(t, cust.c, `/me/registrations/${regId}/qr.png`);
  const v = (await staff.c.post('/staff/qr/validate', { code: decodeQrPng(png.body)!, branchId: branch['DEV-RUH-01'] })).body;
  expect(v.qrValid, JSON.stringify(v)).toBe(true);
  if (identity) await staff.c.post(`/staff/collection-sessions/${v.collectionSessionId}/identity/dev`, { outcome: 'verified' });
  return { v, regId };
}
const order = async (sid: string) => (await staff.c.get(`/staff/collection-sessions/${sid}/order`)).body.order;
const counts = async (regId: string) => (await t.db.query<{ refs: number; kits: number }>(
  `SELECT (SELECT count(*)::int FROM order_partner_refs WHERE registration_id = $1 AND superseded_at IS NULL) AS refs,
          (SELECT count(*)::int FROM kit_assignments WHERE registration_id = $1 AND released_at IS NULL) AS kits`, [regId])).rows[0]!;
const collect = (c: TestClient, v: View, extra: Record<string, unknown> = { collectionArea: 'back_of_head' }) =>
  c.post(`/staff/collection-sessions/${v.collectionSessionId}/collect`, { instructionsId: v.collectionInstructions.id, checklist: v.collectionInstructions.checklist.map((i) => i.id), ...extra });

describe('single Link kit action (Partner ID + permanent kit)', () => {
  it('saves both in one transaction, shows the five identifiers and refreshes eligibility', async () => {
    const { v, regId } = await openSession();
    const before = await order(v.collectionSessionId);
    expect(before.collection.eligible).toBe(false);
    expect(before.collection.blockedReasons).toEqual(expect.arrayContaining(['KIT_NOT_LINKED', 'PARTNER_REF_MISSING']));
    const [kit] = await receivedKits(t, admin.c, staff.c, branch['DEV-RUH-01']!, 1);
    const res = await staff.c.post(`/staff/collection-sessions/${v.collectionSessionId}/link`, { partnerRef: 'WRD-LINK-0001', code: kit!.qr });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ kitId: kit!.kitId, partnerRef: 'WRD-LINK-0001', unchanged: false });
    expect(res.body.order.identifiers).toMatchObject({ kitId: kit!.kitId, partnerRef: 'WRD-LINK-0001', lisId: null });
    expect(res.body.order.identifiers.orderId).toMatch(/^TRC-SA-/);
    expect(res.body.order.identifiers.customerId).toMatch(/^CUS-SA-/);
    expect(res.body.order.collection).toMatchObject({ eligible: true, blockedReasons: [] });
    expect(await counts(regId)).toEqual({ refs: 1, kits: 1 });
    // Both audit events are kept.
    const actions = (await t.db.query<{ action: string }>(`SELECT action FROM audit_logs WHERE target_id = $1 ORDER BY id`, [regId])).rows.map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(['order.partner_ref_recorded', 'kit.linked']));
    // A repeated (double-clicked) submission changes nothing.
    const again = await staff.c.post(`/staff/collection-sessions/${v.collectionSessionId}/link`, { partnerRef: 'WRD-LINK-0001', code: kit!.kitId });
    expect(again.status).toBe(200);
    expect(again.body.unchanged).toBe(true);
    expect(await counts(regId)).toEqual({ refs: 1, kits: 1 });
    // Collection succeeds once every approved requirement is met; no sample ID is generated.
    const done = await collect(staff.c, v);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.collection.sample.kitId).toBe(kit!.kitId);
  });

  it('an invalid kit leaves no Partner ID behind', async () => {
    const { v, regId } = await openSession();
    const res = await staff.c.post(`/staff/collection-sessions/${v.collectionSessionId}/link`, { partnerRef: 'WRD-LINK-0002', code: 'TRC-SA-99999' });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('KIT_NOT_RECOGNISED');
    expect(await counts(regId)).toEqual({ refs: 0, kits: 0 });
  });

  it('a Partner ID already used by another order leaves the kit unlinked (and the kit stays available)', async () => {
    const first = await openSession();
    const [k1, k2] = await receivedKits(t, admin.c, staff.c, branch['DEV-RUH-01']!, 2);
    expect((await staff.c.post(`/staff/collection-sessions/${first.v.collectionSessionId}/link`, { partnerRef: 'WRD-LINK-0003', code: k1!.qr })).status).toBe(200);
    const second = await openSession();
    const res = await staff.c.post(`/staff/collection-sessions/${second.v.collectionSessionId}/link`, { partnerRef: 'wrd-link-0003', code: k2!.qr });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PARTNER_REF_IN_USE');
    expect(await counts(second.regId)).toEqual({ refs: 0, kits: 0 });
    expect((await t.db.query<{ status: string }>('SELECT status FROM kits WHERE id = $1', [k2!.id])).rows[0]!.status).toBe('received');
  });

  it('a kit already linked to another order is refused and the Partner ID is not saved', async () => {
    const a = await openSession();
    const [kit] = await receivedKits(t, admin.c, staff.c, branch['DEV-RUH-01']!, 1);
    expect((await staff.c.post(`/staff/collection-sessions/${a.v.collectionSessionId}/link`, { partnerRef: 'WRD-LINK-0004', code: kit!.qr })).status).toBe(200);
    const b = await openSession();
    const res = await staff.c.post(`/staff/collection-sessions/${b.v.collectionSessionId}/link`, { partnerRef: 'WRD-LINK-0005', code: kit!.kitId });
    expect(res.body.error.code).toBe('KIT_ALREADY_ASSIGNED');
    expect(await counts(b.regId)).toEqual({ refs: 0, kits: 0 });
  });

  it('needs both permissions; another branch staff member cannot use the session', async () => {
    const { v } = await openSession();
    const other = await t.staff(['collection_staff']);
    await assignBranch(t, other.userId, branch['DEV-RUH-01']!);
    const res = await other.c.post(`/staff/collection-sessions/${v.collectionSessionId}/link`, { partnerRef: 'WRD-LINK-0006', code: 'TRC-SA-00001' });
    expect(res.status).toBe(404);
    const lab = await t.staff(['lab_operator']);
    expect((await lab.c.post(`/staff/collection-sessions/${v.collectionSessionId}/link`, { partnerRef: 'WRD-LINK-0007', code: 'TRC-SA-00001' })).status).toBe(403);
  });
});

describe('collection eligibility reasons', () => {
  it('lists the exact open requirements (kit, Partner ID; no identity check since 7 Dec 2026) and the server enforces the same ones', async () => {
    const { v } = await openSession(false);
    const o = await order(v.collectionSessionId);
    expect(o.collection.eligible).toBe(false);
    expect(o.collection.blockedReasons).toEqual(expect.arrayContaining(['KIT_NOT_LINKED', 'PARTNER_REF_MISSING']));
    expect(o.collection.blockedReasons).not.toContain('IDENTITY_NOT_VERIFIED');
    expect(o.collection.blockedReasons).not.toContain('GUARDIAN_NOT_VERIFIED');
    // A kit linked through the older kit-only endpoint still needs the Partner ID before collection.
    const [kit] = await receivedKits(t, admin.c, staff.c, branch['DEV-RUH-01']!, 1);
    expect((await staff.c.post(`/staff/collection-sessions/${v.collectionSessionId}/kit`, { code: kit!.qr })).status).toBe(200);
    await staff.c.post(`/staff/collection-sessions/${v.collectionSessionId}/identity/dev`, { outcome: 'verified' });
    const after = await order(v.collectionSessionId);
    expect(after.collection.blockedReasons).toEqual(['PARTNER_REF_MISSING']);
    const refused = await collect(staff.c, v);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('PARTNER_REF_MISSING');
  });
});

describe('area of collection policy (LBM-TRC-CON-001 v1.0 Part C §1)', () => {
  it('stays required by default and is never defaulted', async () => {
    const { v } = await openSession();
    expect(v.collectionAreaRequired).toBe(true);
    const [kit] = await receivedKits(t, admin.c, staff.c, branch['DEV-RUH-01']!, 1);
    await staff.c.post(`/staff/collection-sessions/${v.collectionSessionId}/link`, { partnerRef: 'WRD-AREA-0001', code: kit!.qr });
    const res = await collect(staff.c, v, {});
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('COLLECTION_AREA_REQUIRED');
  });

  it("after an approved amendment ('not_collected') nothing is asked or stored", async () => {
    t.config.collectionAreaPolicy = 'not_collected';
    try {
      const { v, regId } = await openSession();
      expect(v.collectionAreaRequired).toBe(false);
      const [kit] = await receivedKits(t, admin.c, staff.c, branch['DEV-RUH-01']!, 1);
      await staff.c.post(`/staff/collection-sessions/${v.collectionSessionId}/link`, { partnerRef: 'WRD-AREA-0002', code: kit!.qr });
      const res = await collect(staff.c, v, { collectionArea: 'back_of_head' }); // even if sent, it is not stored
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const s = (await t.db.query<{ collection_area: string | null }>('SELECT collection_area FROM samples WHERE registration_id = $1', [regId])).rows[0]!;
      expect(s.collection_area).toBeNull();
    } finally { t.config.collectionAreaPolicy = 'required'; }
  });
});
