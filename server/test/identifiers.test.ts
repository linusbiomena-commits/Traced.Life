import { createHash, randomUUID } from 'node:crypto';
import { toLab } from './helpers/mena.ts';
import { readFileSync } from 'node:fs';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LAB_SAMPLE_KEYS } from '../src/modules/custody/custody.service.ts';
import { importPartnerBranches } from '../src/modules/identifiers/branch-import.ts';
import { patientInitials } from '../src/modules/identifiers/identifiers.service.ts';
import { generateKits, kitCode, kitToken, resolveKit } from '../src/modules/identifiers/kits.ts';
import { assignBranch, customerWithRegistration, decodeQrPng, getBinary, register, yearsAgo } from './helpers/registration.ts';
import { makePdf } from './helpers/pdf.ts';
import { linkTestKit } from './helpers/kits.ts';
import { setupTestApp, type TestClient, type TestEnv } from './helpers/test-app.ts';

// Phase 9 Package 2A: five linked identifiers (owner approval I1-I8). Synthetic data only.
let DEV_LAB = ''; // K1: every dispatch names its destination laboratory
let t: TestEnv;
let branch: Record<string, string>;
let staffRuh: Awaited<ReturnType<TestEnv['staff']>>;
let staffJed: Awaited<ReturnType<TestEnv['staff']>>;
let lab: Awaited<ReturnType<TestEnv['mfaStaff']>>;
let admin: Awaited<ReturnType<TestEnv['mfaStaff']>>;
let labId: string;
const meta = { actorUserId: null, actorRole: 'test', ip: null, userAgent: null, requestId: 'test' };

beforeAll(async () => {
  t = await setupTestApp();
  DEV_LAB = await t.devLabId();
  const { rows } = await t.db.query<{ code: string; id: string }>('SELECT code, id FROM collection_branches');
  branch = Object.fromEntries(rows.map((r) => [r.code, r.id]));
  staffRuh = await t.staff(['collection_staff']);
  await assignBranch(t, staffRuh.userId, branch['DEV-RUH-01']!);
  staffJed = await t.staff(['collection_staff']);
  await assignBranch(t, staffJed.userId, branch['DEV-JED-01']!);
  lab = await t.labOperator();
  admin = await t.mfaStaff(['admin']);
  labId = (await t.db.query<{ id: string }>(`SELECT id FROM laboratories WHERE code = 'DEV-LAB-01'`)).rows[0]!.id;
}, 120_000);
afterAll(async () => t.close());

const act0 = (c: TestClient, side: 'staff' | 'lab', code: string, action: string, expectedStatus: string, extra: Record<string, unknown> = {}) =>
  c.post(`/${side}/samples/action`, { code, action, expectedStatus, idempotencyKey: randomUUID(), ...extra });
async function sessionFor(cust: { c: TestClient; registration: { id: string } }) {
  const qr = decodeQrPng((await getBinary(t, cust.c, `/me/registrations/${cust.registration.id}/qr.png`)).body)!;
  const v = await staffRuh.c.post('/staff/qr/validate', { code: qr, branchId: branch['DEV-RUH-01'] });
  expect(v.status).toBe(200);
  return v.body.collectionSessionId as string;
}
async function received() {
  const cust = await customerWithRegistration(t, { branchId: branch['DEV-RUH-01'] });
  const sid = await sessionFor(cust);
  const kit = await linkTestKit(t, staffRuh.c, sid); // D10: a sample is always collected with a permanent kit
  const ready = (await staffRuh.c.post(`/staff/collection-sessions/${sid}/identity/dev`, { outcome: 'verified' })).body;
  const col = await staffRuh.c.post(`/staff/collection-sessions/${sid}/collect`, { instructionsId: ready.collectionInstructions.id, checklist: ready.collectionInstructions.checklist.map((i: { id: string }) => i.id) });
  const sample = col.body.collection.sample as { id: string; kitId: string };
  const code = kit.qr;
  for (const [a, s, x] of [['package', 'collected', {}], ['ready_for_dispatch', 'packaged', { condition: 'intact' }], ['dispatch', 'ready_for_dispatch', { courier: 'Aramex', laboratoryId: DEV_LAB, shipmentTrackingNumber: 'A-1' }]] as const) await act(staffRuh.c, 'staff', code, a, s, x);
  return { cust, sample, code, sid };
}

// Migration 0025: a staff 'dispatch' means the full route through LinusBio MENA to the given laboratory.
const act = (c: TestClient, side: string, code: string, action: string, expectedStatus: string, extra: Record<string, unknown> = {}) =>
  side === 'staff' && action === 'dispatch' ? toLab(t, c, code, extra as never) : act0(c, side as never, code, action, expectedStatus, extra);

describe('Customer ID (I1)', () => {
  it('is issued once at email verification, permanent, sequential, never for staff; several orders keep it', async () => {
    const a = await t.customer();
    const b = await t.customer();
    const pa = (await a.c.get('/me/profile')).body.profile.customerId as string;
    const pb = (await b.c.get('/me/profile')).body.profile.customerId as string;
    expect(pa).toMatch(/^CUS-SA-\d{5}$/);
    expect(Number(pb.slice(7))).toBeGreaterThan(Number(pa.slice(7)));
    expect((await t.db.query('SELECT customer_code FROM users WHERE id = $1', [staffRuh.userId])).rows[0].customer_code).toBeNull();
    expect((await t.db.query('SELECT issue_customer_code($1) AS c', [a.userId])).rows[0].c).toBe(pa); // idempotent
    await expect(t.db.query(`UPDATE users SET customer_code = 'CUS-SA-99999' WHERE id = $1`, [a.userId])).rejects.toThrow(/permanent/);
    const o1 = await register(a.c, { relationship: 'self', patient: { firstName: 'Omar', lastName: 'Test', dateOfBirth: yearsAgo(30), gender: 'male' } });
    const o2 = await register(a.c); // a child: another patient, another order
    expect(o1.status).toBe(201);
    expect(o2.status).toBe(201);
    expect(o1.body.registration.trackingId).toMatch(/^TRC-SA-(0[1-9]|1[0-2])\/\d{2}-\d{5}$/); // Order ID = existing tracking ID (I2)
    expect(o2.body.registration.trackingId).not.toBe(o1.body.registration.trackingId);
    expect((await a.c.get('/me/profile')).body.profile.customerId).toBe(pa);
    expect((await t.db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'customer.id_issued' AND target_id = $1`, [a.userId])).rows[0].n).toBe(1);
  });

  it('the backfill is deterministic (creation order) and repeatable without duplicates', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const id = (await t.db.query<{ id: string }>(`INSERT INTO users (email, email_verified_at, created_at) VALUES ($1, now(), now() - make_interval(days => $2)) RETURNING id`,
        [`legacy${i}_${randomUUID().slice(0, 6)}@example.com`, 10 - i])).rows[0]!.id;
      await t.db.query(`INSERT INTO user_roles (user_id, role_key) VALUES ($1, 'customer')`, [id]);
      ids.push(id);
    }
    const backfill = `DO $$ DECLARE r record; BEGIN FOR r IN SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id AND ur.role_key = 'customer'
      WHERE u.email_verified_at IS NOT NULL AND u.customer_code IS NULL ORDER BY u.created_at, u.id LOOP PERFORM issue_customer_code(r.id); END LOOP; END $$`;
    await t.db.query(backfill);
    const codes = (await t.db.query<{ id: string; customer_code: string }>('SELECT id, customer_code FROM users WHERE id = ANY($1)', [ids])).rows;
    const byId = Object.fromEntries(codes.map((r) => [r.id, Number(r.customer_code.slice(7))]));
    expect(byId[ids[0]!]! < byId[ids[1]!]! && byId[ids[1]!]! < byId[ids[2]!]!).toBe(true); // oldest first
    await t.db.query(backfill);
    expect((await t.db.query<{ id: string; customer_code: string }>('SELECT id, customer_code FROM users WHERE id = ANY($1)', [ids])).rows.map((r) => r.customer_code).sort()).toEqual(codes.map((r) => r.customer_code).sort());
  });
});

describe('Kit IDs (I3/I4)', () => {
  it('batches are consecutive, unique under concurrency, permanent, and grow past five digits', async () => {
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => generateKits(t.deps, admin.userId, 5 + i, `concurrent ${i}`, meta)));
    const all = (await t.db.query<{ kit_code: string; kit_seq: string; batch_id: string }>('SELECT kit_code, kit_seq, batch_id FROM kits ORDER BY kit_seq')).rows;
    expect(new Set(all.map((k) => k.kit_code)).size).toBe(all.length);
    for (const r of results) {
      const mine = all.filter((k) => k.batch_id === r.batchId).map((k) => Number(k.kit_seq));
      expect(mine.length).toBe(r.quantity);
      expect(mine[mine.length - 1]! - mine[0]!).toBe(r.quantity - 1); // one consecutive range per batch
      expect(r.firstKitId).toMatch(/^TRC-SA-\d{5}$/);
    }
    expect(kitCode(1)).toBe('TRC-SA-00001');
    await t.db.query('UPDATE kit_sequence SET last_value = 99998');
    const big = await generateKits(t.deps, admin.userId, 3, null, meta);
    expect([big.firstKitId, big.lastKitId]).toEqual(['TRC-SA-99999', 'TRC-SA-100001']);
    const kit = (await t.db.query<{ id: string; kit_code: string }>(`SELECT id, kit_code FROM kits WHERE kit_code = 'TRC-SA-100000'`)).rows[0]!;
    const token = (await kitToken(t.db, t.deps, kit.id))!;
    expect(token).toMatch(/^k1_[A-Za-z0-9_-]{43}$/);
    expect(token).not.toContain('100000'); // opaque: no identifier in the QR
    expect((await resolveKit(t.db, t.deps, `https://www.tracedmena.life/traced/k/#${token}`))?.kit_code).toBe('TRC-SA-100000');
    expect((await resolveKit(t.db, t.deps, 'trc-sa-100000'))?.id).toBe(kit.id);
    expect(await resolveKit(t.db, t.deps, 'TRC-SA-11/26-00001')).toBeNull(); // an Order ID is not a Kit ID
    await expect(t.db.query(`UPDATE kits SET kit_code = 'TRC-SA-00000' WHERE id = $1`, [kit.id])).rejects.toThrow(/permanent/);
    await expect(t.db.query('DELETE FROM kits WHERE id = $1', [kit.id])).rejects.toThrow(/never deleted/);
    await t.db.query(`UPDATE kits SET status = 'revoked' WHERE id = $1`, [kit.id]);
    await expect(t.db.query(`UPDATE kits SET status = 'received' WHERE id = $1`, [kit.id])).rejects.toThrow(/cannot be reused/);
    expect((await t.db.query(`SELECT count(*)::int AS n FROM kit_events WHERE event_type = 'generated'`)).rows[0].n).toBe(all.length + 3);
    await expect(generateKits(t.deps, admin.userId, 1001, null, meta)).rejects.toThrow(/between 1 and 1,000/);
  });
});

describe('external Partner ID', () => {
  it('partner staff enter it for their session; unique per partner; corrections need a reason and keep history', async () => {
    const cust = await customerWithRegistration(t, { branchId: branch['DEV-RUH-01'] });
    const sid = await sessionFor(cust);
    expect((await staffJed.c.post(`/staff/collection-sessions/${sid}/partner-ref`, { externalRef: 'WRD-45821' })).status).toBe(404); // not their session
    const r1 = await staffRuh.c.post(`/staff/collection-sessions/${sid}/partner-ref`, { externalRef: 'WRD-45821' });
    expect(r1.body).toEqual({ partnerRef: 'WRD-45821', unchanged: false });
    expect((await staffRuh.c.post(`/staff/collection-sessions/${sid}/partner-ref`, { externalRef: 'wrd-45821' })).body.unchanged).toBe(true); // repeat scan: no change
    expect((await staffRuh.c.post(`/staff/collection-sessions/${sid}/partner-ref`, { externalRef: 'WRD-45822' })).body.error.code).toBe('PARTNER_REF_EXISTS');
    expect((await staffRuh.c.post(`/staff/collection-sessions/${sid}/partner-ref`, { externalRef: 'bad ref!' })).status).toBe(422);
    const other = await customerWithRegistration(t, { branchId: branch['DEV-RUH-01'] });
    const sid2 = await sessionFor(other);
    expect((await staffRuh.c.post(`/staff/collection-sessions/${sid2}/partner-ref`, { externalRef: 'WRD-45821' })).body.error.code).toBe('PARTNER_REF_IN_USE');
    expect((await staffRuh.c.post(`/staff/collection-sessions/${sid}/partner-ref`, { externalRef: 'WRD-45822', correctionReason: 'Typo in the Wareed number' })).body.partnerRef).toBe('WRD-45822');
    const ids = (await admin.c.get(`/admin/registrations/${cust.registration.id}/identifiers`)).body.identifiers;
    expect(ids.partnerRefs.map((p: { partnerRef: string; supersededAt: string | null }) => [p.partnerRef, p.supersededAt === null])).toEqual([['WRD-45821', false], ['WRD-45822', true]]);
    await expect(t.db.query(`UPDATE order_partner_refs SET external_ref = 'X-1' WHERE registration_id = $1`, [cust.registration.id])).rejects.toThrow();
    await expect(t.db.query(`DELETE FROM order_partner_refs WHERE registration_id = $1`, [cust.registration.id])).rejects.toThrow(/never deleted/);
    await t.db.query('UPDATE staff_branch_assignments SET revoked_at = now() WHERE user_id = $1', [staffRuh.userId]);
    expect((await staffRuh.c.post(`/staff/collection-sessions/${sid2}/partner-ref`, { externalRef: 'WRD-50000' })).body.error.code).toBe('BRANCH_NOT_AUTHORIZED');
    await assignBranch(t, staffRuh.userId, branch['DEV-RUH-01']!);
    for (const c of [lab.c, (await t.customer()).c]) expect((await c.post(`/staff/collection-sessions/${sid}/partner-ref`, { externalRef: 'WRD-1' })).status).toBe(403);
  });
});

describe('external LIS ID and the Package 1 upload', () => {
  it('needs a laboratory assignment and a received sample; unique per laboratory; the report must carry the same ID', async () => {
    const { sample, code } = await received();
    const fresh = await t.mfaStaff(['lab_operator']); // K1: not assigned to any laboratory yet
    expect((await fresh.c.post(`/lab/samples/${sample.id}/lis-id`, { lisId: 'LB000149EXP' })).body.error.code).toBe('LAB_NOT_ASSIGNED');
    expect((await fresh.c.post(`/admin/laboratories/${labId}/operators`, { userId: fresh.userId })).status).toBe(403);
    expect((await admin.c.post(`/admin/laboratories/${labId}/operators`, { userId: staffRuh.userId })).body.error.code).toBe('NOT_A_LAB_OPERATOR');
    expect((await admin.c.post(`/admin/laboratories/${labId}/operators`, { userId: fresh.userId })).status).toBe(200);
    expect((await lab.c.post(`/lab/samples/${sample.id}/lis-id`, { lisId: 'LB000149EXP' })).body.error.code).toBe('LIS_NOT_ALLOWED'); // not received yet
    await act(lab.c, 'lab', code, 'receive', 'dispatched', { condition: 'intact' });
    expect((await lab.c.post(`/lab/samples/${sample.id}/lis-id`, { lisId: 'lb000149exp' })).body).toEqual({ lisId: 'LB000149EXP', unchanged: false });
    const scan = await lab.c.post('/lab/samples/scan', { code });
    expect(Object.keys(scan.body.sample).sort()).toEqual(LAB_SAMPLE_KEYS);
    expect(scan.body.sample.lisId).toBe('LB000149EXP');
    const second = await received();
    await act(lab.c, 'lab', second.code, 'receive', 'dispatched', { condition: 'intact' });
    expect((await lab.c.post(`/lab/samples/${second.sample.id}/lis-id`, { lisId: 'LB000149EXP' })).body.error.code).toBe('LIS_ID_IN_USE');
    // Package 1 upload: the lab test ID must equal the recorded LIS ID.
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'traced-ids-'));
    t.config.reports = { dir, maxBytes: 25 * 1024 * 1024, quotaBytes: 100 * 1024 * 1024, minFreeBytes: 1024 * 1024 };
    await act(lab.c, 'lab', code, 'start_analysis', 'received_by_laboratory');
    await act(lab.c, 'lab', code, 'complete_analysis', 'analysis_in_progress');
    const pdf = makePdf();
    const body = { sampleRecordId: sample.id, confirmKitId: sample.kitId, labTestId: 'LB000999XXX', reportDate: new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10),
      physicianReviewRequired: false, toxicHigh: false, fileName: 'r.pdf', sizeBytes: pdf.length, sha256: createHash('sha256').update(pdf).digest('hex') };
    expect((await lab.c.post('/lab/reports/uploads', body)).body.error.code).toBe('LIS_ID_MISMATCH');
    expect((await lab.c.post('/lab/reports/uploads', { ...body, labTestId: 'LB000149EXP' })).status).toBe(201);
    t.config.reports = undefined;
    await fs.rm(dir, { recursive: true, force: true });
    // Corrections supersede, with a reason.
    expect((await lab.c.post(`/lab/samples/${sample.id}/lis-id`, { lisId: 'LB000150EXP' })).body.error.code).toBe('LIS_ID_EXISTS');
    expect((await lab.c.post(`/lab/samples/${sample.id}/lis-id`, { lisId: 'LB000150EXP', correctionReason: 'Wrong accession scanned' })).body.lisId).toBe('LB000150EXP');
  });
});

describe('initials, partners and the branch directory', () => {
  it('initials (owner decision D4): literal first letter of each recorded field, "M. A." format, Arabic and English', () => {
    expect(patientInitials('Mohammed', 'Ahmed')).toBe('M. A.');
    expect(patientInitials('Sarah', 'Abdullah')).toBe('S. A.');
    expect(patientInitials('Abdulrahman', 'Al-Qahtani')).toBe('A. A.');
    expect(patientInitials('Fatima', 'Mohammed')).toBe('F. M.');
    expect(patientInitials('ahmed', 'khalid')).toBe('A. K.');
    expect(patientInitials('Mohammed', 'Al Qahtani')).toBe('M. A.'); // compound surname: first letter of the field
    expect(patientInitials('محمد', 'أحمد')).toBe('م. أ.');
    expect(patientInitials('سارة', 'عبدالله')).toBe('س. ع.');
    expect(patientInitials('عبدالرحمن', 'القحطاني')).toBe('ع. ا.');
    expect(patientInitials('مُحَمَّد', 'القحطاني')).toBe('م. ا.'); // diacritics removed
    expect(patientInitials('  إبراهيم ', 'سعيد')).toBe('إ. س.');
    expect(patientInitials('Émile', 'Øster')).toBe('É. Ø.'); // other Unicode letters
    // Missing or letterless names: a placeholder, never any other data.
    expect(patientInitials('', 'Ahmed')).toBe('–. A.');
    expect(patientInitials('Sarah', null)).toBe('S. –.');
    expect(patientInitials('123', '-')).toBe('–. –.');
  });

  it('existing branches belong to Wareed; the 83-entry directory imports inactive with every TRACED flag off, once', async () => {
    const parts = (await admin.c.get('/admin/partners')).body.items;
    // Only the 3 synthetic [DEV] pilot branches are authorised; the imported directory branches never are.
    expect(parts.find((p: { code: string }) => p.code === 'WAREED')).toMatchObject({ authorisedBranches: 3 });
    expect((await t.db.query(`SELECT count(*)::int AS n FROM collection_branches WHERE partner_id IS NULL`)).rows[0].n).toBe(0);
    const csv = readFileSync(path.resolve('docs/phase-9/wareed-branch-directory.csv'), 'utf8');
    const dry = await importPartnerBranches(t.db, 'WAREED', csv, { dryRun: true });
    expect(dry).toMatchObject({ read: 83, added: 83, problems: [] });
    expect(await importPartnerBranches(t.db, 'WAREED', csv)).toMatchObject({ read: 83, added: 83, skipped: 0 });
    expect(await importPartnerBranches(t.db, 'WAREED', csv)).toMatchObject({ added: 0, skipped: 83 });
    const imported = (await t.db.query(`SELECT count(*)::int AS n, bool_or(active) AS any_active, bool_or(traced_collection OR traced_dropoff OR traced_home) AS any_flag
                                          FROM collection_branches WHERE source_ref IS NOT NULL`)).rows[0];
    expect(imported).toEqual({ n: 83, any_active: false, any_flag: false });
    const form = (await (await t.customer()).c.get('/me/registration-form?locale=en')).body;
    expect(form.branches.some((b: { code?: string; nameAr?: string }) => /^WAR-/.test(b.code ?? ''))).toBe(false); // never selectable until switched on
  });

  it('only authorised administrators read linked identifiers and manage laboratories', async () => {
    const cust = await customerWithRegistration(t, { branchId: branch['DEV-RUH-01'] });
    for (const c of [staffRuh.c, lab.c, cust.c]) expect((await c.get(`/admin/registrations/${cust.registration.id}/identifiers`)).status).toBe(403);
    const ok = await admin.c.get(`/admin/registrations/${cust.registration.id}/identifiers`);
    expect(ok.body.identifiers).toMatchObject({ orderId: cust.registration.trackingId, patientInitials: 'L. A.', kits: [], partnerRefs: [] });
    expect(ok.body.identifiers.customerId).toMatch(/^CUS-SA-/);
    expect((await t.db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'order.identifiers_viewed' AND target_id = $1`, [cust.registration.id])).rows[0].n).toBe(1);
    expect((await lab.c.get('/admin/laboratories')).status).toBe(403);
    expect((await admin.c.get('/admin/laboratories')).body.items.some((l: { code: string }) => l.code === 'DEV-LAB-01')).toBe(true);
  });
});
