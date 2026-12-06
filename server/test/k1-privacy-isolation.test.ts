import { createHash, randomUUID } from 'node:crypto';
import { toLab } from './helpers/mena.ts';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assignBranch, customerWithRegistration, decodeQrPng, getBinary } from './helpers/registration.ts';
import { linkTestKit } from './helpers/kits.ts';
import { setupTestApp, type TestClient, type TestEnv } from './helpers/test-app.ts';

// K1 (owner approval 1 Dec 2026, Order ID correction the same day): privacy and laboratory isolation. Synthetic data only.
//   * Collection staff and laboratory: Kit ID, Customer ID, Order ID, Partner ID, LIS ID, Sample ID; initials "M. A.", age, gender.
//   * Never names, contacts, consent choices (staff) or consent information (laboratory).
//   * Laboratory: only samples routed to the operator's own laboratory are visible,
//     on EVERY lab endpoint (scan, action, dashboard, history, LIS ID, report metadata, upload create/chunk/complete).
//   * Unrouted samples are invisible to laboratories until an administrator names the laboratory (once, audited).
let t: TestEnv;
let branch: Record<string, string>;
let staff: Awaited<ReturnType<TestEnv['staff']>>;
let labA: Awaited<ReturnType<TestEnv['labOperator']>>;
let labB: Awaited<ReturnType<TestEnv['mfaStaff']>>;
let admin: Awaited<ReturnType<TestEnv['mfaStaff']>>;
let LAB_A = '';
let LAB_B = '';

beforeAll(async () => {
  t = await setupTestApp();
  // Report store in a temporary folder (uploads are refused before any scan in these tests).
  t.config.reports = { dir: await fs.mkdtemp(path.join(os.tmpdir(), 'traced-k1-')), maxBytes: 25 * 1024 * 1024, quotaBytes: 500 * 1024 * 1024, minFreeBytes: 10 * 1024 * 1024, clamd: { host: '127.0.0.1', port: 9 } };
  branch = Object.fromEntries((await t.db.query<{ code: string; id: string }>('SELECT code, id FROM collection_branches')).rows.map((r) => [r.code, r.id]));
  staff = await t.staff(['collection_staff']);
  await assignBranch(t, staff.userId, branch['DEV-RUH-01']!);
  LAB_A = await t.devLabId();
  LAB_B = (await t.db.query<{ id: string }>(`INSERT INTO laboratories (code, name, country) VALUES ('TEST-LAB-B', '[TEST] Second synthetic laboratory', 'US') RETURNING id`)).rows[0]!.id;
  labA = await t.labOperator();
  labB = await t.mfaStaff(['lab_operator']);
  await t.db.query('INSERT INTO staff_lab_assignments (user_id, laboratory_id) VALUES ($1, $2)', [labB.userId, LAB_B]);
  admin = await t.mfaStaff(['admin']);
}, 120_000);
afterAll(async () => t.close());

const act0 = (c: TestClient, side: 'staff' | 'lab', code: string, action: string, expectedStatus: string, extra: Record<string, unknown> = {}) =>
  c.post(`/${side}/samples/action`, { code, action, expectedStatus, idempotencyKey: randomUUID(), ...extra });

/** A collected sample at DEV-RUH-01 (synthetic patient "Canaryfirst Canarylast"), optionally dispatched. */
async function collected(patient = { firstName: 'Canaryfirst', lastName: 'Canarylast' }) {
  const cust = await customerWithRegistration(t, { branchId: branch['DEV-RUH-01'], patient: { ...patient, dateOfBirth: '2018-03-10', gender: 'female' } });
  const qr = decodeQrPng((await getBinary(t, cust.c, `/me/registrations/${cust.registration.id}/qr.png`)).body)!;
  const v = (await staff.c.post('/staff/qr/validate', { code: qr, branchId: branch['DEV-RUH-01'] })).body;
  await linkTestKit(t, staff.c, v.collectionSessionId); // D10: collected with a permanent kit
  const ready = (await staff.c.post(`/staff/collection-sessions/${v.collectionSessionId}/identity/dev`, { outcome: 'verified' })).body;
  const col = await staff.c.post(`/staff/collection-sessions/${v.collectionSessionId}/collect`, { instructionsId: ready.collectionInstructions.id, checklist: ready.collectionInstructions.checklist.map((i: { id: string }) => i.id) });
  expect(col.status).toBe(200);
  const sample = col.body.collection.sample as { id: string; kitId: string };
  return { cust, sample, sid: v.collectionSessionId as string, qr, col: col.body };
}
async function dispatchedTo(labId: string) {
  const c = await collected();
  await act(staff.c, 'staff', c.sample.kitId, 'package', 'collected');
  await act(staff.c, 'staff', c.sample.kitId, 'ready_for_dispatch', 'packaged', { condition: 'intact' });
  expect((await act(staff.c, 'staff', c.sample.kitId, 'dispatch', 'ready_for_dispatch', { courier: 'Aramex', shipmentTrackingNumber: 'K1-1', laboratoryId: labId })).status).toBe(200);
  return c;
}

// Migration 0025: a staff 'dispatch' means the full route through LinusBio MENA to the given laboratory.
const act = (c: TestClient, side: string, code: string, action: string, expectedStatus: string, extra: Record<string, unknown> = {}) =>
  side === 'staff' && action === 'dispatch' ? toLab(t, c, code, extra as never) : act0(c, side as never, code, action, expectedStatus, extra);

describe('K1: dispatch names its destination laboratory', () => {
  it('a dispatch without a laboratory is refused', async () => {
    const c = await collected();
    await act(staff.c, 'staff', c.sample.kitId, 'package', 'collected');
    await act(staff.c, 'staff', c.sample.kitId, 'ready_for_dispatch', 'packaged', { condition: 'intact' });
    // Migration 0025: the laboratory is chosen by LinusBio MENA at the international shipment, where it is required.
    expect((await act0(staff.c, 'staff', c.sample.kitId, 'dispatch', 'ready_for_dispatch', { courier: 'Aramex', shipmentTrackingNumber: 'K1-2' })).body.error.code).toBe('DIRECT_LAB_DISPATCH_NOT_ALLOWED');
    await expect(toLab(t, staff.c, c.sample.kitId, { courier: 'Aramex', shipmentTrackingNumber: 'K1-2' })).rejects.toThrow(/shipment prepared failed: 422/);
  });
});

describe('K1: laboratory isolation on every lab endpoint', () => {
  it('another laboratory sees nothing about a sample routed to laboratory A', async () => {
    const { sample, cust } = await dispatchedTo(LAB_A);
    // Laboratory A: visible.
    expect((await labA.c.post('/lab/samples/scan', { code: sample.kitId })).status).toBe(200);
    expect((await labA.c.get('/lab/dashboard')).body.incoming.some((x: { id: string }) => x.id === sample.id)).toBe(true);
    // Laboratory B: every endpoint answers as if the sample did not exist.
    const notFound = async (res: Promise<{ status: number; body: { error?: { code: string } } }>) => expect((await res).status).toBe(404);
    await notFound(labB.c.post('/lab/samples/scan', { code: sample.kitId }));
    await notFound(act(labB.c, 'lab', sample.kitId, 'receive', 'dispatched', { condition: 'intact' }));
    await notFound(labB.c.get(`/lab/samples/${sample.id}/reports`));
    const pdf = Buffer.from(`%PDF-1.7\n${'x'.repeat(200)}`);
    await notFound(labB.c.post('/lab/reports/uploads', { sampleRecordId: sample.id, confirmKitId: sample.kitId, labTestId: 'K1XB01', reportDate: '2026-01-01', physicianReviewRequired: null, toxicHigh: null, fileName: 'a.pdf', sizeBytes: pdf.length, sha256: createHash('sha256').update(pdf).digest('hex') }));
    expect((await labB.c.get('/lab/dashboard')).body.incoming.some((x: { id: string }) => x.id === sample.id)).toBe(false);
    // Lab A receives; B still cannot enter an LIS ID or see the sample in its history.
    expect((await act(labA.c, 'lab', sample.kitId, 'receive', 'dispatched', { condition: 'intact' })).status).toBe(200);
    await notFound(labB.c.post(`/lab/samples/${sample.id}/lis-id`, { lisId: 'LBB000001' }));
    expect((await labB.c.get('/lab/history')).body.items.some((x: { id: string }) => x.id === sample.id)).toBe(false);
    expect((await labA.c.get('/lab/history')).body.items.some((x: { id: string }) => x.id === sample.id)).toBe(true);
    expect((await labA.c.post(`/lab/samples/${sample.id}/lis-id`, { lisId: 'LBA000001' })).status).toBeLessThan(300);
    // Nothing identifying leaks through any of B's refusals.
    for (const r of [await labB.c.post('/lab/samples/scan', { code: sample.kitId }), await labB.c.get('/lab/history')]) {
      expect(JSON.stringify(r.body)).not.toMatch(/Canary|TRC-SA-\d{2}\/\d{2}-\d{5}(?!-S)/);
    }
    void cust;
  });

  it('a revoked assignment stops an upload in progress; unrouted samples are invisible until an administrator routes them (once, audited)', async () => {
    const { sample } = await dispatchedTo(LAB_A);
    await act(labA.c, 'lab', sample.kitId, 'receive', 'dispatched', { condition: 'intact' });
    await act(labA.c, 'lab', sample.kitId, 'start_analysis', 'received_by_laboratory');
    await act(labA.c, 'lab', sample.kitId, 'complete_analysis', 'analysis_in_progress');
    const op = await t.labOperator();
    const pdf = Buffer.from(`%PDF-1.7\n${'s'.repeat(200)}`);
    const start = await op.c.post('/lab/reports/uploads', { sampleRecordId: sample.id, confirmKitId: sample.kitId, labTestId: 'K1T1', reportDate: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date()), physicianReviewRequired: false, toxicHigh: false, fileName: 'k1.pdf', sizeBytes: pdf.length, sha256: createHash('sha256').update(pdf).digest('hex') });
    expect(start.status).toBe(201);
    await t.db.query('UPDATE staff_lab_assignments SET revoked_at = now() WHERE user_id = $1', [op.userId]);
    expect((await op.c.post(`/lab/reports/uploads/${start.body.uploadId}/chunks`, { index: 0, data: pdf.toString('base64') })).status).toBe(404);
    expect((await op.c.post(`/lab/reports/uploads/${start.body.uploadId}/complete`)).status).toBe(404);

    // A legacy sample dispatched before a laboratory was required (no destination): invisible to every laboratory.
    const legacy = await collected();
    await act(staff.c, 'staff', legacy.sample.kitId, 'package', 'collected');
    await act(staff.c, 'staff', legacy.sample.kitId, 'ready_for_dispatch', 'packaged', { condition: 'intact' });
    await t.db.query(`UPDATE samples SET status = 'dispatched' WHERE id = $1`, [legacy.sample.id]);
    for (const l of [labA, labB]) {
      expect((await l.c.post('/lab/samples/scan', { code: legacy.sample.kitId })).status).toBe(404);
      expect((await l.c.get('/lab/dashboard')).body.incoming.some((x: { id: string }) => x.id === legacy.sample.id)).toBe(false);
    }
    // Only an administrator can route it (with a reason); then only laboratory A sees it; it can never be re-routed.
    expect((await labA.c.post(`/admin/samples/${legacy.sample.id}/laboratory`, { laboratoryId: LAB_A, reason: 'legacy dispatch' })).status).toBe(403);
    expect((await admin.c.post(`/admin/samples/${legacy.sample.id}/laboratory`, { laboratoryId: LAB_A, reason: 'no' })).status).toBe(422);
    expect((await admin.c.post(`/admin/samples/${legacy.sample.id}/laboratory`, { laboratoryId: LAB_A, reason: 'Dispatched before destinations were required' })).body).toEqual({ assigned: true, laboratory: 'DEV-LAB-01' });
    expect((await admin.c.post(`/admin/samples/${legacy.sample.id}/laboratory`, { laboratoryId: LAB_B, reason: 'Trying to move it elsewhere' })).body.error.code).toBe('LABORATORY_ALREADY_SET');
    expect((await labA.c.post('/lab/samples/scan', { code: legacy.sample.kitId })).status).toBe(200);
    expect((await labB.c.post('/lab/samples/scan', { code: legacy.sample.kitId })).status).toBe(404);
    expect((await t.db.query(`SELECT 1 FROM audit_logs WHERE action = 'sample.laboratory_assigned' AND target_id = $1`, [legacy.sample.id])).rowCount).toBe(1);
    await expect(t.db.query('UPDATE samples SET laboratory_id = $2 WHERE id = $1', [legacy.sample.id, LAB_B])).rejects.toThrow(/cannot change/);
  });
});

describe('K1: identity data per role', () => {
  it('collection staff see the five identifiers, initials, age and gender; never names, contacts, consent choices or answers', async () => {
    const c = await collected();
    const order = c.cust.registration as { trackingId: string };
    const customerId = (await c.cust.c.get('/me/profile')).body.profile.customerId as string;
    const scan = (await staff.c.get(`/staff/collection-sessions/${c.sid}`)).body;
    const sample = (await staff.c.post('/staff/samples/scan', { code: c.sample.kitId })).body.sample;
    // D10 (final, 1 Dec 2026): Order ID and the permanent Kit ID are visible to authorised staff; there is no Sample ID.
    expect(c.col.collection.trackingId).toBe(order.trackingId);
    expect(sample).toMatchObject({ trackingId: order.trackingId, kitId: c.sample.kitId, patientGender: 'female', patientAge: { years: expect.any(Number) } });
    expect(sample).not.toHaveProperty('sampleId');
    const responses = [c.col, scan, (await staff.c.get('/staff/samples')).body, { sample }, (await staff.c.get('/staff/history')).body,
      (await staff.c.get('/staff/home-visits/assigned')).body];
    for (const r of responses) expect(JSON.stringify(r)).not.toMatch(/Canaryfirst|Canarylast|Fatimah|@example\.com|551234567|"O1"|"C1"|signature|12286/i);
    void customerId;
  });

  it('laboratory: "M. A." initials of the tested person (never the representative), age and gender; Arabic names supported', async () => {
    const child = await collected({ firstName: 'Mohammed', lastName: 'Ahmed' }); // the customer helper's representative is "Fatimah Al-Harbi"
    await act(staff.c, 'staff', child.sample.kitId, 'package', 'collected');
    await act(staff.c, 'staff', child.sample.kitId, 'ready_for_dispatch', 'packaged', { condition: 'intact' });
    await act(staff.c, 'staff', child.sample.kitId, 'dispatch', 'ready_for_dispatch', { courier: 'Aramex', shipmentTrackingNumber: 'K1-3', laboratoryId: LAB_A });
    const view = (await labA.c.post('/lab/samples/scan', { code: child.sample.kitId })).body.sample;
    expect(view.patientInitials).toBe('M. A.');
    expect(view.patientGender).toBe('female');
    expect(view.patientAge).toEqual({ years: expect.any(Number) });
    // Owner correction: Order ID, Customer ID and Kit ID visible to the authorised laboratory; names and contacts never.
    expect(view.trackingId).toBe((child.cust.registration as { trackingId: string }).trackingId);
    const raw = JSON.stringify(view);
    expect(raw).not.toMatch(/Mohammed|Ahmed|Fatimah|Al-Harbi|F\. A\.|@example\.com|551234567|"C1"|"O1"|signature|mandatory/);

    const ar = await collected({ firstName: 'عبدالرحمن', lastName: 'القحطاني' });
    await act(staff.c, 'staff', ar.sample.kitId, 'package', 'collected');
    await act(staff.c, 'staff', ar.sample.kitId, 'ready_for_dispatch', 'packaged', { condition: 'intact' });
    await act(staff.c, 'staff', ar.sample.kitId, 'dispatch', 'ready_for_dispatch', { courier: 'Aramex', shipmentTrackingNumber: 'K1-4', laboratoryId: LAB_A });
    const arView = (await labA.c.post('/lab/samples/scan', { code: ar.sample.kitId })).body.sample;
    expect(arView.patientInitials).toBe('ع. ا.');
    expect(JSON.stringify(arView)).not.toMatch(/عبدالرحمن|القحطاني/);
  });
});
