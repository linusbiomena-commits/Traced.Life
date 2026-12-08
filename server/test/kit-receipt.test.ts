import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { receivedKits } from './helpers/kits.ts';
import { toLab } from './helpers/mena.ts';
import { assignBranch, decodeQrPng, getBinary, register, yearsAgo } from './helpers/registration.ts';
import { setupTestApp, type TestEnv } from './helpers/test-app.ts';

// Owner decision (8 Dec 2026): the partner portal is for PHYSICAL KIT RECEIPT, identification and chain of custody.
// Missing clinical collection instructions must not block the customer QR scan, the Partner ID / kit link or the kit
// receipt; they stay mandatory for a clinical collection by staff. Synthetic data only.
let t: TestEnv;
let branch: Record<string, string>;
let admin: Awaited<ReturnType<TestEnv['mfaStaff']>>;
let staff: Awaited<ReturnType<TestEnv['staff']>>;
let DEV_LAB = '';

const hideInstructions = () => t.db.query(`UPDATE collection_instructions SET effective_from = now() + interval '100 years' WHERE effective_from <= now()`);
const restoreInstructions = () => t.db.query(`UPDATE collection_instructions SET effective_from = now() - interval '1 day' WHERE effective_from > now() + interval '50 years'`);

beforeAll(async () => {
  t = await setupTestApp();
  DEV_LAB = await t.devLabId();
  branch = Object.fromEntries((await t.db.query<{ code: string; id: string }>('SELECT code, id FROM collection_branches')).rows.map((r) => [r.code, r.id]));
  admin = await t.mfaStaff(['admin']);
  staff = await t.staff(['collection_staff']);
  await assignBranch(t, staff.userId, branch['DEV-RUH-01']!);
  t.config.consentPack = true;
  await hideInstructions();
}, 120_000);
afterAll(async () => t.close());

const ADULT = { relationship: 'self', patient: { firstName: 'Reem', lastName: 'Al-Harbi', dateOfBirth: yearsAgo(29), gender: 'female' } };

async function scanned() {
  const cust = await t.customer();
  const res = await register(cust.c, ADULT);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const regId = res.body.registration.id as string;
  const png = await getBinary(t, cust.c, `/me/registrations/${regId}/qr.png`);
  const qr = decodeQrPng(png.body)!;
  const v = (await staff.c.post('/staff/qr/validate', { code: qr, branchId: branch['DEV-RUH-01'] })).body;
  return { regId, qr, v, sid: v.collectionSessionId as string };
}
async function linked(partnerRef = `WRD-${randomUUID().slice(0, 8)}`) {
  const s = await scanned();
  const [kit] = await receivedKits(t, admin.c, staff.c, branch['DEV-RUH-01']!, 1);
  const link = await staff.c.post(`/staff/collection-sessions/${s.sid}/link`, { partnerRef, code: kit!.qr });
  expect(link.status, JSON.stringify(link.body)).toBe(200);
  return { ...s, kit: kit!, partnerRef };
}
const receive = (sid: string, body: Record<string, unknown>) => staff.c.post(`/staff/collection-sessions/${sid}/receive-kit`, body);

describe('physical kit receipt without clinical collection instructions', () => {
  it('the customer QR scan works and reports clinical collection as unavailable', async () => {
    const { v } = await scanned();
    expect(v.qrValid, JSON.stringify(v)).toBe(true);
    expect(v.collectionInstructions).toBeNull();
    expect(v.clinicalCollectionAvailable).toBe(false);
    expect(v.canCollect).toBe(false);
    expect(v.canReceiveKit).toBe(false); // kit not linked yet
    const again = (await staff.c.get(`/staff/collection-sessions/${v.collectionSessionId}`)).body;
    expect(again.collectionInstructions).toBeNull();
  });

  it('links the Wareed reference and the kit, then records receipt and starts the chain of custody', async () => {
    const { regId, sid, kit, partnerRef } = await linked();
    const view = (await staff.c.get(`/staff/collection-sessions/${sid}`)).body;
    expect(view).toMatchObject({ canReceiveKit: true, canCollect: false, clinicalCollectionAvailable: false });
    const order = (await staff.c.get(`/staff/collection-sessions/${sid}/order`)).body.order;
    expect(order.identifiers).toMatchObject({ kitId: kit.kitId, partnerRef });

    const res = await receive(sid, { kitId: kit.kitId, kitCondition: 'intact', notes: 'Sealed bag' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.collection).toMatchObject({ status: 'sample_collected', collectionMode: 'kit_received', sample: { kitId: kit.kitId } });

    const sample = (await t.db.query(`SELECT collection_mode, instructions_id, checklist, collection_area, status FROM samples WHERE registration_id = $1`, [regId])).rows[0];
    expect(sample).toMatchObject({ collection_mode: 'kit_received', instructions_id: null, checklist: [], collection_area: null, status: 'collected' });
    const ev = (await t.db.query(`SELECT to_status, location_type, condition, remarks, identified_by FROM custody_events WHERE registration_id = $1 ORDER BY id`, [regId])).rows;
    expect(ev).toEqual([{ to_status: 'collected', location_type: 'branch', condition: 'intact', remarks: 'Sealed bag', identified_by: 'collection_session' }]);
    expect((await t.db.query(`SELECT status FROM kits WHERE kit_code = $1`, [kit.kitId])).rows[0]!.status).toBe('consumed');
    expect((await t.db.query(`SELECT status FROM registrations WHERE id = $1`, [regId])).rows[0]!.status).toBe('sample_collected');
    expect((await t.db.query(`SELECT status FROM customer_qr_tokens WHERE registration_id = $1`, [regId])).rows.map((r) => r.status)).toEqual(['used']);
    const audit = (await t.db.query(`SELECT metadata FROM audit_logs WHERE action = 'sample.kit_received' AND target_id = $1`, [regId])).rows;
    expect(audit).toHaveLength(1);
    expect(audit[0]!.metadata).toMatchObject({ kitId: kit.kitId, collectionMode: 'kit_received', clinicalCollection: false, kitCondition: 'intact', instructionsVersion: null });
    expect(JSON.stringify(audit[0]!.metadata)).not.toMatch(/Reem|Al-Harbi/);
  });

  it('the received kit continues through MENA pickup, MENA receipt and laboratory shipment unchanged', async () => {
    const { sid, kit, regId } = await linked();
    expect((await receive(sid, { kitId: kit.kitId, kitCondition: 'intact' })).status).toBe(200);
    const act = (action: string, expectedStatus: string, extra: Record<string, unknown> = {}) =>
      staff.c.post('/staff/samples/action', { code: kit.kitId, action, expectedStatus, idempotencyKey: randomUUID(), ...extra });
    expect((await act('package', 'collected')).status).toBe(200);
    expect((await act('ready_for_dispatch', 'packaged', { condition: 'intact' })).status).toBe(200);
    const done = await toLab(t, staff.c, kit.kitId, { laboratoryId: DEV_LAB });
    expect(done.status).toBe(200);
    const ev = (await t.db.query<{ to_status: string }>(`SELECT to_status FROM custody_events WHERE registration_id = $1 ORDER BY id`, [regId])).rows.map((r) => r.to_status);
    expect(ev).toEqual(['collected', 'packaged', 'ready_for_dispatch', 'picked_up_from_partner', 'received_at_mena', 'ready_for_shipment', 'dispatched']);
  });

  it('the customer QR cannot be used twice', async () => {
    const { sid, kit, qr } = await linked();
    expect((await receive(sid, { kitId: kit.kitId, kitCondition: 'intact' })).status).toBe(200);
    const second = await receive(sid, { kitId: kit.kitId, kitCondition: 'intact' });
    expect(second.status).toBe(409);
    const rescan = (await staff.c.post('/staff/qr/validate', { code: qr, branchId: branch['DEV-RUH-01'] })).body;
    expect(rescan).toMatchObject({ qrValid: false, reason: 'ALREADY_COLLECTED' });
  });

  it('refuses a kit that is not the order\'s linked kit, a missing kit link, a missing Wareed reference and a missing condition', async () => {
    const { sid, regId } = await linked();
    const [other] = await receivedKits(t, admin.c, staff.c, branch['DEV-RUH-01']!, 1);
    const wrong = await receive(sid, { kitId: other!.kitId, kitCondition: 'intact' });
    expect(wrong.status).toBe(409);
    expect(wrong.body.error.code).toBe('KIT_MISMATCH');
    expect((await receive(sid, { kitId: other!.kitId })).status).toBe(422); // validation: condition required
    expect((await t.db.query(`SELECT count(*)::int AS n FROM samples WHERE registration_id = $1`, [regId])).rows[0]!.n).toBe(0);

    const noKit = await scanned();
    const r1 = await receive(noKit.sid, { kitId: other!.kitId, kitCondition: 'intact' });
    expect(r1.status).toBe(409);
    expect(['KIT_NOT_LINKED', 'PARTNER_REF_MISSING', 'KIT_REQUIRED']).toContain(r1.body.error.code);
    const refused = (await t.db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'sample.kit_receipt_refused'`)).rows[0]!.n;
    expect(refused).toBeGreaterThan(0);
  });

  it('still refuses a staff member not assigned to the branch', async () => {
    const { sid, kit } = await linked();
    const outsider = await t.staff(['collection_staff']);
    const res = await outsider.c.post(`/staff/collection-sessions/${sid}/receive-kit`, { kitId: kit.kitId, kitCondition: 'intact' });
    expect(res.status).toBe(404); // someone else's session behaves like a missing one
  });

  it('clinical collection by staff still requires approved instructions and the full checklist', async () => {
    const { sid, regId } = await linked();
    const refused = await staff.c.post(`/staff/collection-sessions/${sid}/collect`, { instructionsId: randomUUID(), checklist: ['x'], collectionArea: 'back_of_head' });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('INSTRUCTIONS_OUTDATED');
    expect((await t.db.query(`SELECT count(*)::int AS n FROM samples WHERE registration_id = $1`, [regId])).rows[0]!.n).toBe(0);
    // A clinical sample row without instructions is refused by the database itself.
    await expect(t.db.query(`INSERT INTO samples (registration_id, branch_id, collected_by, collection_session_id, checklist, collection_mode)
      SELECT $1, $2, u.id, $3, '[]'::jsonb, 'staff_collected' FROM users u LIMIT 1`, [regId, branch['DEV-RUH-01'], sid])).rejects.toThrow(/samples_collection_evidence/);

    await restoreInstructions();
    try {
      const view = (await staff.c.get(`/staff/collection-sessions/${sid}`)).body;
      expect(view.clinicalCollectionAvailable).toBe(true);
      const ins = view.collectionInstructions as { id: string; checklist: { id: string }[] };
      const partial = await staff.c.post(`/staff/collection-sessions/${sid}/collect`, { instructionsId: ins.id, checklist: [ins.checklist[0]!.id], collectionArea: 'back_of_head' });
      expect(partial.status).toBe(422);
      expect(partial.body.error.code).toBe('CHECKLIST_INCOMPLETE');
      const ok = await staff.c.post(`/staff/collection-sessions/${sid}/collect`, { instructionsId: ins.id, checklist: ins.checklist.map((c) => c.id), collectionArea: 'back_of_head' });
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      expect(ok.body.collection.collectionMode).toBe('staff_collected');
    } finally {
      await hideInstructions();
    }
  });

  it('the admin order view lists a received kit (no identity check, no instructions)', async () => {
    const { sid, kit, regId } = await linked();
    expect((await receive(sid, { kitId: kit.kitId, kitCondition: 'damaged' })).status).toBe(200);
    const res = await admin.c.get(`/admin/registrations/${regId}`);
    expect(res.status).toBe(200);
    const samples = JSON.stringify(res.body);
    expect(samples).toContain(kit.kitId);
    expect(samples).toContain('"collectionMode":"kit_received"');
  });
});
