import { randomUUID } from 'node:crypto';
import { toLab } from './helpers/mena.ts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { receivedKits } from './helpers/kits.ts';
import { assignBranch, decodeQrPng, getBinary, register, yearsAgo } from './helpers/registration.ts';
import { setupTestApp, type TestEnv } from './helpers/test-app.ts';

// K3 (owner approval 1 Dec 2026): central Kit Details. Scanning or typing a permanent Kit ID gives an authorised
// administrator everything linked to it, by permission, in one response. Synthetic data only.
let t: TestEnv;
let branch: Record<string, string>;
let admin: Awaited<ReturnType<TestEnv['mfaStaff']>>;
let staffRuh: Awaited<ReturnType<TestEnv['staff']>>;
let lab: Awaited<ReturnType<TestEnv['labOperator']>>;
let LAB = '';

beforeAll(async () => {
  t = await setupTestApp();
  t.config.consentPack = true;
  branch = Object.fromEntries((await t.db.query<{ code: string; id: string }>('SELECT code, id FROM collection_branches')).rows.map((r) => [r.code, r.id]));
  admin = await t.mfaStaff(['admin']);
  staffRuh = await t.staff(['collection_staff']);
  await assignBranch(t, staffRuh.userId, branch['DEV-RUH-01']!);
  lab = await t.labOperator();
  LAB = await t.devLabId();
}, 120_000);
afterAll(async () => t.close());

describe('K3: central Kit Details', () => {
  it('one scan returns identifiers, customer, order, collection, laboratory, timeline and audit; no consent choices or answers', async () => {
    const cust = await t.customer();
    const res = await register(cust.c, { relationship: 'self', patient: { firstName: 'Maha', lastName: 'Alzahrani', dateOfBirth: yearsAgo(33), gender: 'female' }, contact: { fullName: 'Maha Alzahrani', phone: '0551234567' } });
    const reg = res.body.registration as { id: string; trackingId: string; customerId: string };
    const [kit] = await receivedKits(t, admin.c, staffRuh.c, branch['DEV-RUH-01']!, 1);
    const qr = decodeQrPng((await getBinary(t, cust.c, `/me/registrations/${reg.id}/qr.png`)).body)!;
    const v = (await staffRuh.c.post('/staff/qr/validate', { code: qr, branchId: branch['DEV-RUH-01'] })).body;
    await staffRuh.c.post(`/staff/collection-sessions/${v.collectionSessionId}/kit`, { code: kit!.qr });
    await staffRuh.c.post(`/staff/collection-sessions/${v.collectionSessionId}/partner-ref`, { externalRef: 'WRD-K3-0001' });
    const ready = (await staffRuh.c.post(`/staff/collection-sessions/${v.collectionSessionId}/identity/dev`, { outcome: 'verified' })).body;
    const col = await staffRuh.c.post(`/staff/collection-sessions/${v.collectionSessionId}/collect`, { instructionsId: ready.collectionInstructions.id, checklist: ready.collectionInstructions.checklist.map((i: { id: string }) => i.id), collectionArea: 'back_of_head' });
    expect(col.status, JSON.stringify(col.body)).toBe(200);
    const act = (c: typeof staffRuh.c, side: string, action: string, expectedStatus: string, extra: Record<string, unknown> = {}) =>
      c.post(`/${side}/samples/action`, { code: kit!.qr, action, expectedStatus, idempotencyKey: randomUUID(), ...extra });
    await act(staffRuh.c, 'staff', 'package', 'collected');
    await act(staffRuh.c, 'staff', 'ready_for_dispatch', 'packaged', { condition: 'intact' });
    await toLab(t, staffRuh.c, kit!.qr, { courier: 'SMSA Express', shipmentTrackingNumber: 'K3-1', laboratoryId: LAB });
    await act(lab.c, 'lab', 'receive', 'dispatched', { condition: 'intact' });
    const sampleRowId = (await lab.c.post('/lab/samples/scan', { code: kit!.qr })).body.sample.id;
    await lab.c.post(`/lab/samples/${sampleRowId}/lis-id`, { lisId: 'LBK3000001' });

    // Scan by permanent QR and by typed Kit ID: same central record.
    const scanned = (await admin.c.post('/admin/kits/scan', { code: kit!.qr })).body;
    const typed = (await admin.c.post('/admin/kits/scan', { code: kit!.kitId.toLowerCase() })).body;
    expect(typed.details.orders[0].identifiers).toEqual(scanned.details.orders[0].identifiers);
    const d = scanned.details;
    expect(d.orders).toHaveLength(1);
    // D10 (final): exactly the five business identifiers.
    expect(d.orders[0].identifiers).toEqual({ kitId: kit!.kitId, customerId: reg.customerId, orderId: reg.trackingId, partnerId: 'WRD-K3-0001', lisId: 'LBK3000001' });
    expect(d.orders[0]).toMatchObject({ product: 'traced', collectionMethod: 'wareed_branch', branch: { code: 'DEV-RUH-01' },
      patient: { relationship: 'self', initials: 'M. A.', gender: 'female', firstName: 'Maha', lastName: 'Alzahrani' },
      indicators: { mandatoryConsent: { status: 'completed', given: 4, total: 4 }, requiredQuestionnaire: 'completed' },
      identityVerification: { patient: { status: 'verified' } } });
    expect(d.samples[0]).not.toHaveProperty('sampleId');
    expect(d.samples[0]).toMatchObject({ id: col.body.collection.sample.id, collectionMode: 'staff_collected', collectionArea: 'back_of_head', laboratory: { code: 'DEV-LAB-01' }, lisId: 'LBK3000001', receipt: { condition: 'intact' } });
    // Timeline: kit events, custody events and order changes, in time order.
    const kinds = new Set(d.timeline.map((e: { kind: string }) => e.kind));
    for (const k of ['kit', 'custody', 'order']) expect(kinds.has(k)).toBe(true);
    const times = d.timeline.map((e: { at: string }) => e.at);
    expect([...times].sort()).toEqual(times);
    expect(d.timeline.map((e: { event: string }) => e.event)).toEqual(expect.arrayContaining(['generated', 'received', 'linked', 'consumed', 'collected', 'dispatched', 'received_by_laboratory']));
    // Audit section (admin holds audit.read), and the view itself is audited with what it disclosed.
    expect(d.permissions).toEqual({ fullIdentity: true, audit: true });
    expect(d.audit.some((a: { action: string }) => a.action === 'kit.linked')).toBe(true);
    const viewed = (await t.db.query(`SELECT fields_accessed FROM audit_logs WHERE action = 'kit.viewed' AND target_id = $1 ORDER BY chain_seq DESC LIMIT 1`, [kit!.id])).rows[0];
    expect(viewed.fields_accessed).toEqual(expect.arrayContaining(['patient.name', 'audit.entries']));
    // Never: consent choices, signatures or questionnaire answers.
    expect(JSON.stringify(d)).not.toMatch(/"O1"|"O2"|"C1"|signature|12286|Al Olaya|hairTreatments|lifestyle"/i);
  });

  it('only kit managers can open Kit Details; unknown kits look the same as unauthorised ones', async () => {
    const [kit] = await receivedKits(t, admin.c, staffRuh.c, branch['DEV-RUH-01']!, 1);
    for (const c of [staffRuh.c, lab.c, (await t.customer()).c]) {
      expect((await c.post('/admin/kits/scan', { code: kit!.qr })).status).toBe(403);
      expect((await c.get(`/admin/kits/${kit!.id}`)).status).toBe(403);
    }
    expect((await t.client().post('/admin/kits/scan', { code: kit!.qr })).status).toBe(401);
    expect((await admin.c.post('/admin/kits/scan', { code: 'TRC-SA-99999' })).body.error.code).toBe('KIT_NOT_RECOGNISED');
    const rec = (await admin.c.get(`/admin/kits/${kit!.id}`)).body;
    expect(rec.details).toMatchObject({ orders: [], samples: [] });
    expect(rec.details.timeline.map((e: { event: string }) => e.event)).toEqual(['generated', 'allocated', 'dispatched', 'received']);
  });
});
