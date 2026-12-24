import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { toLab } from './helpers/mena.ts';
import { promises as fs } from 'node:fs';
import { createServer, type Server } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';
import { CHUNK_BYTES } from '../src/modules/reports/reports.service.ts';
import { MemoryObjectBackend } from '../src/modules/reports/object-store.ts';
import { verifyReportStore } from '../src/modules/reports/storage.ts';
import { assignBranch, customerWithRegistration, decodeQrPng, getBinary, yearsAgo } from './helpers/registration.ts';
import { makePdf } from './helpers/pdf.ts';
import { linkTestKit } from './helpers/kits.ts';
import { GOOD_PASSWORD, setupTestApp, totpCode, type TestClient, type TestEnv } from './helpers/test-app.ts';

// Production report storage (owner approval 9 Dec 2026): the whole laboratory → review → release → customer path with
// finished files in Object Storage (in-memory stand-in with the bucket's no-overwrite rule). Synthetic data only.
let DEV_LAB = ''; // K1: every dispatch names its destination laboratory
let t: TestEnv;
let branch: Record<string, string>;
type Staff = Awaited<ReturnType<TestEnv['mfaStaff']>>;
let lab: Staff; let reviewer: Staff; let physician: Staff; let admin: Staff; let superAdmin: Staff;
let staffRuh: Awaited<ReturnType<TestEnv['staff']>>;
let clamd: Server;
let dir: string;
const bucket = new MemoryObjectBackend();

beforeAll(async () => {
  t = await setupTestApp();
  DEV_LAB = await t.devLabId();
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'traced-release-'));
  clamd = createServer((sock) => {
    let buf = Buffer.alloc(0);
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      if (buf.toString('latin1').startsWith('zVERSION\0')) { sock.end('ClamAV 1.4.1/27000/test\0'); return; }
      if (buf.length >= 4 && buf.subarray(buf.length - 4).equals(Buffer.alloc(4))) {
        sock.end(buf.toString('latin1').includes('EICAR-STANDARD-ANTIVIRUS-TEST-FILE') ? 'stream: Eicar-Test-Signature FOUND\0' : 'stream: OK\0');
      }
    });
  });
  await new Promise<void>((r) => clamd.listen(0, '127.0.0.1', () => r()));
  t.config.reports = { dir, maxBytes: 25 * 1024 * 1024, quotaBytes: 500 * 1024 * 1024, minFreeBytes: 10 * 1024 * 1024, clamd: { host: '127.0.0.1', port: (clamd.address() as { port: number }).port } };
  t.config.reports.objectStorage = { namespace: 'testns', bucket: 'traced-production-reports', region: 'me-riyadh-1' };
  t.deps.reportObjects = bucket;
  t.config.reportRelease = true;
  t.config.releasePolicy = 'two_person'; // the older flow (upload, second person); the default is tested in report-automatic-release.test.ts
  const { rows } = await t.db.query<{ code: string; id: string }>('SELECT code, id FROM collection_branches');
  branch = Object.fromEntries(rows.map((r) => [r.code, r.id]));
  lab = await t.labOperator();
  reviewer = await t.mfaStaff(['report_reviewer']);
  physician = await t.mfaStaff(['physician_reviewer']);
  admin = await t.mfaStaff(['admin']);
  superAdmin = await t.mfaStaff(['super_admin']);
  staffRuh = await t.staff(['collection_staff']);
  await assignBranch(t, staffRuh.userId, branch['DEV-RUH-01']!);
}, 180_000);
afterAll(async () => {
  clamd?.close();
  await t.close();
  await fs.rm(dir, { recursive: true, force: true });
});

const act0 = (c: TestClient, side: 'staff' | 'lab', code: string, action: string, expectedStatus: string, extra: Record<string, unknown> = {}) =>
  c.post(`/${side}/samples/action`, { code, action, expectedStatus, idempotencyKey: randomUUID(), ...extra });
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const today = () => new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10);

/** A synthetic order taken through collection, dispatch, receipt and analysis. */
async function analysed(over: Record<string, unknown> = {}) {
  const cust = await customerWithRegistration(t, { branchId: branch['DEV-RUH-01'], ...over });
  const qr = decodeQrPng((await getBinary(t, cust.c, `/me/registrations/${cust.registration.id}/qr.png`)).body)!;
  const v = (await staffRuh.c.post('/staff/qr/validate', { code: qr, branchId: branch['DEV-RUH-01'] })).body;
  const kit = await linkTestKit(t, staffRuh.c, v.collectionSessionId); // D10: collected with a permanent kit
  const ready = (await staffRuh.c.post(`/staff/collection-sessions/${v.collectionSessionId}/identity/dev`, { outcome: 'verified' })).body;
  const col = await staffRuh.c.post(`/staff/collection-sessions/${v.collectionSessionId}/collect`, {
    instructionsId: ready.collectionInstructions.id, checklist: ready.collectionInstructions.checklist.map((i: { id: string }) => i.id) });
  const sample = col.body.collection.sample as { id: string; kitId: string };
  const code = kit.qr;
  for (const [a, s, x] of [['package', 'collected', {}], ['ready_for_dispatch', 'packaged', { condition: 'intact' }], ['dispatch', 'ready_for_dispatch', { courier: 'SMSA Express', laboratoryId: DEV_LAB, shipmentTrackingNumber: 'T-1' }]] as const) {
    expect((await act(staffRuh.c, 'staff', code, a, s, x)).status).toBe(200);
  }
  for (const [a, s, x] of [['receive', 'dispatched', { condition: 'intact' }], ['start_analysis', 'received_by_laboratory', {}], ['complete_analysis', 'analysis_in_progress', {}]] as const) {
    expect((await act(lab.c, 'lab', code, a, s, x)).status).toBe(200);
  }
  return { ...cust, sample, code };
}
const adult = (first = 'Noura', last = 'Harbi', years = 35) => ({ relationship: 'self', patient: { firstName: first, lastName: last, dateOfBirth: yearsAgo(years, 40), gender: 'female' } });

async function chunks(c: TestClient, base: string, uploadId: string, pdf: Buffer, count: number) {
  for (let i = 0; i < count; i++) expect((await c.post(`${base}/${uploadId}/chunks`, { index: i, data: pdf.subarray(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES).toString('base64') })).status).toBe(200);
}
async function labUpload(sample: { id: string; kitId: string }, pdf: Buffer, flags: { physicianReviewRequired: boolean | null; toxicHigh: boolean | null }, extra: Record<string, unknown> = {}) {
  const start = await lab.c.post('/lab/reports/uploads', { sampleRecordId: sample.id, confirmKitId: sample.kitId, labTestId: 'LB000149EXP', reportDate: today(), ...flags,
    fileName: 'coded-report.pdf', sizeBytes: pdf.length, sha256: sha(pdf), ...extra });
  expect(start.status, JSON.stringify(start.body)).toBe(201);
  await chunks(lab.c, '/lab/reports/uploads', start.body.uploadId, pdf, start.body.chunkCount);
  const done = await lab.c.post(`/lab/reports/uploads/${start.body.uploadId}/complete`);
  expect(done.status, JSON.stringify(done.body)).toBe(201);
  return done.body.report as { id: string; status: string };
}
const CONFIRM = { patientNameVerified: true, identifiersVerified: true, arabicSummaryHumanReviewed: true, approvedTemplateUsed: true };
async function personalise(c: TestClient, reportId: string, pdf: Buffer, confirmations = CONFIRM) {
  const start = await c.post(`/admin/report-review/${reportId}/personalised`, { fileName: 'final-report.pdf', sizeBytes: pdf.length, sha256: sha(pdf), coverTemplate: 'LBM-TRC-RPT-COV v1.0', confirmations });
  if (start.status !== 201) return start;
  await chunks(c, '/admin/report-review/uploads', start.body.uploadId, pdf, start.body.chunkCount);
  return c.post(`/admin/report-review/uploads/${start.body.uploadId}/complete`);
}
/** A releasing reviewer with an unused authenticator step (each code works once). */
async function releaser() {
  const r = await t.mfaStaff(['report_reviewer']);
  return { ...r, code: totpCode(r.secret, 1) };
}
async function readFile(c: TestClient, url: string): Promise<{ status: number; buf: Buffer; meta?: Record<string, unknown>; headers?: Headers; body?: unknown }> {
  const first = await c.get(`${url}${url.includes('?') ? '&' : '?'}part=0`);
  if (first.status !== 200) return { status: first.status, body: first.body, buf: Buffer.alloc(0) };
  const parts = [Buffer.from(first.body.data, 'base64')];
  for (let i = 1; i < first.body.partCount; i++) parts.push(Buffer.from((await c.get(`${url}${url.includes('?') ? '&' : '?'}part=${i}`)).body.data, 'base64'));
  return { status: 200, buf: Buffer.concat(parts), meta: first.body, headers: first.headers };
}
const outbox = async (kind: string, registrationId: string) => (await t.db.query('SELECT id FROM email_outbox WHERE kind = $1 AND registration_id = $2', [kind, registrationId])).rowCount;

// Migration 0025: a staff 'dispatch' means the full route through LinusBio MENA to the given laboratory.
const act = (c: TestClient, side: string, code: string, action: string, expectedStatus: string, extra: Record<string, unknown> = {}) =>
  side === 'staff' && action === 'dispatch' ? toLab(t, c, code, extra as never) : act0(c, side as never, code, action, expectedStatus, extra);


const PROD = {
  APP_ORIGIN: 'https://traced.example.sa', DATABASE_URL: 'postgres://x', TOKEN_HMAC_KEY: randomBytes(32).toString('base64'), DATA_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  NODE_ENV: 'production', COOKIE_SECURE: 'true', MAIL_TRANSPORT: 'resend', RESEND_API_KEY: 're_test_123', MAIL_FROM: 'TRACED <a@b.sa>', TRUSTED_PROXY_HOPS: '1', INTERNAL_CRON_SECRET: 'x'.repeat(32),
};

describe('production configuration', () => {
  it('reports stay off unless enabled; enabling needs the private bucket and the virus scanner; release is two-person', () => {
    const off = loadConfig(PROD);
    expect(off.reports).toBeUndefined();
    expect(off.reportRelease).toBe(false);
    expect(() => loadConfig({ ...PROD, REPORTS_ENABLED: 'true', CLAMD_HOST: 'traced-clamav' })).toThrow(/REPORT_BUCKET/);
    expect(() => loadConfig({ ...PROD, REPORTS_ENABLED: 'true', REPORT_BUCKET: 'traced-production-reports', REPORT_BUCKET_NAMESPACE: 'axabc' })).toThrow(/CLAMD_HOST/);
    expect(() => loadConfig({ ...PROD, PILOT_REPORTS: 'true' })).toThrow(/PILOT_REPORTS/);
    const on = loadConfig({ ...PROD, REPORTS_ENABLED: 'true', REPORT_BUCKET: 'traced-production-reports', REPORT_BUCKET_NAMESPACE: 'axabc', CLAMD_HOST: 'traced-clamav', REPORT_STORAGE_DIR: '/var/lib/traced/reports' });
    expect(on.reports).toMatchObject({ dir: '/var/lib/traced/reports', clamd: { host: 'traced-clamav' }, objectStorage: { namespace: 'axabc', bucket: 'traced-production-reports', region: 'me-riyadh-1' } });
    expect(on.reportRelease).toBe(true);
    expect(on.releasePolicy).toBe('reviewer_confirmed');
  });
});

describe('Object Storage: laboratory upload → QA → personalisation → release → My Reports', () => {
  it('stores encrypted objects without personal data in their names; nothing on the server disk; customer gets the exact file', async () => {
    const o = await analysed(adult('Layla', 'Qahtani'));
    // The laboratory is not offered "report available" (release goes through LinusBio MENA); upload is the way.
    const scan = await lab.c.post('/lab/samples/scan', { code: o.code });
    expect(scan.status, JSON.stringify(scan.body)).toBe(200);
    expect(scan.body.sample.allowedActions).not.toContain('report_available');
    const labPdf = makePdf();
    const rep = await labUpload(o.sample, labPdf, { physicianReviewRequired: false, toxicHigh: false });
    expect(rep.status).toBe('validated');
    const row = (await t.db.query('SELECT storage_driver, storage_key, stored_bytes, sha256 FROM report_files WHERE id = $1', [rep.id])).rows[0];
    expect(row.storage_driver).toBe('oci_object_storage');
    expect(row.storage_key).toBe(`reports/${rep.id}/v1.trc`);
    const obj = bucket.objects.get(row.storage_key)!;
    expect(obj.length).toBe(row.stored_bytes);
    expect(obj.includes(labPdf.subarray(0, 64))).toBe(false); // encrypted by TRACED before it leaves the server
    expect(row.sha256).toBe(sha(labPdf));
    for (const name of bucket.objects.keys()) expect(name).toMatch(/^reports\/[0-9a-f-]{36}\/v\d+\.trc$/);
    expect(await fs.readdir(path.join(dir, 'files')).catch(() => [])).toEqual([]);
    expect(await outbox('report_ready', o.registration.id)).toBe(0); // the upload never releases anything

    // Reviewer: opens the file from the bucket, verifies the Kit ID, approves.
    expect((await reviewer.c.post(`/admin/report-review/${rep.id}/start`)).body.state).toBe('under_review');
    const lf = await readFile(reviewer.c, `/admin/report-review/${rep.id}/files/laboratory`);
    expect(lf.status === 200 && lf.buf.equals(labPdf)).toBe(true);
    expect((await reviewer.c.post(`/admin/report-review/${rep.id}/approve`, { confirmKitId: o.sample.kitId, associationVerified: true })).body.state).toBe('awaiting_personalisation');
    const finalPdf = makePdf({ pages: [{ text: 'TRACED report for Layla Qahtani' }, { arabic: 'ملخص' }] });
    const p = await personalise(reviewer.c, rep.id, finalPdf);
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    const pf = (await t.db.query('SELECT storage_driver, storage_key FROM report_personalised_files WHERE id = $1', [p.body.personalised.id])).rows[0];
    expect(pf).toEqual({ storage_driver: 'oci_object_storage', storage_key: `reports/${p.body.personalised.id}/v1.trc` });
    expect((await o.c.get(`/me/reports/${p.body.personalised.id}/file`)).status).toBe(404); // not visible before release

    // Two-person release: the QA approver cannot release; a second reviewer with a fresh code can.
    const selfRelease = await reviewer.c.post(`/admin/report-review/${rep.id}/release`, { code: totpCode(reviewer.secret, 1) });
    expect(selfRelease.status).toBe(409);
    expect(selfRelease.body.error.details.problems).toContain('SAME_USER_APPROVED');
    const rel = await releaser();
    expect((await rel.c.post(`/admin/report-review/${rep.id}/release`, { code: rel.code })).body.state).toBe('released');
    expect(await outbox('report_ready', o.registration.id)).toBe(1);
    await t.settleMail();
    const mail = t.mailer.sent.find((m) => m.template === 'report_ready' && m.to === o.email)!;
    expect(mail.attachments ?? []).toEqual([]);
    expect(JSON.stringify(mail)).not.toMatch(/Layla|Qahtani/);

    // Customer: Results Available, exact file; another customer cannot reach it.
    const mine = (await o.c.get('/me/reports')).body.items[0];
    expect(mine).toMatchObject({ stage: 'released', report: { version: 1 } });
    const f = await readFile(o.c, `/me/reports/${mine.report.id}/file?purpose=download`);
    expect(f.status === 200 && f.buf.equals(finalPdf)).toBe(true);
    expect((await (await t.customer()).c.get(`/me/reports/${mine.report.id}/file`)).status).toBe(404);
    const actions = (await t.db.query(`SELECT action FROM audit_logs WHERE target_id = $1 ORDER BY id`, [rep.id])).rows.map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(['report.uploaded', 'report.qa_approved', 'report.personalised_uploaded', 'report.released', 'report.downloaded', 'report.content_opened']));

    // Backup/restore check reads every object back from the bucket and verifies decryption + checksum.
    const vr = await verifyReportStore(t.db, dir, t.config.dataEncryptionKey, bucket);
    expect(vr.failures).toEqual([]);
    expect(vr.ok).toBeGreaterThanOrEqual(2);
  });

  it('storage outage: the upload is refused cleanly (nothing recorded), works again afterwards; downloads fail closed', async () => {
    const o = await analysed(adult('Huda', 'Otaibi'));
    const pdf = makePdf();
    const start = await lab.c.post('/lab/reports/uploads', { sampleRecordId: o.sample.id, confirmKitId: o.sample.kitId, labTestId: 'LB000150EXP', reportDate: today(),
      physicianReviewRequired: false, toxicHigh: false, fileName: 'coded-report.pdf', sizeBytes: pdf.length, sha256: sha(pdf) });
    await chunks(lab.c, '/lab/reports/uploads', start.body.uploadId, pdf, start.body.chunkCount);
    bucket.down = true;
    try {
      const done = await lab.c.post(`/lab/reports/uploads/${start.body.uploadId}/complete`);
      expect(done.status).toBe(503);
      expect(done.body.error.code).toBe('REPORT_STORAGE_UNAVAILABLE');
    } finally { bucket.down = false; }
    expect((await t.db.query('SELECT count(*)::int AS n FROM report_files WHERE sample_id = $1', [o.sample.id])).rows[0].n).toBe(0);
    expect((await t.db.query('SELECT status, failure_code FROM report_upload_sessions WHERE id = $1', [start.body.uploadId])).rows[0]).toEqual({ status: 'failed', failure_code: 'REPORT_STORAGE_UNAVAILABLE' });
    // Upload again once the store is back: version 1, no reason needed (nothing was stored before).
    const rep = await labUpload(o.sample, pdf, { physicianReviewRequired: false, toxicHigh: false });
    expect((await t.db.query('SELECT version FROM report_files WHERE id = $1', [rep.id])).rows[0].version).toBe(1);
    // Reading while the store is down fails closed (no partial or cached content).
    await reviewer.c.post(`/admin/report-review/${rep.id}/start`);
    bucket.down = true;
    try {
      const r = await reviewer.c.get(`/admin/report-review/${rep.id}/files/laboratory?part=0`);
      expect(r.status).toBeGreaterThanOrEqual(500);
      expect(r.body?.data).toBeUndefined();
    } finally { bucket.down = false; }
  });

  it('a stored object is never overwritten; a tampered object is detected by the recovery check', async () => {
    const name = [...bucket.objects.keys()][0]!;
    await expect(bucket.put(name, Buffer.from('replacement'))).rejects.toThrow(/412/);
    const original = bucket.objects.get(name)!;
    const tampered = Buffer.from(original); const last = tampered.length - 1; tampered[last] = tampered[last]! ^ 0xff;
    bucket.objects.set(name, tampered);
    try {
      const vr = await verifyReportStore(t.db, dir, t.config.dataEncryptionKey, bucket);
      expect(vr.failures.length).toBe(1);
    } finally { bucket.objects.set(name, original); }
  });

  it('laboratory, collection staff and MENA inventory cannot open report contents', async () => {
    const id = (await t.db.query<{ id: string }>(`SELECT id FROM report_files WHERE storage_driver = 'oci_object_storage' LIMIT 1`)).rows[0]!.id;
    const mena = await t.mfaStaff(['mena_inventory']);
    for (const c of [lab.c, staffRuh.c, mena.c, admin.c]) {
      expect([403, 404]).toContain((await c.get(`/admin/report-review/${id}/files/laboratory?part=0`)).status);
    }
  });
});
