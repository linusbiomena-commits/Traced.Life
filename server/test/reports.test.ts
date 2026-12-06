import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { toLab } from './helpers/mena.ts';
import { promises as fs } from 'node:fs';
import { createServer, type Server } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';
import { LAB_SAMPLE_KEYS } from '../src/modules/custody/custody.service.ts';
import { CHUNK_BYTES, LAB_REPORT_KEYS } from '../src/modules/reports/reports.service.ts';
import { assignBranch, customerWithRegistration, decodeQrPng, getBinary, yearsAgo } from './helpers/registration.ts';
import { makePdf } from './helpers/pdf.ts';
import { linkTestKit } from './helpers/kits.ts';
import { setupTestApp, totpCode, type TestClient, type TestEnv } from './helpers/test-app.ts';

// Phase 9 Package 1: laboratory PDF upload into encrypted pilot storage. Synthetic data only.
let DEV_LAB = ''; // K1: every dispatch names its destination laboratory
let t: TestEnv;
let branch: Record<string, string>;
let lab: Awaited<ReturnType<TestEnv['mfaStaff']>>;
let lab2: Awaited<ReturnType<TestEnv['mfaStaff']>>;
let admin: Awaited<ReturnType<TestEnv['mfaStaff']>>;
let superAdmin: Awaited<ReturnType<TestEnv['mfaStaff']>>;
let staffRuh: Awaited<ReturnType<TestEnv['staff']>>;
let clamd: Server;
let clamdUp = true;
const scans: number[] = [];
let dir: string;

beforeAll(async () => {
  t = await setupTestApp();
  DEV_LAB = await t.devLabId();
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'traced-reports-'));
  // Minimal clamd stand-in speaking the real INSTREAM protocol; "infected" when the EICAR marker is present.
  clamd = createServer((sock) => {
    let buf = Buffer.alloc(0);
    sock.on('data', (d) => {
      if (!clamdUp) { sock.destroy(); return; }
      buf = Buffer.concat([buf, d]);
      if (buf.toString('latin1').startsWith('zVERSION\0')) { sock.end('ClamAV 1.4.1/27000/test\0'); return; }
      if (buf.length >= 4 && buf.subarray(buf.length - 4).equals(Buffer.alloc(4))) {
        const body = buf.toString('latin1');
        scans.push(buf.length);
        sock.end(body.includes('EICAR-STANDARD-ANTIVIRUS-TEST-FILE') ? 'stream: Eicar-Test-Signature FOUND\0' : 'stream: OK\0');
      }
    });
  });
  await new Promise<void>((r) => clamd.listen(0, '127.0.0.1', () => r()));
  const port = (clamd.address() as { port: number }).port;
  t.config.reports = { dir, maxBytes: 25 * 1024 * 1024, quotaBytes: 500 * 1024 * 1024, minFreeBytes: 10 * 1024 * 1024, clamd: { host: '127.0.0.1', port } };
  const { rows } = await t.db.query<{ code: string; id: string }>('SELECT code, id FROM collection_branches');
  branch = Object.fromEntries(rows.map((r) => [r.code, r.id]));
  lab = await t.labOperator();
  lab2 = await t.labOperator();
  admin = await t.mfaStaff(['admin']);
  superAdmin = await t.mfaStaff(['super_admin']);
  staffRuh = await t.staff(['collection_staff']);
  await assignBranch(t, staffRuh.userId, branch['DEV-RUH-01']!);
}, 120_000);
afterAll(async () => {
  clamd?.close();
  await t.close();
  await fs.rm(dir, { recursive: true, force: true });
});

const act0 = (c: TestClient, side: 'staff' | 'lab', code: string, action: string, expectedStatus: string, extra: Record<string, unknown> = {}) =>
  c.post(`/${side}/samples/action`, { code, action, expectedStatus, idempotencyKey: randomUUID(), ...extra });

/** A synthetic registration taken through collection, dispatch, receipt and analysis. */
async function analysed(patient: Record<string, unknown> = {}, contact: Record<string, unknown> = {}) {
  const cust = await customerWithRegistration(t, { branchId: branch['DEV-RUH-01'], patient: { firstName: 'Layla', lastName: 'Harbi', dateOfBirth: yearsAgo(7, 40), gender: 'female', ...patient }, ...(Object.keys(contact).length ? { contact: { fullName: 'Fatimah Harbi', phone: '0551234567', ...contact } } : {}) });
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

const today = () => new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10);
/** Full chunked upload as the browser does it. Returns the complete response. */
async function upload(c: TestClient, sample: { id: string; kitId: string }, pdf: Buffer, extra: Record<string, unknown> = {}) {
  const start = await c.post('/lab/reports/uploads', {
    sampleRecordId: sample.id, confirmKitId: sample.kitId, labTestId: 'LB000149EXP', reportDate: today(), physicianReviewRequired: false, toxicHigh: false,
    fileName: 'coded-report.pdf', sizeBytes: pdf.length, sha256: createHash('sha256').update(pdf).digest('hex'), ...extra,
  });
  if (start.status !== 201) return start;
  for (let i = 0; i < start.body.chunkCount; i++) {
    const part = pdf.subarray(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES);
    const r = await c.post(`/lab/reports/uploads/${start.body.uploadId}/chunks`, { index: i, data: part.toString('base64') });
    expect(r.status).toBe(200);
  }
  return c.post(`/lab/reports/uploads/${start.body.uploadId}/complete`);
}

// Migration 0025: a staff 'dispatch' means the full route through LinusBio MENA to the given laboratory.
const act = (c: TestClient, side: string, code: string, action: string, expectedStatus: string, extra: Record<string, unknown> = {}) =>
  side === 'staff' && action === 'dispatch' ? toLab(t, c, code, extra as never) : act0(c, side as never, code, action, expectedStatus, extra);

describe('laboratory PDF upload (pilot storage)', () => {
  it('a clean coded PDF is validated, stored encrypted with owner-only permissions, and audited', async () => {
    const { sample, code } = await analysed();
    const res = await upload(lab.c, sample, makePdf());
    expect(res.status).toBe(201);
    expect(Object.keys(res.body.report).sort()).toEqual(LAB_REPORT_KEYS);
    expect(res.body.report).toMatchObject({ version: 1, status: 'validated', scanStatus: 'clean', privacyStatus: 'passed', reasonCodes: [] });
    const row = (await t.db.query('SELECT * FROM report_files WHERE id = $1', [res.body.report.id])).rows[0];
    const raw = await fs.readFile(path.join(dir, row.storage_key));
    expect(raw.subarray(0, 5).toString()).toBe('TRCR1');
    expect(raw.toString('latin1')).not.toContain('%PDF'); // encrypted at rest
    if (process.platform !== 'win32') expect((await fs.stat(path.join(dir, row.storage_key))).mode & 0o777).toBe(0o600);
    expect(await fs.readdir(path.join(dir, 'tmp'))).toEqual([]); // temporary parts removed
    const actions = (await t.db.query(`SELECT action FROM audit_logs WHERE target_id = $1 ORDER BY id`, [res.body.report.id])).rows.map((r) => r.action);
    expect(actions).toEqual(['report.uploaded', 'report.validated']);
    // The lab sample view shows the upload status, and still only Patient age + Gender of the patient.
    const scan = await lab.c.post('/lab/samples/scan', { code });
    expect(Object.keys(scan.body.sample).sort()).toEqual(LAB_SAMPLE_KEYS);
    expect(scan.body.sample.report).toMatchObject({ version: 1, status: 'validated' });
  });

  it('multi-chunk files (> 2 MiB) are reassembled and checksummed', async () => {
    const { sample } = await analysed();
    const padding = 'Reference range table row. '.repeat(260_000); // ~7 MB of text → 3 chunks
    const res = await upload(lab.c, sample, makePdf({ pages: [{ text: `Coded report ${padding.slice(0, 2000)}` }], info: { Subject: padding } }));
    expect(res.status).toBe(201);
    expect(res.body.report.sizeBytes).toBeGreaterThan(2 * CHUNK_BYTES);
  });

  it('identity in the file quarantines it; inconclusive files wait for review; codes only, never values', async () => {
    const { sample } = await analysed({ firstName: 'Rimas', lastName: 'Qasimi' });
    const named = await upload(lab.c, sample, makePdf({ pages: [{ text: 'Patient Rimas Qasimi, coded report' }] }));
    expect(named.body.report).toMatchObject({ status: 'quarantined', privacyStatus: 'identity_found', reasonCodes: ['patient_name'] });
    expect(JSON.stringify(named.body)).not.toMatch(/Rimas|Qasimi/);
    const { sample: s2 } = await analysed();
    const scanned = await upload(lab.c, s2, makePdf({ pages: [{ image: true }] }));
    expect(scanned.body.report).toMatchObject({ status: 'pending_review', privacyStatus: 'review' });
    expect(scanned.body.report.reasonCodes).toEqual(expect.arrayContaining(['images_present', 'scanned_pages']));
    const audits = JSON.stringify((await t.db.query(`SELECT metadata FROM audit_logs WHERE action LIKE 'report.%'`)).rows);
    expect(audits).not.toMatch(/Rimas|Qasimi/);
  });

  it('unsafe or broken files are refused and never stored; the reasons are recorded as codes', async () => {
    const { sample } = await analysed();
    const before = (await fs.readdir(path.join(dir, 'files'))).length;
    const js = makePdf({ catalogExtra: '/OpenAction 20 0 R', extraObjects: [[20, '<</S/JavaScript/JS(app.alert(1))>>']] });
    const r1 = await upload(lab.c, sample, js);
    expect(r1.status).toBe(422);
    expect(r1.body.error).toMatchObject({ code: 'PDF_REJECTED', details: { reasons: ['javascript'] } });
    const r2 = await upload(lab.c, sample, Buffer.concat([makePdf(), Buffer.from('\n% X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*\n')]));
    expect(r2.body.error.code).toBe('REPORT_INFECTED');
    const r3 = await upload(lab.c, sample, makePdf({ trailerExtra: '/Encrypt 23 0 R', extraObjects: [[23, '<</Filter/Standard/V 1/R 2/P -4>>']] }));
    expect(r3.body.error.details.reasons).toContain('encrypted');
    expect((await fs.readdir(path.join(dir, 'files'))).length).toBe(before);
    expect((await t.db.query('SELECT count(*)::int AS n FROM report_files WHERE sample_id = $1', [sample.id])).rows[0].n).toBe(0);
    expect((await t.db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'report.rejected' AND target_id = $1`, [sample.id])).rows[0].n).toBe(3);
  });

  it('when the scanner is unavailable the report stays quarantined; a rescan by an admin releases it to validation', async () => {
    const { sample } = await analysed();
    clamdUp = false;
    const res = await upload(lab.c, sample, makePdf());
    clamdUp = true;
    expect(res.body.report).toMatchObject({ status: 'quarantined', scanStatus: 'pending', privacyStatus: 'passed' });
    expect((await lab.c.post(`/admin/lab-reports/${res.body.report.id}/rescan`)).status).toBe(403);
    const re = await admin.c.post(`/admin/lab-reports/${res.body.report.id}/rescan`);
    expect(re.status).toBe(200);
    expect(re.body.report).toMatchObject({ status: 'validated', scanStatus: 'clean' });
    expect((await admin.c.post(`/admin/lab-reports/${res.body.report.id}/rescan`)).body.error.code).toBe('RESCAN_NOT_NEEDED');
  });

  it('sample association: Kit ID must match, status must be analysis completed, a new version needs a reason and supersedes the old one', async () => {
    const { sample, code } = await analysed();
    expect((await upload(lab.c, sample, makePdf(), { confirmKitId: 'TRC-SA-01/26-99999-S01' })).body.error.code).toBe('KIT_ID_MISMATCH');
    expect((await upload(lab.c, sample, makePdf(), { confirmKitId: 'TRC-SA-99999' })).body.error.code).toBe('KIT_ID_MISMATCH'); // another Kit ID
    const { sample: early, code: earlyCode } = await analysed();
    await act(lab.c, 'lab', earlyCode, 'report_available', 'analysis_completed', { reportDeliveryConfirmed: true });
    expect((await upload(lab.c, early, makePdf())).status).toBe(201); // report_available still accepts a report
    const v1 = await upload(lab.c, sample, makePdf());
    expect(v1.body.report.version).toBe(1);
    expect((await upload(lab.c, sample, makePdf())).body.error.code).toBe('REPLACE_REASON_REQUIRED');
    const v2 = await upload(lab.c, sample, makePdf({ pages: [{ text: 'Corrected coded report v2' }] }), { replaceReason: 'Corrected units on page 2' });
    expect(v2.body.report.version).toBe(2);
    const hist = await lab.c.get(`/lab/samples/${sample.id}/reports`);
    expect(hist.body.items.map((x: { version: number; status: string }) => [x.version, x.status])).toEqual([[2, 'validated'], [1, 'superseded']]);
    void code;
  });

  it('a sample before analysis completion or rejected cannot get a report', async () => {
    const cust = await customerWithRegistration(t, { branchId: branch['DEV-RUH-01'] });
    const qr = decodeQrPng((await getBinary(t, cust.c, `/me/registrations/${cust.registration.id}/qr.png`)).body)!;
    const v = (await staffRuh.c.post('/staff/qr/validate', { code: qr, branchId: branch['DEV-RUH-01'] })).body;
    await linkTestKit(t, staffRuh.c, v.collectionSessionId);
    const ready = (await staffRuh.c.post(`/staff/collection-sessions/${v.collectionSessionId}/identity/dev`, { outcome: 'verified' })).body;
    const col = await staffRuh.c.post(`/staff/collection-sessions/${v.collectionSessionId}/collect`, { instructionsId: ready.collectionInstructions.id, checklist: ready.collectionInstructions.checklist.map((i: { id: string }) => i.id) });
    const res = await upload(lab.c, col.body.collection.sample, makePdf());
    // K1: a sample not yet dispatched to this laboratory is not visible to it at all (looks unknown).
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('SAMPLE_NOT_RECOGNISED');
  });

  it('upload sessions belong to their operator; damaged chunks and changed files are refused', async () => {
    const { sample } = await analysed();
    const pdf = makePdf();
    const start = await lab.c.post('/lab/reports/uploads', { sampleRecordId: sample.id, confirmKitId: sample.kitId, labTestId: 'LB0001', reportDate: today(), physicianReviewRequired: null, toxicHigh: null, fileName: 'a.pdf', sizeBytes: pdf.length, sha256: createHash('sha256').update(pdf).digest('hex') });
    expect(start.status).toBe(201);
    const id = start.body.uploadId;
    expect((await lab2.c.post(`/lab/reports/uploads/${id}/chunks`, { index: 0, data: pdf.toString('base64') })).status).toBe(404);
    expect((await lab2.c.post(`/lab/reports/uploads/${id}/complete`)).status).toBe(404);
    expect((await lab.c.post(`/lab/reports/uploads/${id}/chunks`, { index: 0, data: pdf.subarray(1).toString('base64') })).body.error.code).toBe('CHUNK_INVALID');
    const other = Buffer.from(pdf); other[50] = other[50]! ^ 1;
    expect((await lab.c.post(`/lab/reports/uploads/${id}/chunks`, { index: 0, data: other.toString('base64') })).status).toBe(200);
    expect((await lab.c.post(`/lab/reports/uploads/${id}/complete`)).body.error.code).toBe('CHECKSUM_MISMATCH');
    expect((await lab.c.post(`/lab/reports/uploads/${id}/complete`)).body.error.code).toBe('UPLOAD_CLOSED');
  });

  it('uploads are refused before the store can exceed its quota or the disk its free-space floor', async () => {
    const { sample } = await analysed();
    const saved = t.config.reports!;
    t.config.reports = { ...saved, quotaBytes: 1024 };
    const res = await upload(lab.c, sample, makePdf());
    t.config.reports = saved;
    expect(res.status).toBe(507);
    expect(res.body.error.code).toBe('REPORT_STORAGE_FULL');
    t.config.reports = { ...saved, minFreeBytes: Number.MAX_SAFE_INTEGER };
    const res2 = await upload(lab.c, sample, makePdf());
    t.config.reports = saved;
    expect(res2.body.error.code).toBe('REPORT_STORAGE_FULL');
  });

  it('only lab operators upload; admins see status but no route returns a file; super admin revokes with a fresh code', async () => {
    const { sample } = await analysed({ firstName: 'Canaryrep', lastName: 'Markerson' }, { fullName: 'Guardianmark Markerson', phone: '0559991122' });
    for (const c of [admin.c, staffRuh.c, (await t.customer()).c]) {
      expect((await c.post('/lab/reports/uploads', {})).status).toBe(403);
    }
    expect((await t.client().post('/lab/reports/uploads', {})).status).toBe(401);
    const res = await upload(lab.c, sample, makePdf());
    const id = res.body.report.id;
    const list = await admin.c.get('/admin/lab-reports');
    expect(list.status).toBe(200);
    expect(list.body.items.some((x: { id: string }) => x.id === id)).toBe(true);
    const detail = await admin.c.get(`/admin/lab-reports/${id}`);
    expect(detail.body.report).toMatchObject({ id, status: 'validated', kitId: sample.kitId });
    expect(detail.body.report).not.toHaveProperty('sampleId');
    const storage = await admin.c.get('/admin/lab-reports/storage');
    expect(storage.body.storage.usedBytes).toBeGreaterThan(0);
    // Status and metadata only: no PDF bytes, no patient or contact data, no storage path.
    const bodies = JSON.stringify([list.body, detail.body, storage.body, res.body, (await lab.c.get(`/lab/samples/${sample.id}/reports`)).body]);
    for (const leak of ['Canaryrep', 'Markerson', '559991122', 'JVBER', '%PDF', 'storage_key', 'files/']) expect(bodies).not.toContain(leak);
    expect(t.app.routes.some((r) => /lab-reports.*(download|content|file)/.test(r.path))).toBe(false);
    for (const c of [lab.c, staffRuh.c]) expect((await c.get('/admin/lab-reports')).status).toBe(403);
    // Revocation: super admin only, needs a reason and a current authenticator code.
    expect((await admin.c.post(`/admin/lab-reports/${id}/revoke`, { reason: 'Uploaded against the wrong sample', code: '000000' })).status).toBe(403);
    expect((await superAdmin.c.post(`/admin/lab-reports/${id}/revoke`, { reason: 'Uploaded against the wrong sample', code: '000000' })).body.error.code).toBe('FRESH_CODE_REQUIRED');
    const rev = await superAdmin.c.post(`/admin/lab-reports/${id}/revoke`, { reason: 'Uploaded against the wrong sample', code: totpCode(superAdmin.secret, 1) });
    expect(rev.body.report.status).toBe('revoked');
    // Evidence columns are frozen and rows are never deleted, even by the database owner.
    await expect(t.db.query(`UPDATE report_files SET sha256 = repeat('0', 64) WHERE id = $1`, [id])).rejects.toThrow(/immutable/);
    await expect(t.db.query(`UPDATE report_files SET status = 'validated' WHERE id = $1`, [id])).rejects.toThrow(/cannot change status/);
    await expect(t.db.query('DELETE FROM report_files WHERE id = $1', [id])).rejects.toThrow(/never deleted/);
  });

  it('the lab API reports the feature only when the pilot switch is on; production refuses the switch', async () => {
    expect((await lab.c.get('/lab/me')).body.reportUpload).toEqual({ maxBytes: 25 * 1024 * 1024, chunkBytes: CHUNK_BYTES });
    expect((await admin.c.get('/lab/me')).body.reportUpload).toBeNull(); // admins can't upload
    const saved = t.config.reports;
    t.config.reports = undefined;
    expect((await lab.c.get('/lab/me')).body.reportUpload).toBeNull();
    expect((await lab.c.post('/lab/reports/uploads', {})).body.error.code).toBe('REPORTS_DISABLED');
    t.config.reports = saved;
    const base = { DATABASE_URL: 'postgres://x', APP_ORIGIN: 'http://localhost:8787', TOKEN_HMAC_KEY: randomBytes(32).toString('base64'), DATA_ENCRYPTION_KEY: randomBytes(32).toString('base64') };
    const prod = { ...base, NODE_ENV: 'production', APP_ORIGIN: 'https://www.example.com', MAIL_TRANSPORT: 'resend', RESEND_API_KEY: 're_test', MAIL_FROM: 'x@example.com', TRUSTED_PROXY_HOPS: '2', INTERNAL_CRON_SECRET: 'c'.repeat(40) };
    expect(() => loadConfig({ ...prod, PILOT_REPORTS: 'true' })).toThrow(/PILOT_REPORTS/);
    expect(loadConfig({ ...base, PILOT_REPORTS: 'true' }).reports?.dir).toBe('.dev-reports');
    expect(loadConfig(base).reports).toBeUndefined();
  });
});

describe('pilot report store recovery check', () => {
  it('a copied store verifies; a changed or missing file is reported', async () => {
    const { verifyReportStore } = await import('../src/modules/reports/storage.ts');
    const copy = await fs.mkdtemp(path.join(os.tmpdir(), 'traced-restore-'));
    await fs.cp(dir, copy, { recursive: true });
    const good = await verifyReportStore(t.db, copy, t.config.dataEncryptionKey);
    expect(good.failures).toEqual([]);
    expect(good.ok).toBeGreaterThan(3);
    const row = (await t.db.query(`SELECT storage_key FROM report_files WHERE status = 'validated' LIMIT 1`)).rows[0];
    const f = path.join(copy, row.storage_key);
    const b = await fs.readFile(f); b[b.length - 1] = b[b.length - 1]! ^ 1; await fs.writeFile(f, b);
    const bad = await verifyReportStore(t.db, copy, t.config.dataEncryptionKey);
    expect(bad.failures.map((x) => x.problem)).toContain('unreadable_or_changed');
    await fs.rm(f);
    expect((await verifyReportStore(t.db, copy, t.config.dataEncryptionKey)).failures.map((x) => x.problem)).toContain('missing');
    await fs.rm(copy, { recursive: true, force: true });
  });
});
