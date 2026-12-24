import { randomBytes, randomUUID } from 'node:crypto';
import { toLab } from './helpers/mena.ts';
import { ensurePartnerRef } from './helpers/kits.ts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LAB_SAMPLE_KEYS, STAFF_SAMPLE_KEYS } from '../src/modules/custody/custody.service.ts';
import { extractCustomerToken } from '../src/modules/qr/qr.service.ts';
import { linkTestKit } from './helpers/kits.ts';
import { assignBranch, customerWithRegistration, decodeQrPng, getBinary, yearsAgo } from './helpers/registration.ts';
import { setupTestApp, type TestClient, type TestEnv } from './helpers/test-app.ts';

let DEV_LAB = ''; // K1: every dispatch names its destination laboratory
let t: TestEnv;
let branch: Record<string, string>;
let lab: Awaited<ReturnType<TestEnv['mfaStaff']>>;
let admin: Awaited<ReturnType<TestEnv['mfaStaff']>>;
let staffRuh: Awaited<ReturnType<TestEnv['staff']>>;

beforeAll(async () => {
  t = await setupTestApp();
  DEV_LAB = await t.devLabId();
  const { rows } = await t.db.query<{ code: string; id: string }>('SELECT code, id FROM collection_branches');
  branch = Object.fromEntries(rows.map((r) => [r.code, r.id]));
  lab = await t.labOperator();
  admin = await t.mfaStaff(['admin']);
  staffRuh = await staffAt(['DEV-RUH-01']);
});
afterAll(async () => t.close());

const letters = () => [...randomBytes(4)].map((b) => String.fromCharCode(97 + (b % 26))).join('');
async function staffAt(codes: string[]) {
  const s = await t.staff(['collection_staff']);
  for (const code of codes) await assignBranch(t, s.userId, branch[code]!);
  return s;
}
async function registrationWithQr(overrides: Record<string, unknown> = {}) {
  const cust = await customerWithRegistration(t, { branchId: branch['DEV-RUH-01'], ...overrides });
  const png = await getBinary(t, cust.c, `/me/registrations/${cust.registration.id}/qr.png`);
  return { ...cust, text: decodeQrPng(png.body)! };
}
/** Scan → dev identity → link a received kit (D10) → returns what's needed to confirm. */
async function prepare(staff: TestClient, qrText: string, withKit = true) {
  const v = (await staff.post('/staff/qr/validate', { code: qrText, branchId: branch['DEV-RUH-01'] })).body;
  const ready = (await staff.post(`/staff/collection-sessions/${v.collectionSessionId}/identity/dev`, { outcome: 'verified' })).body;
  const kit = withKit ? await linkTestKit(t, staff, v.collectionSessionId) : null;
  return { sessionId: v.collectionSessionId as string, ready, kit };
}
const confirm = async (staff: TestClient, p: Awaited<ReturnType<typeof prepare>>) => (await ensurePartnerRef(staff, p.sessionId), staff).post(`/staff/collection-sessions/${p.sessionId}/collect`, {
  instructionsId: p.ready.collectionInstructions.id, checklist: p.ready.collectionInstructions.checklist.map((i: { id: string }) => i.id),
});
/** A collected sample. Its only physical tracking code is the linked kit's QR (`code`) / typed Kit ID (`sample.kitId`). */
async function collected(overrides: Record<string, unknown> = {}) {
  const reg = await registrationWithQr(overrides);
  const p = await prepare(staffRuh.c, reg.text);
  const res = await confirm(staffRuh.c, p);
  expect(res.status).toBe(200);
  const sample = res.body.collection.sample as { id: string; kitId: string };
  return { ...reg, sample, kit: p.kit!, code: p.kit!.qr };
}
const act0 = (c: TestClient, side: 'staff' | 'lab', code: string, action: string, expectedStatus: string, extra: Record<string, unknown> = {}) =>
  c.post(`/${side}/samples/action`, { code, action, expectedStatus, idempotencyKey: randomUUID(), ...extra });
async function toDispatched(code: string) {
  expect((await act(staffRuh.c, 'staff', code, 'package', 'collected')).status).toBe(200);
  expect((await act(staffRuh.c, 'staff', code, 'ready_for_dispatch', 'packaged', { condition: 'intact' })).status).toBe(200);
  expect((await act(staffRuh.c, 'staff', code, 'dispatch', 'ready_for_dispatch', { courier: 'SMSA Express', laboratoryId: DEV_LAB, shipmentTrackingNumber: 'TEST-123456' })).status).toBe(200);
}
const events = async (sampleRowId: string) => (await t.db.query('SELECT * FROM custody_events WHERE sample_id = $1 ORDER BY id', [sampleRowId])).rows;

// Migration 0025: a staff 'dispatch' means the full route through LinusBio MENA to the given laboratory.
const act = (c: TestClient, side: string, code: string, action: string, expectedStatus: string, extra: Record<string, unknown> = {}) =>
  side === 'staff' && action === 'dispatch' ? toLab(t, c, code, extra as never) : act0(c, side as never, code, action, expectedStatus, extra);

describe('physical sample identification (D10: the permanent Kit ID is the only physical tracking code)', () => {
  it('collection is refused without a linked kit; with one, the sample carries the Kit ID, no sample ID or sample QR; the customer QR is spent', async () => {
    const reg = await registrationWithQr();
    const p = await prepare(staffRuh.c, reg.text, false);
    const refused = await confirm(staffRuh.c, p);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('KIT_REQUIRED');
    expect((await t.db.query('SELECT count(*)::int AS n FROM samples WHERE registration_id = $1', [reg.registration.id])).rows[0]!.n).toBe(0);

    const { registration, sample, kit, code, text } = await collected();
    expect(Object.keys(sample).sort()).toEqual(['id', 'kitId']);
    expect(sample.kitId).toBe(kit.kitId);
    expect(sample.kitId).toMatch(/^TRC-SA-\d{5,}$/);
    expect(sample.kitId).not.toContain(registration.trackingId);
    expect(code).toMatch(/k1_[A-Za-z0-9_-]{43}$/);
    expect(code).not.toContain(registration.trackingId);
    expect(extractCustomerToken(code)).toBeNull(); // the kit QR is not a customer QR
    const row = (await t.db.query(`SELECT s.kit_ref, k.status FROM samples s JOIN kits k ON k.id = s.kit_ref WHERE s.id = $1`, [sample.id])).rows[0];
    expect(row).toEqual({ kit_ref: kit.id, status: 'consumed' });
    expect((await t.db.query('SELECT count(*)::int AS n FROM sample_qr_tokens WHERE sample_id = $1', [sample.id])).rows[0]!.n).toBe(0); // no sample QR issued
    const ev = await events(sample.id);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ from_status: null, to_status: 'collected', location_type: 'branch', identified_by: 'collection_session', actor_role: 'collection_staff' });
    const qr = await t.db.query(`SELECT status FROM customer_qr_tokens WHERE registration_id = $1`, [registration.id]);
    expect(qr.rows.map((r) => r.status)).toEqual(['used']);
    expect((await staffRuh.c.post('/staff/qr/validate', { code: text, branchId: branch['DEV-RUH-01'] })).body.qrValid).toBe(false);
    const audited = (await t.db.query(`SELECT metadata FROM audit_logs WHERE action = 'sample.collected' AND target_id = $1`, [registration.id])).rows[0].metadata;
    expect(audited.kitId).toBe(kit.kitId);
    expect(audited).not.toHaveProperty('sampleId');
    // Kit tokens are stored only as a keyed hash + encrypted value; the raw token isn't anywhere.
    const token = code.slice(code.lastIndexOf('#') + 1);
    const raw = await t.db.query(`SELECT token_enc FROM kits WHERE id = $1`, [kit.id]);
    expect(raw.rows[0].token_enc).not.toContain(token);
    const logs = await t.db.query(`SELECT metadata::text AS m FROM audit_logs`);
    expect(logs.rows.some((r) => r.m.includes(token))).toBe(false);
  });

  it('concurrent collections each consume their own kit; a kit can never carry a second sample and a collected sample keeps its kit', async () => {
    const regs = await Promise.all(Array.from({ length: 5 }, () => registrationWithQr()));
    const prepared = [];
    for (const r of regs) prepared.push(await prepare(staffRuh.c, r.text));
    const results = await Promise.all(prepared.map((p) => confirm(staffRuh.c, p)));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    const ids = results.map((r) => r.body.collection.sample.kitId);
    expect(new Set(ids).size).toBe(5);
    expect(ids).toEqual(prepared.map((p) => p.kit!.kitId));
    const first = results[0]!.body.collection.sample.id;
    await expect(t.db.query(`UPDATE samples SET kit_ref = $2 WHERE id = $1`, [first, prepared[1]!.kit!.id])).rejects.toThrow(/kit of a collected sample cannot change/);
    await expect(t.db.query(`UPDATE samples SET kit_ref = NULL WHERE id = $1`, [first])).rejects.toThrow();
    // One sample per kit, and no sample without a kit (unless quarantined by migration 0024).
    const copy = `INSERT INTO samples (registration_id, branch_id, collected_by, collection_session_id, identity_verification_id, instructions_id, checklist, kit_ref)
      SELECT registration_id, branch_id, collected_by, gen_random_uuid(), identity_verification_id, instructions_id, checklist, $2::uuid FROM samples WHERE id = $1`;
    await expect(t.db.query(copy, [first, prepared[0]!.kit!.id])).rejects.toThrow();
    await expect(t.db.query(copy, [first, null])).rejects.toThrow(/samples_kit_or_quarantine/);
    // The retired Sample ID columns are gone; their archive (sample_legacy_refs) is append-only.
    await expect(t.db.query('SELECT sample_code FROM samples LIMIT 1')).rejects.toThrow();
    await expect(t.db.query('SELECT sample_seq FROM samples LIMIT 1')).rejects.toThrow();
    await t.db.query(`INSERT INTO sample_legacy_refs (sample_id, legacy_sample_code, legacy_sample_seq) VALUES ($1, $2, 1)`, [first, `TRC-SA-01/26-${letters()}-S01`]);
    await expect(t.db.query(`UPDATE sample_legacy_refs SET legacy_sample_seq = 2 WHERE sample_id = $1`, [first])).rejects.toThrow();
    await expect(t.db.query(`DELETE FROM sample_legacy_refs WHERE sample_id = $1`, [first])).rejects.toThrow();
  });

  it('a customer QR is refused by the sample scanner and a kit QR by the customer-QR scanner; retired sample codes and unknown codes reveal nothing', async () => {
    const { code, sample } = await collected();
    const reg2 = await registrationWithQr();
    expect((await staffRuh.c.post('/staff/samples/scan', { code: reg2.text })).body.error.code).toBe('SAMPLE_NOT_RECOGNISED');
    expect((await staffRuh.c.post('/staff/qr/validate', { code, branchId: branch['DEV-RUH-01'] })).body.qrValid).toBe(false);
    expect((await staffRuh.c.post('/staff/qr/validate', { code: sample.kitId, branchId: branch['DEV-RUH-01'] })).body.qrValid).toBe(false);
    for (const bad of ['http://localhost:8787/sa/en/s/#s1_' + 'A'.repeat(43), 'http://evil.example/sa/en/s/#s1_' + 'A'.repeat(43), 'hello', 'TRC-SA-11/26-99999-S01', 'TRC-SA-99999999']) {
      const s = await staffRuh.c.post('/staff/samples/scan', { code: bad });
      expect(s.status).toBe(404);
      expect(s.body.error.code).toBe('SAMPLE_NOT_RECOGNISED');
      const r = await lab.c.post('/lab/samples/scan', { code: bad });
      expect(r.status).toBe(404);
      expect(JSON.stringify(r.body)).not.toMatch(/patient|Layla/);
    }
  });
});

describe('labels (D10: the sample label is the permanent kit label)', () => {
  it('the retired sample label, label-print and sample QR image endpoints are gone; the kit QR drives custody', async () => {
    const { sample, code } = await collected({ patient: { firstName: 'Canarylabel', lastName: 'Personal', dateOfBirth: yearsAgo(8), gender: 'female' } });
    for (const p of [`/staff/samples/${sample.id}/label`, `/staff/samples/${sample.id}/qr.png`, `/staff/samples/${sample.id}/qr.svg`]) {
      expect((await staffRuh.c.get(p)).status, p).toBe(404);
    }
    for (const p of [`/admin/samples/${sample.id}/label`, `/admin/samples/${sample.id}/qr.png`, `/admin/samples/${sample.id}/qr.svg`]) {
      expect((await admin.c.get(p)).status, p).toBe(404);
    }
    expect((await staffRuh.c.post(`/staff/samples/${sample.id}/label-print`, { size: '50x30' })).status).toBe(404);
    expect((await admin.c.post(`/admin/samples/${sample.id}/label-print`, { size: '50x30' })).status).toBe(404);
    expect((await t.db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action LIKE 'sample.label%' AND target_id = $1`, [sample.id])).rows[0]!.n).toBe(0);
    const scan = await staffRuh.c.post('/staff/samples/scan', { code });
    expect(scan.status).toBe(200);
    expect(scan.body.sample).toMatchObject({ id: sample.id, kitId: sample.kitId });
    expect(JSON.stringify(scan.body)).not.toMatch(/Canarylabel|Personal|@|\+966|sampleId/);
    const other = await staffAt(['DEV-JED-01']);
    expect((await other.c.post('/staff/samples/scan', { code })).body.error.code).toBe('BRANCH_NOT_AUTHORIZED');
  });
});

describe('branch custody: package, ready, dispatch', () => {
  it('a scan never changes status; staff see age/gender only; the matrix and required handover data are enforced', async () => {
    const { sample, code } = await collected({ patient: { firstName: 'Canaryscan', lastName: 'Hidden', dateOfBirth: yearsAgo(9), gender: 'male' }, contact: { fullName: 'Canary Parent', phone: '0551112299' } });
    const scan = await staffRuh.c.post('/staff/samples/scan', { code });
    expect(Object.keys(scan.body.sample).sort()).toEqual(STAFF_SAMPLE_KEYS);
    expect(scan.body.sample).toMatchObject({ status: 'collected', patientGender: 'male', allowedActions: ['package'] });
    expect(JSON.stringify(scan.body)).not.toMatch(/Canary|Hidden|@|551112299|dateOfBirth/);
    expect((await events(sample.id))).toHaveLength(1);
    // Migration 0025: direct partner-to-laboratory dispatch is retired; dispatch to MENA only from "ready for dispatch".
    expect((await act0(staffRuh.c, 'staff', code, 'dispatch', 'collected', { courier: 'X', laboratoryId: DEV_LAB, shipmentTrackingNumber: 'Y' })).body.error.code).toBe('DIRECT_LAB_DISPATCH_NOT_ALLOWED');
    expect((await act0(staffRuh.c, 'staff', code, 'ready_for_dispatch', 'collected', { condition: 'intact' })).body.error.code).toBe('TRANSITION_NOT_ALLOWED');
    expect((await act(staffRuh.c, 'staff', code, 'package', 'packaged')).body.error.code).toBe('STATUS_CHANGED');
    expect((await act(staffRuh.c, 'staff', code, 'receive', 'collected', { condition: 'intact' })).body.error.code).toBe('ACTION_NOT_ALLOWED');
    expect((await act(staffRuh.c, 'staff', code, 'package', 'collected')).body.status).toBe('packaged');
    expect((await act(staffRuh.c, 'staff', code, 'ready_for_dispatch', 'packaged', { condition: 'intact' })).body.status).toBe('ready_for_dispatch');
    expect((await act0(staffRuh.c, 'staff', code, 'dispatch_to_mena', 'ready_for_dispatch', { condition: 'intact', courier: 'SMSA' })).body.error.code).toBe('DOMESTIC_DISPATCH_RETIRED');
    expect((await act0(staffRuh.c, 'staff', code, 'dispatch_to_laboratory', 'ready_for_dispatch')).body.error.code).toBe('ACTION_NOT_ALLOWED');
    await act(staffRuh.c, 'staff', code, 'dispatch', 'ready_for_dispatch', { courier: 'Aramex', laboratoryId: DEV_LAB, shipmentTrackingNumber: 'AWB-778899' });
    const d = await act0(staffRuh.c, 'staff', code, 'package', 'dispatched');
    expect(d.body.error.code).toBe('TRANSITION_NOT_ALLOWED');
    const ev = await events(sample.id);
    expect(ev.map((e) => e.to_status)).toEqual(['collected', 'packaged', 'ready_for_dispatch', 'picked_up_from_partner', 'received_at_mena', 'ready_for_shipment', 'dispatched']);
    expect(ev[3]).toMatchObject({ from_status: 'ready_for_dispatch', identified_by: 'kit_qr', location_type: 'branch' });
    // D16: picked up at the branch by LinusBio MENA (Kit QR scanned at pickup); no domestic courier data.
    expect(ev[3].handover).toMatchObject({ verification: 'kit_label_scanned_at_pickup', centralLocation: 'LBM-MENA-CI', pickedUpBy: 'linusbio_mena', pickupLocation: 'partner_branch:DEV-RUH-01' });
    expect(ev[3].handover.courier).toBeUndefined();
    expect(ev[4]).toMatchObject({ location_type: 'central_inventory', identified_by: 'kit_qr' });
    expect(ev[6]).toMatchObject({ from_status: 'ready_for_shipment', location_type: 'central_inventory' });
    expect(ev[6].handover).toMatchObject({ courier: 'Aramex', shipmentTrackingNumber: 'AWB-778899', handedOverBy: 'linusbio_mena' });
    const reg = (await t.db.query('SELECT r.status FROM registrations r JOIN samples s ON s.registration_id = r.id WHERE s.id = $1', [sample.id])).rows[0];
    expect(reg.status).toBe('dispatched');
    // Nobody can record "in transit" without transport accounts.
    expect((await act(staffRuh.c, 'staff', code, 'receive', 'dispatched', { condition: 'intact' })).status).toBe(422);
  });

  it('staff of another branch can neither scan nor act; requests are idempotent', async () => {
    const { sample, code } = await collected();
    const other = await staffAt(['DEV-JED-01']);
    expect((await other.c.post('/staff/samples/scan', { code })).body.error.code).toBe('BRANCH_NOT_AUTHORIZED');
    expect((await act(other.c, 'staff', code, 'package', 'collected')).body.error.code).toBe('BRANCH_NOT_AUTHORIZED');
    const key = randomUUID();
    const body = { code, action: 'package', expectedStatus: 'collected', idempotencyKey: key };
    const [a, b] = await Promise.all([staffRuh.c.post('/staff/samples/action', body), staffRuh.c.post('/staff/samples/action', body)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect([a.body.replayed, b.body.replayed].sort()).toEqual([false, true]);
    expect((await events(sample.id)).filter((e) => e.to_status === 'packaged')).toHaveLength(1);
    // The typed Kit ID works as a fallback identification and is recorded as such.
    expect((await act(staffRuh.c, 'staff', sample.kitId, 'ready_for_dispatch', 'packaged', { condition: 'intact' })).status).toBe(200);
    expect((await events(sample.id)).at(-1).identified_by).toBe('kit_id_entry');
  });
});

describe('laboratory', () => {
  it('only assigned lab operators use the lab API; the lab view has no patient data at all', async () => {
    const { code } = await collected({ patient: { firstName: 'Canarylab', lastName: 'Nobody', dateOfBirth: yearsAgo(7), gender: 'female' } });
    await toDispatched(code);
    // Two-step is optional (migration 0028); a lab operator not assigned to this sample's laboratory still sees nothing.
    const noMfa = await t.staff(['lab_operator']);
    expect((await noMfa.c.post('/lab/samples/scan', { code })).body.error.code).toBe('SAMPLE_NOT_RECOGNISED');
    for (const c of [staffRuh.c, (await t.customer()).c]) {
      for (const p of ['/lab/me', '/lab/dashboard', '/lab/history']) expect((await c.get(p)).status).toBe(403);
      expect((await c.post('/lab/samples/scan', { code })).status).toBe(403);
    }
    expect((await t.client().get('/lab/dashboard')).status).toBe(401);
    const scan = await lab.c.post('/lab/samples/scan', { code });
    expect(Object.keys(scan.body.sample).sort()).toEqual(LAB_SAMPLE_KEYS);
    expect(scan.body.sample.allowedActions).toEqual(['receive', 'reject']);
    expect(scan.body.sample.patientAge).toEqual({ years: 7 }); // Phase 9 D12: whole years, gender
    expect(scan.body.sample.patientDateOfBirth).toMatch(/^\d{4}-\d{2}-\d{2}$/); // owner, 24 Dec 2026
    expect(scan.body.sample.patientGender).toBe('female');
    expect(JSON.stringify(scan.body)).not.toMatch(/Canarylab|Nobody|sexAtBirth|@/);
    const dash = (await lab.c.get('/lab/dashboard')).body;
    expect(scan.body.sample.kitId).toMatch(/^TRC-SA-\d{5,}$/);
    expect(dash.incoming.some((x: { kitId: string }) => x.kitId === scan.body.sample.kitId)).toBe(true);
    expect(JSON.stringify(dash)).not.toMatch(/Canarylab|@/);
  });

  it('receipt needs a recorded condition and explicit confirmation; concurrent receipts record exactly one; analysis to report', async () => {
    const { sample, code, email, registration } = await collected();
    await toDispatched(code);
    expect((await act(lab.c, 'lab', code, 'receive', 'dispatched')).body.error.code).toBe('CONDITION_REQUIRED');
    const results = await Promise.all(Array.from({ length: 6 }, () => act(lab.c, 'lab', code, 'receive', 'dispatched', { condition: 'intact' })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(5);
    expect((await events(sample.id)).filter((e) => e.to_status === 'received_by_laboratory')).toHaveLength(1);
    await t.waitForMail(email, 'sample_received');
    expect((await act(lab.c, 'lab', code, 'start_analysis', 'received_by_laboratory')).status).toBe(200);
    expect((await act(lab.c, 'lab', code, 'complete_analysis', 'analysis_in_progress')).status).toBe(200);
    expect((await act(lab.c, 'lab', code, 'report_available', 'analysis_completed')).body.error.code).toBe('REPORT_CONFIRMATION_REQUIRED');
    expect((await act(lab.c, 'lab', code, 'report_available', 'analysis_completed', { reportDeliveryConfirmed: true })).body.status).toBe('report_available');
    expect((await act(lab.c, 'lab', code, 'reject', 'report_available', { reasonCategory: 'other', remarks: 'late' })).body.error.code).toBe('TRANSITION_NOT_ALLOWED');
    const mail = await t.waitForMail(email, 'report_available');
    expect(JSON.stringify(mail.data)).not.toMatch(/Layla|-S01|s1_/);
    const timeline = (await (await t.client()).get(`/me/registrations/${registration.id}`)).status; // signed-out
    expect(timeline).toBe(401);
  });
});

describe('rejection and recollection', () => {
  it('rejection needs a reason; the rejected sample and its history are kept; recollection issues a new QR and needs a new kit after fresh verification; the Order ID stays', async () => {
    const reg = await collected();
    const { sample, code, registration, email, c: custC } = reg;
    await toDispatched(code);
    expect((await act(lab.c, 'lab', code, 'reject', 'dispatched')).body.error.code).toBe('REJECTION_REASON_REQUIRED');
    expect((await act(lab.c, 'lab', code, 'reject', 'dispatched', { reasonCategory: 'other' })).body.error.code).toBe('REMARKS_REQUIRED');
    expect((await act(staffRuh.c, 'staff', code, 'reject', 'dispatched', { reasonCategory: 'damaged_packaging' })).body.error.code).toBe('ACTION_NOT_ALLOWED');
    const rej = await act(lab.c, 'lab', code, 'reject', 'dispatched', { reasonCategory: 'damaged_packaging', condition: 'damaged', remarks: 'Internal: tube cracked in transit' });
    expect(rej.body.status).toBe('rejected');
    expect((await act(lab.c, 'lab', code, 'start_analysis', 'rejected')).body.error.code).toBe('TRANSITION_NOT_ALLOWED');

    // Customer timeline: an issue, no internal remarks, no staff identities.
    let mine = (await custC.get(`/me/registrations/${registration.id}`)).body.registration;
    expect(mine.timeline.map((s: { step: string }) => s.step)).toEqual(['registration_completed', 'sample_collected', 'sample_dispatched', 'received_at_linusbio', 'sent_to_laboratory', 'sample_issue']);
    expect(JSON.stringify(mine.timeline)).not.toMatch(/cracked|damaged_packaging|Aramex|SMSA|@/);
    expect((await (await t.customer()).c.get(`/me/registrations/${registration.id}`)).status).toBe(404); // other customers

    // Only admins with registration.manage may authorise recollection.
    expect((await lab.c.post(`/admin/registrations/${registration.id}/recollection`, { reason: 'Lab rejected, recollect' })).status).toBe(403);
    expect((await admin.c.post(`/admin/registrations/${registration.id}/recollection`, {})).status).toBe(422);
    const auth = await admin.c.post(`/admin/registrations/${registration.id}/recollection`, { reason: 'Packaging damaged in transit; recollect' });
    expect(auth.body).toMatchObject({ status: 'recollection_authorized', trackingId: registration.trackingId, rejectedKitId: sample.kitId });
    expect(auth.body).not.toHaveProperty('rejectedSampleId');
    expect((await admin.c.post(`/admin/registrations/${registration.id}/recollection`, { reason: 'twice please' })).body.error.code).toBe('RECOLLECTION_NOT_ALLOWED');
    await t.waitForMail(email, 'recollection_required');
    const newQr = (await t.waitForMail(email, 'registration_qr_resend'));
    expect(newQr).toBeTruthy();

    // The old (spent) QR stays spent; the new QR goes through the full collection flow again.
    expect((await staffRuh.c.post('/staff/qr/validate', { code: reg.text, branchId: branch['DEV-RUH-01'] })).body.qrValid).toBe(false);
    const png = await getBinary(t, custC, `/me/registrations/${registration.id}/qr.png`);
    const newText = decodeQrPng(png.body)!;
    expect(newText).not.toBe(reg.text);
    const v = (await staffRuh.c.post('/staff/qr/validate', { code: newText, branchId: branch['DEV-RUH-01'] })).body;
    expect(v.identityVerification.status).toBe('not_verified'); // fresh verification required
    const p2 = await prepare(staffRuh.c, newText, false);
    expect((await confirm(staffRuh.c, p2)).body.error.code).toBe('KIT_REQUIRED'); // the rejected sample's kit was released
    const reuse = await staffRuh.c.post(`/staff/collection-sessions/${p2.sessionId}/kit`, { code });
    expect(reuse.status).toBe(409);
    expect(reuse.body.error.code).toBe('KIT_CONSUMED'); // a consumed kit is never reused
    const newKit = await linkTestKit(t, staffRuh.c, p2.sessionId);
    const second = await confirm(staffRuh.c, p2);
    expect(second.status).toBe(200);
    expect(second.body.collection.trackingId).toBe(registration.trackingId); // the Order ID stays
    expect(second.body.collection.sample.kitId).toBe(newKit.kitId);
    expect(newKit.kitId).not.toBe(sample.kitId);
    const all = await t.db.query('SELECT s.id, k.kit_code, s.status FROM samples s JOIN kits k ON k.id = s.kit_ref WHERE s.registration_id = $1 ORDER BY s.collected_at, s.id', [registration.id]);
    expect(all.rows).toEqual([{ id: sample.id, kit_code: sample.kitId, status: 'rejected' }, { id: second.body.collection.sample.id, kit_code: newKit.kitId, status: 'collected' }]);
    const detail = (await admin.c.get(`/admin/samples/${sample.id}`)).body.sample;
    expect(detail.registrationSamples).toEqual([{ id: sample.id, kitId: sample.kitId, status: 'rejected' }, { id: second.body.collection.sample.id, kitId: newKit.kitId, status: 'collected' }]);
    expect((await events(sample.id)).map((e) => e.to_status)).toEqual(['collected', 'packaged', 'ready_for_dispatch', 'picked_up_from_partner', 'received_at_mena', 'ready_for_shipment', 'dispatched', 'rejected']);
    mine = (await custC.get(`/me/registrations/${registration.id}`)).body.registration;
    expect(mine.timeline.map((s: { step: string }) => s.step)).toEqual(['registration_completed', 'sample_collected', 'sample_dispatched', 'received_at_linusbio', 'sent_to_laboratory', 'sample_issue', 'recollection_required', 'sample_collected']);
  });
});

describe('admin custody management and append-only history', () => {
  it('lists and searches samples, shows the full timeline, corrects by appending; history can’t be edited', async () => {
    const { sample, code, registration } = await collected();
    await toDispatched(code);
    const list = (await admin.c.get(`/admin/samples?q=${encodeURIComponent(sample.kitId)}`)).body;
    expect(list.items.map((x: { id: string }) => x.id)).toEqual([sample.id]);
    expect(list.items[0]).toMatchObject({ kitId: sample.kitId, trackingId: registration.trackingId, registrationId: registration.id, quarantined: false });
    expect(list.items[0]).not.toHaveProperty('sampleId');
    expect((await admin.c.get(`/admin/samples?q=${encodeURIComponent(registration.trackingId)}`)).body.items.length).toBeGreaterThanOrEqual(1);
    expect((await admin.c.get('/admin/samples?status=dispatched')).body.items.every((x: { status: string }) => x.status === 'dispatched')).toBe(true);
    const detail = (await admin.c.get(`/admin/samples/${sample.id}`)).body;
    expect(detail.sample).toMatchObject({ kitId: sample.kitId, trackingId: registration.trackingId, quarantined: null });
    for (const gone of ['sampleId', 'labelPrints', 'qr']) expect(detail.sample).not.toHaveProperty(gone);
    expect(detail.sample.events.map((e: { to: string }) => e.to)).toEqual(['collected', 'packaged', 'ready_for_dispatch', 'picked_up_from_partner', 'received_at_mena', 'ready_for_shipment', 'dispatched']);
    expect(detail.sample.events[6].handover).toMatchObject({ courier: 'SMSA Express', shipmentTrackingNumber: 'TEST-123456' });
    // A wrong dispatch record is corrected by a new event, never by editing.
    const wrong = detail.sample.events[6].id;
    expect((await admin.c.post(`/admin/samples/${sample.id}/correct`, { eventId: wrong, toStatus: 'ready_for_dispatch' })).status).toBe(422);
    expect((await admin.c.post(`/admin/samples/${sample.id}/correct`, { eventId: wrong, toStatus: 'ready_for_dispatch', reason: 'Dispatch recorded before courier pickup' })).body.status).toBe('corrected');
    const after = (await admin.c.get(`/admin/samples/${sample.id}`)).body.sample;
    expect(after.status).toBe('ready_for_dispatch');
    expect(after.events.at(-1)).toMatchObject({ type: 'correction', correctsEventId: wrong, to: 'ready_for_dispatch', remarks: 'Dispatch recorded before courier pickup' });
    expect(after.events.find((e: { id: number }) => e.id === wrong)).toMatchObject({ to: 'dispatched' }); // original kept
    await expect(t.db.query('UPDATE custody_events SET to_status = $2 WHERE id = $1', [wrong, 'packaged'])).rejects.toThrow();
    await expect(t.db.query('DELETE FROM custody_events WHERE id = $1', [wrong])).rejects.toThrow();
    await expect(t.db.query('DELETE FROM samples WHERE id = $1', [sample.id])).rejects.toThrow();
  });

  it('custody admin endpoints are refused to collection staff, lab operators, auditors and customers', async () => {
    const { sample } = await collected();
    const auditor = await t.mfaStaff(['auditor']);
    for (const c of [staffRuh.c, lab.c, auditor.c, (await t.customer()).c]) {
      expect((await c.get('/admin/samples')).status).toBe(403);
      expect((await c.get(`/admin/samples/${sample.id}`)).status).toBe(403);
      expect((await c.post(`/admin/samples/${sample.id}/correct`, { eventId: 1, toStatus: 'collected', reason: 'trying it out' })).status).toBe(403);
    }
  });
});

describe('laboratory age and gender (Phase 9 D12)', () => {
  it('a birth-month record (no day) gives the smallest possible age, marked approximate; the birth month is returned without an invented day', async () => {
    const { registration, code } = await collected({ relationship: 'self', patient: { firstName: 'Monthonly', lastName: 'Canary', dateOfBirth: yearsAgo(30), gender: 'male' } });
    // Convert the synthetic patient to a Stage B month-precision record (the shape migration 0013 allows).
    const [y, m] = yearsAgo(30).split('-').map(Number) as [number, number];
    await t.db.query(
      `UPDATE patients SET dob_precision = 'month', date_of_birth = NULL, birth_year = $2, birth_month = $3
        WHERE id = (SELECT patient_id FROM registrations WHERE id = $1)`, [registration.id, y, m]);
    await toDispatched(code);
    const scan = await lab.c.post('/lab/samples/scan', { code });
    expect(Object.keys(scan.body.sample).sort()).toEqual(LAB_SAMPLE_KEYS);
    expect(scan.body.sample.patientAge).toEqual({ years: 29, approximate: true }); // birth month this month: smallest possible age
    expect(scan.body.sample.patientDateOfBirth).toBe(`${y}-${String(m).padStart(2, '0')}`);
    expect(scan.body.sample.patientGender).toBe('male');
    const body = JSON.stringify(scan.body);
    for (const leak of ['Monthonly', 'Canary', `"${y}"`, `:${y}`, 'birthYear', 'birthMonth', 'months', 'totalMonths', 'dob']) {
      expect(body).not.toContain(leak);
    }
    const act1 = await act(lab.c, 'lab', code, 'receive', 'dispatched', { condition: 'intact' });
    expect(act1.body.sample.patientAge).toEqual({ years: 29, approximate: true });
    expect(Object.keys(act1.body.sample).sort()).toEqual(LAB_SAMPLE_KEYS);
  });

  it('canary: no restricted identity, contact, guardian or consent value reaches any laboratory endpoint', async () => {
    const mark = `Zq${letters()}`;
    const { registration, sample, code } = await collected({
      patient: { firstName: `${mark}First`, lastName: `${mark}Last`, dateOfBirth: yearsAgo(9, 40), gender: 'female' },
      contact: { fullName: `${mark} Guardian`, phone: '0558887766' },
    });
    const reg = (await t.db.query<{ contact_email: string; dob: string }>(
      `SELECT r.contact_email, p.date_of_birth::text AS dob FROM registrations r JOIN patients p ON p.id = r.patient_id WHERE r.id = $1`, [registration.id])).rows[0]!;
    await toDispatched(code);
    const scan = await lab.c.post('/lab/samples/scan', { code });
    const responses = [
      scan,
      await act(lab.c, 'lab', code, 'receive', 'dispatched', { condition: 'intact' }),
      await lab.c.get('/lab/dashboard'),
      await lab.c.get('/lab/history'),
      await lab.c.get(`/lab/history?q=${encodeURIComponent(sample.kitId)}`),
    ];
    const restricted = [mark, '558887766', reg.contact_email, 'Guardian', 'firstName', 'lastName', 'fullName', 'email', 'phone',
      'birthYear', 'birthMonth', 'nationalId', 'iqama', 'passport', 'address', 'guardian', 'consent', 'sexAtBirth']; // Milestone 4: the questionnaire IS shown to the lab (null for this legacy order); consent never
    for (const r of responses) {
      expect(r.status).toBe(200);
      const body = JSON.stringify(r.body);
      for (const leak of restricted) expect(body.toLowerCase()).not.toContain(leak.toLowerCase());
    }
    // Only the single-sample views carry age, date of birth and gender; the operational lists carry neither.
    expect(scan.body.sample.patientAge).toEqual({ years: 9 });
    expect(scan.body.sample.patientDateOfBirth).toBe(reg.dob);
    for (const r of responses.slice(2)) expect(JSON.stringify(r.body)).not.toMatch(/patientAge|patientDateOfBirth|patientGender/);
  });

  it('roles without the laboratory permission cannot read age or gender through the lab API', async () => {
    const { code } = await collected();
    await toDispatched(code);
    const auditor = await t.mfaStaff(['auditor']);
    for (const c of [staffRuh.c, auditor.c, (await t.customer()).c]) {
      const r = await c.post('/lab/samples/scan', { code });
      expect(r.status).toBe(403);
      expect(JSON.stringify(r.body)).not.toMatch(/patientAge|patientDateOfBirth|patientGender/);
      expect((await act(c, 'lab', code, 'receive', 'dispatched', { condition: 'intact' })).status).toBe(403);
    }
    const anon = await t.client().post('/lab/samples/scan', { code });
    expect([401, 403]).toContain(anon.status);
    expect(JSON.stringify(anon.body)).not.toMatch(/patientAge|patientDateOfBirth|patientGender/);
  });
});

describe('privacy regression across every Phase 6 endpoint', () => {
  it('no staff or lab response contains patient names, contacts, DOB or guardian data', async () => {
    const canary = `Canary${letters()}`;
    const { sample, code } = await collected({ patient: { firstName: canary, lastName: canary, dateOfBirth: yearsAgo(10), gender: 'female' }, contact: { fullName: `${canary} Guardian`, phone: '0559990011' } });
    const responses = [
      await staffRuh.c.get('/staff/samples'), await staffRuh.c.post('/staff/samples/scan', { code }), await staffRuh.c.post('/staff/samples/scan', { code: sample.kitId }),
      await act(staffRuh.c, 'staff', code, 'package', 'collected'),
      await lab.c.get('/lab/dashboard'), await lab.c.post('/lab/samples/scan', { code }), await lab.c.get('/lab/history'), // (/lab/me returns the operator's own email by design)
      await staffRuh.c.get('/staff/history'),
    ];
    for (const r of responses) {
      const body = JSON.stringify(r.body);
      for (const leak of [canary, '559990011', '@example.com', 'dateOfBirth', 'guardian']) expect(body).not.toContain(leak);
    }
  });
});
