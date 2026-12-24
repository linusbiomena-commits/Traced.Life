import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { toLab } from './helpers/mena.ts';
import { promises as fs } from 'node:fs';
import { createServer, type Server } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';
import { CHUNK_BYTES } from '../src/modules/reports/reports.service.ts';
import { routeFor } from '../src/modules/reports/review.service.ts';
import { assignBranch, customerWithRegistration, decodeQrPng, getBinary, yearsAgo } from './helpers/registration.ts';
import { makePdf } from './helpers/pdf.ts';
import { linkTestKit } from './helpers/kits.ts';
import { GOOD_PASSWORD, setupTestApp, totpCode, type TestClient, type TestEnv } from './helpers/test-app.ts';

// Phase 9 Milestone 5: LinusBio MENA QA review → physician review → local personalisation → authorised release →
// My Reports, report-ready email, partner viewing. Synthetic data only.
let DEV_LAB = ''; // K1: every dispatch names its destination laboratory
let t: TestEnv;
let branch: Record<string, string>;
type Staff = Awaited<ReturnType<TestEnv['mfaStaff']>>;
let lab: Staff; let reviewer: Staff; let physician: Staff; let admin: Staff; let superAdmin: Staff;
let staffRuh: Awaited<ReturnType<TestEnv['staff']>>;
let clamd: Server;
let dir: string;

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

describe('routing rule (age at report date + laboratory flags only)', () => {
  it('under 18 always needs a physician; adult toxic High = consultation offer; missing flags go to a physician', () => {
    expect(routeFor(yearsAgo(9), today(), { physician: false, toxicHigh: false })).toMatchObject({ minor: true, physicianRequired: true, reasons: ['under_18'], consultationOffer: null });
    expect(routeFor(yearsAgo(40), today(), { physician: false, toxicHigh: true })).toMatchObject({ minor: false, physicianRequired: false, consultationOffer: true });
    expect(routeFor(yearsAgo(40), today(), { physician: false, toxicHigh: false })).toMatchObject({ physicianRequired: false, consultationOffer: false });
    expect(routeFor(yearsAgo(40), today(), { physician: null, toxicHigh: null })).toMatchObject({ physicianRequired: true, reasons: ['lab_flag_missing', 'toxic_flag_missing'] });
    expect(routeFor(yearsAgo(40), today(), { physician: true, toxicHigh: false }).reasons).toEqual(['lab_flag']);
    // Birth month in the 18th-birthday month: the smallest possible age (17) → minor.
    const [y, m] = today().split('-').map(Number) as [number, number];
    expect(routeFor(`${y - 18}-${String(m).padStart(2, '0')}`, today(), { physician: false, toxicHigh: false }).minor).toBe(true);
  });

  it('production refuses PILOT_REPORT_RELEASE; it is off unless PILOT_REPORTS is on', () => {
    const base = { APP_ORIGIN: 'https://traced.example.sa', DATABASE_URL: 'postgres://x', TOKEN_HMAC_KEY: randomBytes(32).toString('base64'), DATA_ENCRYPTION_KEY: randomBytes(32).toString('base64') };
    const prod = { ...base, NODE_ENV: 'production', COOKIE_SECURE: 'true', MAIL_TRANSPORT: 'resend', RESEND_API_KEY: 're_test_123', MAIL_FROM: 'TRACED <a@b.sa>', TRUSTED_PROXY_HOPS: '1', INTERNAL_CRON_SECRET: 'x'.repeat(32) };
    expect(() => loadConfig({ ...prod, PILOT_REPORT_RELEASE: 'true' })).toThrow(/PILOT_REPORT_RELEASE/);
    expect(loadConfig({ ...base, PILOT_REPORT_RELEASE: 'true' }).reportRelease).toBe(false);
    expect(loadConfig({ ...base, PILOT_REPORT_RELEASE: 'true', PILOT_REPORTS: 'true' }).reportRelease).toBe(true);
  });
});

describe('adult report: QA → personalisation → release → My Reports', () => {
  it('runs the whole controlled path; nothing is released or emailed by the laboratory upload', async () => {
    const o = await analysed(adult('Noura', 'Harbi'));
    // The laboratory can no longer declare "report available" (only an authorised release can).
    const la = await act(lab.c, 'lab', o.code, 'report_available', 'analysis_completed', { reportDeliveryConfirmed: true });
    expect(la.body.error.code).toBe('REPORT_RELEASED_BY_LINUSBIO');
    const labPdf = makePdf();
    const rep = await labUpload(o.sample, labPdf, { physicianReviewRequired: false, toxicHigh: false });
    expect(rep.status).toBe('validated');
    expect(await outbox('report_ready', o.registration.id)).toBe(0);
    expect(await outbox('report_available', o.registration.id)).toBe(0);
    expect((await o.c.get(`/me/registrations/${o.registration.id}/progress`)).body.progress.report).toBe('in_review');

    // Queue: awaiting QA, initials only.
    const q = await reviewer.c.get('/admin/report-review?state=awaiting_qa');
    const item = q.body.items.find((i: { reportFileId: string }) => i.reportFileId === rep.id);
    expect(item).toMatchObject({ state: 'awaiting_qa', patientInitials: 'N. H.' });
    expect(JSON.stringify(q.body)).not.toMatch(/Noura|Harbi/);
    // Release is refused before any review.
    const early = await releaser();
    const r0 = await early.c.post(`/admin/report-review/${rep.id}/release`, { code: early.code });
    expect(r0.status).toBe(409);
    expect(r0.body.error.details.problems).toEqual(expect.arrayContaining(['NOT_READY_FOR_RELEASE', 'QA_REVIEW_MISSING', 'PERSONALISATION_MISSING']));

    expect((await reviewer.c.post(`/admin/report-review/${rep.id}/start`)).body.state).toBe('under_review');
    // Detail: reviewers see identity to verify the association; opening is audited.
    const d = (await reviewer.c.get(`/admin/report-review/${rep.id}`)).body.review;
    expect(d.patient).toMatchObject({ firstName: 'Noura', lastName: 'Harbi' });
    expect(d.identifiers.orderId).toBe(o.registration.trackingId);
    const lf = await readFile(reviewer.c, `/admin/report-review/${rep.id}/files/laboratory`);
    expect(lf.status === 200 && lf.buf.equals(labPdf)).toBe(true);
    expect(lf.headers?.get('cache-control')).toContain('no-store');
    // Association check: the Kit ID must match.
    expect((await reviewer.c.post(`/admin/report-review/${rep.id}/approve`, { confirmKitId: 'TRC-SA-WRONG', associationVerified: true })).body.error.code).toBe('KIT_ID_MISMATCH');
    expect((await reviewer.c.post(`/admin/report-review/${rep.id}/approve`, { confirmKitId: o.sample.kitId, associationVerified: false })).status).toBe(422);
    const ok = await reviewer.c.post(`/admin/report-review/${rep.id}/approve`, { confirmKitId: o.sample.kitId, associationVerified: true, notes: 'Synthetic QA note' });
    expect(ok.body).toMatchObject({ state: 'awaiting_personalisation', physicianRequired: false, consultationOffer: false });
    expect((await o.c.get(`/me/registrations/${o.registration.id}/progress`)).body.progress.report).toBe('in_review');

    // Personalisation: every confirmation is required; the final PDF may (must) carry the name.
    expect((await personalise(reviewer.c, rep.id, makePdf(), { ...CONFIRM, arabicSummaryHumanReviewed: false })).body.error.code).toBe('CONFIRMATIONS_REQUIRED');
    const finalPdf = makePdf({ pages: [{ text: 'TRACED report for Noura Harbi, order and kit identifiers, approved cover' }, { arabic: 'ملخص' }] });
    const p = await personalise(reviewer.c, rep.id, finalPdf);
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    expect(p.body).toMatchObject({ state: 'ready_for_release', personalised: { version: 1 } });
    expect((await o.c.get(`/me/registrations/${o.registration.id}/progress`)).body.progress.report).toBe('in_review');
    // Still not visible to the customer.
    expect((await o.c.get('/me/reports')).body.items[0]).toMatchObject({ stage: 'in_review', report: null });
    expect((await o.c.get(`/me/reports/${p.body.personalised.id}/file`)).status).toBe(404);

    // Release: fresh authenticator code required.
    // Milestone 6: the release refused before review (above) did NOT use up `early.code`: the same code works now.
    const rel = early;
    expect((await rel.c.post(`/admin/report-review/${rep.id}/release`, { code: '000000' })).body.error.code).toBe('FRESH_CODE_REQUIRED');
    const done = await rel.c.post(`/admin/report-review/${rep.id}/release`, { code: rel.code });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.state).toBe('released');
    const sample = (await t.db.query('SELECT status FROM samples WHERE id = $1', [o.sample.id])).rows[0];
    expect(sample.status).toBe('report_available');
    const ev = (await t.db.query(`SELECT location_type, recorded_by FROM custody_events WHERE sample_id = $1 AND to_status = 'report_available'`, [o.sample.id])).rows;
    expect(ev).toEqual([{ location_type: 'administration', recorded_by: rel.userId }]);
    // Report-ready email: exactly one, generic, link to My Reports, no attachment.
    expect(await outbox('report_ready', o.registration.id)).toBe(1);
    await t.settleMail();
    const mail = t.mailer.sent.find((m) => m.template === 'report_ready' && m.to === o.email)!;
    expect(mail).toBeTruthy();
    expect(mail.data.link).toMatch(/\/sa\/en\/account\/reports\/$/);
    expect(mail.attachments ?? []).toEqual([]);
    expect(JSON.stringify(mail)).not.toMatch(/Noura|Harbi|LB000149EXP/);
    // Milestone 6: the recovery check covers personalised final reports too.
    const { verifyReportStore } = await import('../src/modules/reports/storage.ts');
    const vr = await verifyReportStore(t.db, dir, t.config.dataEncryptionKey);
    expect(vr.failures).toEqual([]);
    expect(vr.personalisedFiles).toBeGreaterThanOrEqual(1);
    // Replay protection unchanged: a code that has been used cannot be used again.
    expect((await rel.c.post(`/admin/report-review/${rep.id}/revoke`, { reason: 'Synthetic replay check', code: rel.code })).body.error.code).toBe('FRESH_CODE_REQUIRED');
    // A second release is refused (no duplicate email).
    const again = await releaser();
    expect((await again.c.post(`/admin/report-review/${rep.id}/release`, { code: again.code })).status).toBe(409);
    expect(await outbox('report_ready', o.registration.id)).toBe(1);

    // My Reports: own report, opened in parts, identical to the released file.
    const mine = (await o.c.get('/me/reports')).body.items[0];
    expect(mine).toMatchObject({ orderId: o.registration.trackingId, stage: 'released', report: { version: 1, physicianReviewed: false, consultationOffered: false } });
    const f = await readFile(o.c, `/me/reports/${mine.report.id}/file?purpose=download`);
    expect(f.status === 200 && f.buf.equals(finalPdf)).toBe(true);
    expect((await o.c.get(`/me/registrations/${o.registration.id}/progress`)).body.progress.report).toBe('released');
    // Another customer cannot see it, list it or guess it.
    const other = await t.customer();
    expect((await other.c.get(`/me/reports/${mine.report.id}/file`)).status).toBe(404);
    expect((await other.c.get('/me/reports')).body.items).toEqual([]);
    // Audit evidence without names.
    const actions = (await t.db.query(`SELECT action FROM audit_logs WHERE target_id = $1 ORDER BY id`, [rep.id])).rows.map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(['report.review_started', 'report.qa_approved', 'report.personalised_uploaded', 'report.released', 'report.downloaded', 'report.content_opened']));
    expect(JSON.stringify((await t.db.query(`SELECT metadata FROM audit_logs WHERE action LIKE 'report.%'`)).rows)).not.toMatch(/Noura|Harbi|Synthetic QA note/);
    // Review notes are encrypted at rest.
    const enc = (await t.db.query(`SELECT notes_enc FROM report_review_events WHERE report_file_id = $1 AND action = 'qa_approved'`, [rep.id])).rows[0];
    expect(enc.notes_enc).not.toContain('Synthetic');
  });
});

describe('physician routing', () => {
  it('a child’s report waits for a physician; reviewers cannot approve it in the physician’s place', async () => {
    const o = await analysed({ patient: { firstName: 'Layla', lastName: 'Harbi', dateOfBirth: yearsAgo(9, 40), gender: 'female' } });
    const rep = await labUpload(o.sample, makePdf(), { physicianReviewRequired: false, toxicHigh: false });
    await reviewer.c.post(`/admin/report-review/${rep.id}/start`);
    const a = await reviewer.c.post(`/admin/report-review/${rep.id}/approve`, { confirmKitId: o.sample.kitId, associationVerified: true });
    expect(a.body).toMatchObject({ state: 'awaiting_physician', physicianRequired: true, reasons: ['under_18'] });
    expect((await o.c.get(`/me/registrations/${o.registration.id}/progress`)).body.progress.report).toBe('in_review');
    expect((await reviewer.c.post(`/admin/report-review/${rep.id}/physician-approve`, { reviewConfirmed: true })).status).toBe(403);
    // Personalisation is refused before the physician review.
    expect((await personalise(reviewer.c, rep.id, makePdf())).body.error.code).toBe('REVIEW_STATE_INVALID');
    // The physician sees the queue and the record; ordinary admins do not.
    expect((await physician.c.get('/admin/report-review?state=awaiting_physician')).body.items.some((i: { reportFileId: string }) => i.reportFileId === rep.id)).toBe(true);
    expect((await admin.c.get('/admin/report-review')).status).toBe(403);
    expect((await physician.c.post(`/admin/report-review/${rep.id}/physician-approve`, { reviewConfirmed: false })).status).toBe(422);
    expect((await physician.c.post(`/admin/report-review/${rep.id}/physician-approve`, { reviewConfirmed: true, notes: 'Synthetic paediatric review' })).body.state).toBe('physician_returned');
    // The physician never releases or routes onward: LinusBio MENA accepts the approved decision.
    expect((await personalise(reviewer.c, rep.id, makePdf())).body.error.code).toBe('REVIEW_STATE_INVALID');
    expect((await physician.c.post(`/admin/report-review/${rep.id}/physician-accept`, {})).status).toBe(403);
    expect((await reviewer.c.post(`/admin/report-review/${rep.id}/physician-accept`, {})).body.state).toBe('awaiting_personalisation');
    expect((await personalise(reviewer.c, rep.id, makePdf({ pages: [{ text: 'Final report Layla Harbi' }] }))).status).toBe(201);
    const rel = await releaser();
    expect((await rel.c.post(`/admin/report-review/${rep.id}/release`, { code: rel.code })).status).toBe(200);
    expect((await o.c.get('/me/reports')).body.items[0].report).toMatchObject({ physicianReviewed: true });
  });

  it('adult toxic High: consultation offered without physician review; a missing flag makes the physician decide', async () => {
    const o = await analysed(adult('Huda', 'Zahrani', 44));
    const rep = await labUpload(o.sample, makePdf(), { physicianReviewRequired: false, toxicHigh: true });
    await reviewer.c.post(`/admin/report-review/${rep.id}/start`);
    expect((await reviewer.c.post(`/admin/report-review/${rep.id}/approve`, { confirmKitId: o.sample.kitId, associationVerified: true })).body)
      .toMatchObject({ state: 'awaiting_personalisation', physicianRequired: false, consultationOffer: true });

    const o2 = await analysed(adult('Reem', 'Otaibi', 52));
    const rep2 = await labUpload(o2.sample, makePdf(), { physicianReviewRequired: null, toxicHigh: null });
    await reviewer.c.post(`/admin/report-review/${rep2.id}/start`);
    expect((await reviewer.c.post(`/admin/report-review/${rep2.id}/approve`, { confirmKitId: o2.sample.kitId, associationVerified: true })).body)
      .toMatchObject({ state: 'awaiting_physician', reasons: ['lab_flag_missing', 'toxic_flag_missing'], consultationOffer: null });
    expect((await physician.c.post(`/admin/report-review/${rep2.id}/physician-approve`, { reviewConfirmed: true })).body.error.code).toBe('CONSULTATION_DECISION_REQUIRED');
    expect((await physician.c.post(`/admin/report-review/${rep2.id}/physician-approve`, { reviewConfirmed: true, consultationOffer: true })).body).toMatchObject({ consultationOffer: true, state: 'physician_returned' });
    expect((await reviewer.c.post(`/admin/report-review/${rep2.id}/physician-accept`, {})).body.state).toBe('awaiting_personalisation');
    await personalise(reviewer.c, rep2.id, makePdf());
    const rel = await releaser();
    expect((await rel.c.post(`/admin/report-review/${rep2.id}/release`, { code: rel.code })).status).toBe(200);
    expect((await o2.c.get('/me/reports')).body.items[0].report).toMatchObject({ consultationOffered: true, physicianReviewed: true });
  });
});

describe('corrections, unsafe files, replacement and revocation', () => {
  it('quarantined files cannot be reviewed; inconclusive files need a human privacy confirmation', async () => {
    const o = await analysed(adult('Rimas', 'Qasimi'));
    const named = await labUpload(o.sample, makePdf({ pages: [{ text: 'Patient Rimas Qasimi coded report' }] }), { physicianReviewRequired: false, toxicHigh: false });
    expect(named.status).toBe('quarantined');
    expect((await reviewer.c.post(`/admin/report-review/${named.id}/start`)).body.error.code).toBe('REVIEW_STATE_INVALID');
    expect((await reviewer.c.get(`/admin/report-review/${named.id}/files/laboratory?part=0`)).body.error.code).toBe('REPORT_NOT_SAFE');

    const o2 = await analysed(adult('Sara', 'Dosari'));
    const img = await labUpload(o2.sample, makePdf({ pages: [{ image: true }] }), { physicianReviewRequired: false, toxicHigh: false });
    expect(img.status).toBe('pending_review');
    await reviewer.c.post(`/admin/report-review/${img.id}/start`);
    expect((await reviewer.c.post(`/admin/report-review/${img.id}/approve`, { confirmKitId: o2.sample.kitId, associationVerified: true })).body.error.code).toBe('PRIVACY_REVIEW_REQUIRED');
    expect((await reviewer.c.post(`/admin/report-review/${img.id}/approve`, { confirmKitId: o2.sample.kitId, associationVerified: true, privacyReviewCleared: true })).status).toBe(200);
    expect((await t.db.query('SELECT status FROM report_files WHERE id = $1', [img.id])).rows[0].status).toBe('validated');
  });

  it('correction required → the laboratory uploads a new version → the old review is replaced; history kept', async () => {
    const o = await analysed(adult('Lama', 'Shehri'));
    const v1 = await labUpload(o.sample, makePdf(), { physicianReviewRequired: false, toxicHigh: false });
    await reviewer.c.post(`/admin/report-review/${v1.id}/start`);
    expect((await reviewer.c.post(`/admin/report-review/${v1.id}/correction`, { reasonCode: 'other' })).body.error.code).toBe('NOTES_REQUIRED');
    expect((await reviewer.c.post(`/admin/report-review/${v1.id}/correction`, { reasonCode: 'file_unreadable', notes: 'Page 3 unreadable' })).body.state).toBe('correction_required');
    const v2 = await labUpload(o.sample, makePdf({ pages: [{ text: 'Corrected coded report' }] }), { physicianReviewRequired: false, toxicHigh: false }, { replaceReason: 'Corrected page 3 as requested' });
    expect((await t.db.query('SELECT state FROM report_reviews WHERE report_file_id = $1', [v1.id])).rows[0].state).toBe('replaced');
    const hist = (await reviewer.c.get(`/admin/report-review/${v1.id}`)).body.review.history.map((h: { action: string }) => h.action);
    expect(hist).toEqual(['qa_started', 'correction_required', 'replaced']);
    expect((await reviewer.c.post(`/admin/report-review/${v1.id}/start`)).body.error.code).toBe('REPORT_VERSION_NOT_CURRENT');
    expect((await reviewer.c.post(`/admin/report-review/${v2.id}/start`)).body.state).toBe('under_review');
  });

  it('a released report can be replaced by a new release and revoked; the customer then loses access', async () => {
    const o = await analysed(adult('Dana', 'Mutairi'));
    const rep = await labUpload(o.sample, makePdf(), { physicianReviewRequired: false, toxicHigh: false });
    await reviewer.c.post(`/admin/report-review/${rep.id}/start`);
    await reviewer.c.post(`/admin/report-review/${rep.id}/approve`, { confirmKitId: o.sample.kitId, associationVerified: true });
    const p1 = await personalise(reviewer.c, rep.id, makePdf({ pages: [{ text: 'Final v1' }] }));
    // Before release, a corrected personalised file supersedes the first (versioned, nothing overwritten).
    const p2 = await personalise(reviewer.c, rep.id, makePdf({ pages: [{ text: 'Final v2' }] }));
    expect(p2.body.personalised.version).toBe(2);
    expect((await t.db.query('SELECT status FROM report_personalised_files WHERE id = $1', [p1.body.personalised.id])).rows[0].status).toBe('superseded');
    const rel = await releaser();
    await rel.c.post(`/admin/report-review/${rep.id}/release`, { code: rel.code });
    const id = (await o.c.get('/me/reports')).body.items[0].report.id;
    expect(id).toBe(p2.body.personalised.id);
    // Release evidence is immutable in the database.
    await expect(t.db.query(`UPDATE report_reviews SET released_at = now() - interval '1 day' WHERE report_file_id = $1`, [rep.id])).rejects.toThrow(/immutable/);
    await expect(t.db.query(`DELETE FROM report_review_events WHERE report_file_id = $1`, [rep.id])).rejects.toThrow();
    // Revocation needs a reason and a fresh code; afterwards the file is no longer available to the customer.
    const rv = await releaser();
    expect((await rv.c.post(`/admin/report-review/${rep.id}/revoke`, { reason: 'Synthetic wrong patient test', code: '000000' })).body.error.code).toBe('FRESH_CODE_REQUIRED');
    expect((await rv.c.post(`/admin/report-review/${rep.id}/revoke`, { reason: 'Synthetic wrong patient test', code: rv.code })).body.state).toBe('revoked');
    expect((await o.c.get(`/me/reports/${id}/file`)).status).toBe(404);
    expect((await o.c.get('/me/reports')).body.items[0]).toMatchObject({ report: null });
    expect((await o.c.get('/me/reports')).body.items[0].stage).not.toBe('released');
  });
});

describe('K2: separation of duties (D6) and revocation of a released laboratory report (D7)', () => {
  it('the QA approver cannot release the same report (the code is not used); a second authorised user can', async () => {
    const o = await analysed(adult('Huda', 'Alqasim', 40));
    const rep = await labUpload(o.sample, makePdf(), { physicianReviewRequired: false, toxicHigh: false });
    const qa = await releaser(); // a report reviewer who will do the QA approval
    await qa.c.post(`/admin/report-review/${rep.id}/start`);
    expect((await qa.c.post(`/admin/report-review/${rep.id}/approve`, { confirmKitId: o.sample.kitId, associationVerified: true })).status).toBe(200);
    expect((await personalise(qa.c, rep.id, makePdf({ pages: [{ text: 'Final' }] }))).status).toBe(201);
    const same = await qa.c.post(`/admin/report-review/${rep.id}/release`, { code: qa.code });
    expect(same.status).toBe(409);
    expect(same.body.error.details.problems).toEqual(['SAME_USER_APPROVED']);
    const other = await releaser();
    const ok = await other.c.post(`/admin/report-review/${rep.id}/release`, { code: other.code });
    expect(ok.body.state).toBe('released');
    const rv = (await t.db.query('SELECT qa_by, released_by FROM report_reviews WHERE report_file_id = $1', [rep.id])).rows[0];
    expect(rv).toEqual({ qa_by: qa.userId, released_by: other.userId });
    // The refused attempt did not use up the QA user's code (conditions are checked before the code).
    expect((await t.db.query(`SELECT 1 FROM audit_logs WHERE action = 'report.release_refused' AND target_id = $1`, [rep.id])).rowCount).toBe(1);
  });

  it('revoking a released laboratory report withdraws the customer and partner release in the same transaction; history kept', async () => {
    const o = await analysed(adult('Reem', 'Alotaibi', 38));
    const rep = await labUpload(o.sample, makePdf(), { physicianReviewRequired: false, toxicHigh: false });
    await reviewer.c.post(`/admin/report-review/${rep.id}/start`);
    await reviewer.c.post(`/admin/report-review/${rep.id}/approve`, { confirmKitId: o.sample.kitId, associationVerified: true });
    const p = await personalise(reviewer.c, rep.id, makePdf({ pages: [{ text: 'Final' }] }));
    const rel = await releaser();
    expect((await rel.c.post(`/admin/report-review/${rep.id}/release`, { code: rel.code })).body.state).toBe('released');
    const pid = p.body.personalised.id as string;
    expect((await readFile(o.c, `/me/reports/${pid}/file`)).status).toBe(200);
    // Reason required; fresh code required; then one revocation removes every customer/partner path.
    expect((await superAdmin.c.post(`/admin/lab-reports/${rep.id}/revoke`, { reason: 'short', code: '000000' })).status).toBe(422);
    const sa1 = await t.mfaStaff(['super_admin']); // fresh authenticator steps for this test
    const rev = await sa1.c.post(`/admin/lab-reports/${rep.id}/revoke`, { reason: 'Uploaded against the wrong sample (synthetic)', code: totpCode(sa1.secret, 1) });
    expect(rev.status, JSON.stringify(rev.body)).toBe(200);
    expect((await o.c.get(`/me/reports/${pid}/file?part=0`)).status).toBe(404);
    expect((await o.c.get('/me/reports')).body.items.find((i: { report: { id: string } | null }) => i.report?.id === pid)).toBeUndefined();
    const viewer = await t.mfaStaff(['partner_report_viewer']);
    await assignBranch(t, viewer.userId, branch['DEV-RUH-01']!);
    expect(JSON.stringify((await viewer.c.get('/staff/reports')).body)).not.toContain(o.sample.kitId);
    // State, reason and history preserved; nothing deleted.
    const row = (await t.db.query(`SELECT rv.state, rv.revoke_reason, rf.status, rf.revoke_reason AS file_reason FROM report_reviews rv JOIN report_files rf ON rf.id = rv.report_file_id WHERE rv.report_file_id = $1`, [rep.id])).rows[0];
    expect(row).toMatchObject({ state: 'revoked', status: 'revoked', file_reason: 'Uploaded against the wrong sample (synthetic)' });
    expect((await t.db.query('SELECT 1 FROM report_personalised_files WHERE id = $1', [pid])).rowCount).toBe(1);
    const hist = (await t.db.query('SELECT action FROM report_review_events WHERE report_file_id = $1 ORDER BY id', [rep.id])).rows.map((r) => r.action);
    expect(hist.slice(-2)).toEqual(['released', 'revoked']);
    const a = (await t.db.query(`SELECT metadata FROM audit_logs WHERE action = 'report.revoked' AND target_id = $1`, [rep.id])).rows[0];
    expect(a.metadata).toMatchObject({ reviewWithdrawnFrom: 'released' });
    // Revoking again is refused (nothing changes twice).
    const sa2 = await t.mfaStaff(['super_admin']);
    expect((await sa2.c.post(`/admin/lab-reports/${rep.id}/revoke`, { reason: 'Second attempt synthetic', code: totpCode(sa2.secret, 1) })).body.error.code).toBe('REPORT_NOT_ACTIVE');
  });
});

describe('sensitive report actions for accounts WITHOUT two-step: password confirmation (owner decision 6 Dec 2026)', () => {
  const reauth = (c: TestClient, action: string, password = GOOD_PASSWORD) => c.post('/auth/reauth', { password, action });
  const used = async (action: string, target: string) => (await t.db.query(`SELECT 1 FROM audit_logs WHERE action = 'auth.reauth_used' AND target_id = $1 AND metadata->>'for' = $2`, [target, action])).rowCount;

  it('release: refused without a confirmation, allowed after one, the confirmation covers one action; D6 and every release rule unchanged', async () => {
    const o = await analysed(adult('Sara', 'Alharbi', 36));
    const rep = await labUpload(o.sample, makePdf(), { physicianReviewRequired: false, toxicHigh: false });
    await reviewer.c.post(`/admin/report-review/${rep.id}/start`);
    await reviewer.c.post(`/admin/report-review/${rep.id}/approve`, { confirmKitId: o.sample.kitId, associationVerified: true });
    expect((await personalise(reviewer.c, rep.id, makePdf({ pages: [{ text: 'Final' }] }))).status).toBe(201);
    const rel = await t.staff(['report_reviewer']); // no two-step: never asked to enrol
    expect((await rel.c.get('/auth/me')).status).toBe(200);
    expect((await rel.c.post(`/admin/report-review/${rep.id}/release`, {})).body.error.code).toBe('REAUTH_REQUIRED');
    expect((await rel.c.post(`/admin/report-review/${rep.id}/release`, { code: '123456' })).body.error.code).toBe('REAUTH_REQUIRED');
    expect((await reauth(rel.c, 'report.release', 'wrong-password-123')).status).toBe(401);
    expect((await reauth(rel.c, 'report.release')).body).toMatchObject({ status: 'reauthenticated', validForSeconds: 300, action: 'report.release' });
    const ok = await rel.c.post(`/admin/report-review/${rep.id}/release`, {});
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.state).toBe('released');
    expect(await used('report.release', rep.id)).toBe(1);
    // The QA approver without two-step still cannot release (D6), even with a valid confirmation.
    const o2 = await analysed(adult('Lama', 'Alsaud', 41));
    const rep2 = await labUpload(o2.sample, makePdf(), { physicianReviewRequired: false, toxicHigh: false });
    await rel.c.post(`/admin/report-review/${rep2.id}/start`);
    await rel.c.post(`/admin/report-review/${rep2.id}/approve`, { confirmKitId: o2.sample.kitId, associationVerified: true });
    expect((await personalise(rel.c, rep2.id, makePdf({ pages: [{ text: 'Final' }] }))).status).toBe(201);
    await reauth(rel.c, 'report.release');
    const same = await rel.c.post(`/admin/report-review/${rep2.id}/release`, {});
    expect(same.body.error.details.problems).toEqual(['SAME_USER_APPROVED']);
  });

  it('review revoke and laboratory report revoke work with a confirmation; a confirmation is bound to its session and expires', async () => {
    const o = await analysed(adult('Nada', 'Alzahrani', 33));
    const rep = await labUpload(o.sample, makePdf(), { physicianReviewRequired: false, toxicHigh: false });
    const rv = await t.staff(['report_reviewer']);
    await reviewer.c.post(`/admin/report-review/${rep.id}/start`);
    // Another session of the same person cannot use this session's confirmation.
    await reauth(rv.c, 'report.review_revoke');
    const other = t.client();
    expect((await other.post('/auth/sign-in', { email: rv.email, password: GOOD_PASSWORD })).status).toBe(200);
    expect((await other.post(`/admin/report-review/${rep.id}/revoke`, { reason: 'Synthetic session-binding check' })).body.error.code).toBe('REAUTH_REQUIRED');
    // Older than five minutes: refused.
    await t.db.query(`UPDATE sessions SET reauth_at = now() - interval '6 minutes' WHERE user_id = $1 AND reauth_at IS NOT NULL`, [rv.userId]);
    expect((await rv.c.post(`/admin/report-review/${rep.id}/revoke`, { reason: 'Synthetic expiry check' })).body.error.code).toBe('REAUTH_REQUIRED');
    await reauth(rv.c, 'report.release'); // given for a different action: refused
    expect((await rv.c.post(`/admin/report-review/${rep.id}/revoke`, { reason: 'Synthetic wrong action check' })).body.error.code).toBe('REAUTH_REQUIRED');
    await reauth(rv.c, 'report.review_revoke');
    expect((await rv.c.post(`/admin/report-review/${rep.id}/revoke`, { reason: 'Synthetic wrong patient test' })).body.state).toBe('revoked');
    expect(await used('report.review_revoke', rep.id)).toBe(1);

    const o2 = await analysed(adult('Huda', 'Alqahtani', 44));
    const rep2 = await labUpload(o2.sample, makePdf(), { physicianReviewRequired: false, toxicHigh: false });
    const sa = await t.staff(['super_admin']);
    expect((await sa.c.post(`/admin/lab-reports/${rep2.id}/revoke`, { reason: 'Uploaded against the wrong sample (synthetic)' })).body.error.code).toBe('REAUTH_REQUIRED');
    await reauth(sa.c, 'report.revoke');
    const rev = await sa.c.post(`/admin/lab-reports/${rep2.id}/revoke`, { reason: 'Uploaded against the wrong sample (synthetic)' });
    expect(rev.status, JSON.stringify(rev.body)).toBe(200);
    expect(await used('report.revoke', rep2.id)).toBe(1);
  });

  it('accounts WITH two-step: password confirmation is refused and never replaces the authenticator code; no permission is granted', async () => {
    const enrolled = await releaser();
    expect((await reauth(enrolled.c, 'report.review_revoke')).body.error.code).toBe('REAUTH_USE_AUTHENTICATOR');
    await t.db.query(`UPDATE sessions SET reauth_at = now(), reauth_action = 'report.review_revoke' WHERE user_id = $1`, [enrolled.userId]); // even if a stamp existed
    const o = await analysed(adult('Amal', 'Alghamdi', 39));
    const rep = await labUpload(o.sample, makePdf(), { physicianReviewRequired: false, toxicHigh: false });
    expect((await enrolled.c.post(`/admin/lab-reports/${rep.id}/revoke`, { reason: 'Synthetic permission check here' })).status).toBe(403); // no report.correct
    await reviewer.c.post(`/admin/report-review/${rep.id}/start`);
    expect((await enrolled.c.post(`/admin/report-review/${rep.id}/revoke`, { reason: 'Synthetic bypass attempt check' })).body.error.code).toBe('FRESH_CODE_REQUIRED');
    // A partner viewer without two-step confirms a password but still has no release permission.
    const pv = await t.staff(['partner_report_viewer']);
    await reauth(pv.c, 'report.release');
    expect((await pv.c.post(`/admin/report-review/${rep.id}/release`, {})).status).toBe(403);
  });
});

describe('revised workflow: referral, physician decisions return to MENA, reassignment, release policy (7 Dec 2026)', () => {
  // Test database only: this file creates many synthetic orders; per-user hourly buckets are shared across its tests (as in milestone4).
  afterAll(async () => { await t.db.query('DELETE FROM rate_limits'); });
  /** An adult report taken through QA by `qa` (no routing rule), optionally with a referral. */
  async function qaApproved(qa: Staff, referral?: Record<string, unknown>, who = adult('Salma', 'Yami', 38)) {
    const o = await analysed(who);
    const rep = await labUpload(o.sample, makePdf(), { physicianReviewRequired: false, toxicHigh: false });
    await qa.c.post(`/admin/report-review/${rep.id}/start`);
    const a = await qa.c.post(`/admin/report-review/${rep.id}/approve`, { confirmKitId: o.sample.kitId, associationVerified: true, ...(referral ? { referral } : {}) });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    return { o, rep, a };
  }

  it('a reviewer refers an adult report to a named active physician; only that physician sees and decides it; the physician is notified', async () => {
    const ph2 = await t.mfaStaff(['physician_reviewer']);
    const staff = await reviewer.c.get('/admin/report-review/staff/physicians');
    expect(staff.body.items.some((s: { id: string }) => s.id === physician.userId)).toBe(true);
    expect((await physician.c.get('/admin/report-review/staff/physicians')).status).toBe(403);
    // Validation: "other" needs remarks; a non-physician cannot be chosen.
    const o0 = await analysed(adult('Dana', 'Yami', 33));
    const r0 = await labUpload(o0.sample, makePdf(), { physicianReviewRequired: false, toxicHigh: false });
    await reviewer.c.post(`/admin/report-review/${r0.id}/start`);
    expect((await reviewer.c.post(`/admin/report-review/${r0.id}/approve`, { confirmKitId: o0.sample.kitId, associationVerified: true, referral: { reasonCode: 'other' } })).body.error.code).toBe('NOTES_REQUIRED');
    expect((await reviewer.c.post(`/admin/report-review/${r0.id}/approve`, { confirmKitId: o0.sample.kitId, associationVerified: true, referral: { reasonCode: 'clinical_assessment', physicianId: admin.userId } })).body.error.code).toBe('PHYSICIAN_NOT_AVAILABLE');

    const { o, rep, a } = await qaApproved(reviewer, { reasonCode: 'clinical_assessment', physicianId: physician.userId, notes: 'Synthetic referral remark' });
    expect(a.body).toMatchObject({ state: 'awaiting_physician', physicianRequired: true });
    expect((await t.db.query(`SELECT 1 FROM email_outbox WHERE kind = 'review_task' AND user_id = $1`, [physician.userId])).rowCount).toBeGreaterThanOrEqual(1);
    // Scope: the assigned physician sees it; another physician neither lists nor opens it, nor can decide.
    expect((await physician.c.get('/admin/report-review')).body.items.some((i: { reportFileId: string }) => i.reportFileId === rep.id)).toBe(true);
    const other = await ph2.c.get('/admin/report-review');
    expect(other.body.scope).toBe('physician');
    expect(other.body.items.some((i: { reportFileId: string }) => i.reportFileId === rep.id)).toBe(false);
    expect((await ph2.c.get(`/admin/report-review/${rep.id}`)).status).toBe(404);
    // A report never referred to a physician is outside every physician's scope.
    const { rep: plain } = await qaApproved(reviewer, undefined, adult('Mona', 'Yami', 41));
    expect((await physician.c.get(`/admin/report-review/${plain.id}`)).status).toBe(404);
    expect((await physician.c.get(`/admin/report-review/${plain.id}/files/laboratory?part=0`)).status).toBe(404);
    expect((await ph2.c.get(`/admin/report-review/${rep.id}/files/laboratory?part=0`)).status).toBe(404);
    expect((await physician.c.get(`/admin/report-review/${rep.id}/files/laboratory?part=0`)).status).toBe(200);
    expect((await ph2.c.post(`/admin/report-review/${rep.id}/physician-decision`, { decision: 'approved', reviewConfirmed: true })).status).toBe(403);
    // Customer sees only the neutral stage.
    expect((await o.c.get(`/me/registrations/${o.registration.id}/progress`)).body.progress.report).toBe('in_review');
    // Approved → returned to MENA → accepted → personalised → released by a second person.
    expect((await physician.c.post(`/admin/report-review/${rep.id}/physician-decision`, { decision: 'approved', reviewConfirmed: true })).body.state).toBe('physician_returned');
    const d = (await reviewer.c.get(`/admin/report-review/${rep.id}`)).body.review;
    expect(d.review).toMatchObject({ physicianDecision: 'approved', referralReason: 'clinical_assessment', releaseBlocked: false });
    expect((await reviewer.c.post(`/admin/report-review/${rep.id}/physician-accept`, {})).body.state).toBe('awaiting_personalisation');
    expect((await personalise(reviewer.c, rep.id, makePdf({ pages: [{ text: 'Final' }] }))).status).toBe(201);
    const rel = await releaser();
    const done = await rel.c.post(`/admin/report-review/${rep.id}/release`, { code: rel.code });
    expect(done.body).toMatchObject({ state: 'released', releasePolicy: 'two_person' });
  });

  it('a negative physician decision blocks release and cannot be accepted; MENA refers again or returns it to the laboratory', async () => {
    for (const decision of ['further_investigation', 'corrections_required', 'not_approved'] as const) {
      const { rep } = await qaApproved(reviewer, { reasonCode: 'laboratory_flag_query', physicianId: physician.userId });
      expect((await physician.c.post(`/admin/report-review/${rep.id}/physician-decision`, { decision, reviewConfirmed: true })).body.error.code).toBe('NOTES_REQUIRED');
      expect((await physician.c.post(`/admin/report-review/${rep.id}/physician-decision`, { decision, reviewConfirmed: true, notes: 'Synthetic concern' })).body.state).toBe('physician_returned');
      const q = await reviewer.c.get('/admin/report-review?blocked=true');
      expect(q.body.items.some((i: { reportFileId: string; blocked: boolean }) => i.reportFileId === rep.id && i.blocked)).toBe(true);
      const acc = await reviewer.c.post(`/admin/report-review/${rep.id}/physician-accept`, {});
      expect(acc.status).toBe(409);
      expect(acc.body.error.code).toBe('PHYSICIAN_DECISION_BLOCKS_RELEASE');
      expect((await personalise(reviewer.c, rep.id, makePdf())).body.error.code).toBe('REVIEW_STATE_INVALID');
      const rel = await releaser();
      expect((await rel.c.post(`/admin/report-review/${rep.id}/release`, { code: rel.code })).status).toBe(409);
      if (decision === 'not_approved') {
        expect((await reviewer.c.post(`/admin/report-review/${rep.id}/correction`, { reasonCode: 'laboratory_flags', notes: 'Return to the laboratory' })).body.state).toBe('correction_required');
      } else {
        // Referred again (to any physician): the earlier decision no longer counts.
        expect((await reviewer.c.post(`/admin/report-review/${rep.id}/refer`, { reasonCode: 'further_investigation_follow_up', notes: 'Second opinion' })).body.state).toBe('awaiting_physician');
        const rv = (await t.db.query('SELECT physician_decision, assigned_physician_id FROM report_reviews WHERE report_file_id = $1', [rep.id])).rows[0];
        expect(rv).toEqual({ physician_decision: null, assigned_physician_id: null });
      }
    }
  });

  it('a physician requesting corrections never sends the report to the laboratory directly', async () => {
    const { rep } = await qaApproved(reviewer, { reasonCode: 'clinical_assessment', physicianId: physician.userId });
    expect((await physician.c.post(`/admin/report-review/${rep.id}/correction`, { reasonCode: 'missing_information', notes: 'Synthetic missing page' })).body.state).toBe('physician_returned');
    expect((await t.db.query('SELECT state, physician_decision FROM report_reviews WHERE report_file_id = $1', [rep.id])).rows[0]).toEqual({ state: 'physician_returned', physician_decision: 'corrections_required' });
  });

  it('controlled reassignment: only the responsible reviewer hands over while active; the new owner must be an active reviewer', async () => {
    const owner = await t.mfaStaff(['report_reviewer']);
    const other = await t.mfaStaff(['report_reviewer']);
    const { rep } = await qaApproved(owner);
    expect((await other.c.post(`/admin/report-review/${rep.id}/reassign`, { reviewerId: other.userId, reason: 'Taking over' })).body.error.code).toBe('REASSIGNMENT_NOT_ALLOWED');
    expect((await owner.c.post(`/admin/report-review/${rep.id}/reassign`, { reviewerId: physician.userId, reason: 'Wrong role' })).body.error.code).toBe('REVIEWER_NOT_AVAILABLE');
    expect((await owner.c.post(`/admin/report-review/${rep.id}/reassign`, { reviewerId: other.userId, reason: 'Leave cover' })).body.owner).toBe(other.userId);
    expect((await owner.c.get('/admin/report-review?mine=true')).body.items.some((i: { reportFileId: string }) => i.reportFileId === rep.id)).toBe(false);
    expect((await other.c.get('/admin/report-review?mine=true')).body.items.some((i: { reportFileId: string }) => i.reportFileId === rep.id)).toBe(true);
    // The owner leaves: another active reviewer may take over.
    await t.db.query(`UPDATE users SET status = 'deactivated' WHERE id = $1`, [other.userId]);
    expect((await owner.c.post(`/admin/report-review/${rep.id}/reassign`, { reviewerId: owner.userId, reason: 'Owner deactivated' })).body.owner).toBe(owner.userId);
  });

  it('queue filters, search and pagination stay within the authorised scope', async () => {
    const { o, rep } = await qaApproved(reviewer);
    const byKit = await reviewer.c.get(`/admin/report-review?q=${encodeURIComponent(o.sample.kitId)}`);
    expect(byKit.body.items.map((i: { reportFileId: string }) => i.reportFileId)).toEqual([rep.id]);
    const page = await reviewer.c.get('/admin/report-review?pageSize=5&page=1&sort=uploaded_asc');
    expect(page.body).toMatchObject({ page: 1, pageSize: 5, scope: 'reviewer' });
    expect(page.body.items.length).toBeLessThanOrEqual(5);
    expect(page.body.total).toBeGreaterThan(5);
    expect(typeof page.body.notificationFailures).toBe('number');
    expect((await reviewer.c.get('/admin/report-review?blocked=maybe')).status).toBe(422);
  });

  it('synthetic single-reviewer release: off by default; on only when every record condition holds; otherwise two people (fails safe)', async () => {
    const before = t.config.releasePolicy;
    try {
      // Policy off (default): the QA approver cannot release.
      const qa = await releaser();
      const { rep } = await qaApproved(qa);
      expect((await personalise(qa.c, rep.id, makePdf({ pages: [{ text: 'Final' }] }))).status).toBe(201);
      expect((await qa.c.get(`/admin/report-review/${rep.id}`)).body.review.releasePolicy).toMatchObject({ policy: 'two_person', singleReviewerEligible: false, reasons: ['POLICY_TWO_PERSON'] });
      expect((await qa.c.post(`/admin/report-review/${rep.id}/release`, { code: qa.code })).body.error.details.problems).toEqual(['SAME_USER_APPROVED']);

      // Policy on, synthetic record (reserved test domain + simulated identity check, version 1): one reviewer may release.
      t.config.releasePolicy = 'synthetic_single_reviewer';
      const d = (await qa.c.get(`/admin/report-review/${rep.id}`)).body.review.releasePolicy;
      expect(d).toMatchObject({ policy: 'synthetic_single_reviewer', singleReviewerEligible: true, reasons: [], problems: [] });
      const ok = await qa.c.post(`/admin/report-review/${rep.id}/release`, { code: qa.code });
      expect(ok.body, JSON.stringify(ok.body)).toMatchObject({ state: 'released', releasePolicy: 'synthetic_single_reviewer' });
      expect((await t.db.query('SELECT release_policy FROM report_reviews WHERE report_file_id = $1', [rep.id])).rows[0].release_policy).toBe('synthetic_single_reviewer');
      // The recorded policy is immutable evidence.
      await expect(t.db.query(`UPDATE report_reviews SET release_policy = 'two_person' WHERE report_file_id = $1`, [rep.id])).rejects.toThrow(/immutable/);

      // Policy on, but the record has no simulated identity check: fails safe to two people.
      const qa2 = await releaser();
      const { o: o2, rep: rep2 } = await qaApproved(qa2);
      // A later, non-simulated identity check (records are append-only) makes the record ineligible.
      await t.db.query(`INSERT INTO identity_verifications (collection_session_id, registration_id, patient_id, method, status, patient_version_at, document_type)
        SELECT collection_session_id, registration_id, patient_id, 'supervised_document_check', 'verified', patient_version_at, 'national_id' FROM identity_verifications
         WHERE registration_id = $1 ORDER BY id DESC LIMIT 1`, [o2.registration.id]);
      const reasons = (await qa2.c.get(`/admin/report-review/${rep2.id}`)).body.review.releasePolicy.reasons;
      expect(reasons).toContain('IDENTITY_NOT_SYNTHETIC');
      expect((await personalise(qa2.c, rep2.id, makePdf({ pages: [{ text: 'Final' }] }))).status).toBe(201);
      const r2 = await qa2.c.post(`/admin/report-review/${rep2.id}/release`, { code: qa2.code });
      expect(r2.status).toBe(409);
      expect(r2.body.error.details.problems).toEqual(['SAME_USER_APPROVED']);
      // A second person still releases normally (the two-person path is outside the policy).
      const other = await releaser();
      expect((await other.c.post(`/admin/report-review/${rep2.id}/release`, { code: other.code })).body).toMatchObject({ state: 'released', releasePolicy: 'two_person' });
    } finally {
      t.config.releasePolicy = before;
    }
  });
});

describe('permanent Kit ID (D10 final: the only physical identifier)', () => {
  it('the laboratory and QA confirm the permanent Kit ID; a sample-ID-shaped value or another kit is refused', async () => {
    const o = await analysed(adult('Kits', 'Permanent'));
    const file = makePdf();
    const start = await lab.c.post('/lab/reports/uploads', { sampleRecordId: o.sample.id, confirmKitId: o.sample.kitId, labTestId: 'LB000149EXP', reportDate: today(), physicianReviewRequired: false, toxicHigh: false,
      fileName: 'coded-report.pdf', sizeBytes: file.length, sha256: sha(file) });
    expect(start.status, JSON.stringify(start.body)).toBe(201);
    await chunks(lab.c, '/lab/reports/uploads', start.body.uploadId, file, start.body.chunkCount);
    const rep = (await lab.c.post(`/lab/reports/uploads/${start.body.uploadId}/complete`)).body.report;
    expect((await t.db.query('SELECT kit_id FROM report_files WHERE id = $1', [rep.id])).rows[0].kit_id).toBe(o.sample.kitId);
    await reviewer.c.post(`/admin/report-review/${rep.id}/start`);
    const detail = (await reviewer.c.get(`/admin/report-review/${rep.id}`)).body.review;
    expect(Object.keys(detail.identifiers).sort()).toEqual(['customerId', 'kitId', 'lisId', 'orderId', 'partnerRef']);
    expect(detail.kitAssociationValid).toBe(true);
    // The retired Sample ID format is never accepted as a confirmation.
    const orderId = (await t.db.query('SELECT tracking_id FROM registrations WHERE id = $1', [o.registration.id])).rows[0].tracking_id;
    expect((await reviewer.c.post(`/admin/report-review/${rep.id}/approve`, { confirmKitId: `${orderId}-S01`, associationVerified: true })).body.error.code).toBe('KIT_ID_MISMATCH');
    expect((await reviewer.c.post(`/admin/report-review/${rep.id}/approve`, { confirmKitId: o.sample.kitId, associationVerified: true })).status).toBe(200);
    // Another sample's Kit ID is refused at upload.
    const o2 = await analysed(adult('Other', 'Sample'));
    expect((await lab.c.post('/lab/reports/uploads', { sampleRecordId: o2.sample.id, confirmKitId: o.sample.kitId, labTestId: 'LB000149EXP', reportDate: today(), physicianReviewRequired: false, toxicHigh: false,
      fileName: 'coded-report.pdf', sizeBytes: file.length, sha256: sha(file) })).body.error.code).toBe('KIT_ID_MISMATCH');
  });

  it('a report filed under a different Kit ID than its sample can be neither approved nor released', async () => {
    const o = await analysed(adult('Wrong', 'Association'));
    const rep = await labUpload(o.sample, makePdf(), { physicianReviewRequired: false, toxicHigh: false });
    // Simulated corruption (the evidence columns are trigger-frozen, so the fixture bypasses triggers for this one row).
    await t.db.query(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE report_files SET kit_id = 'TRC-SA-99998' WHERE id = '${rep.id}'; COMMIT;`);
    await reviewer.c.post(`/admin/report-review/${rep.id}/start`);
    expect((await reviewer.c.get(`/admin/report-review/${rep.id}`)).body.review.kitAssociationValid).toBe(false);
    expect((await reviewer.c.post(`/admin/report-review/${rep.id}/approve`, { confirmKitId: o.sample.kitId, associationVerified: true })).body.error.code).toBe('KIT_ID_MISMATCH');
    expect((await reviewer.c.post(`/admin/report-review/${rep.id}/approve`, { confirmKitId: 'TRC-SA-99998', associationVerified: true })).body.error.code).toBe('KIT_ID_MISMATCH');
  });

  it('K4: the laboratory can confirm by scanning the physical permanent kit label; another kit’s label is refused', async () => {
    const o = await analysed(adult('Scan', 'Label'));
    const o2 = await analysed(adult('Scan', 'Other'));
    const file = makePdf();
    const body = (confirmKitId: string) => ({ sampleRecordId: o.sample.id, confirmKitId, labTestId: 'LB000149EXP', reportDate: today(), physicianReviewRequired: false, toxicHigh: false, fileName: 'coded-report.pdf', sizeBytes: file.length, sha256: sha(file) });
    const wrong = await lab.c.post('/lab/reports/uploads', body(o2.code));
    expect(wrong.body.error.code).toBe('KIT_ID_MISMATCH');
    const ok = await lab.c.post('/lab/reports/uploads', body(o.code));
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
  });
});

describe('historical report rows (deployment check, 1 Dec 2026)', () => {
  it('a report filed under an old sample code never shows that code as a Kit ID (review queue, lab-reports list)', async () => {
    const o = await analysed(adult('Legacy', 'Report'));
    const rep = await labUpload(o.sample, makePdf(), { physicianReviewRequired: false, toxicHigh: false });
    // Simulate a pre-permanent-kit upload: same evidence, frozen kit_id in the old sample-code shape (as on the pilot).
    const legacyId = randomUUID();
    await t.db.query(`UPDATE report_files SET status = 'superseded' WHERE id = $1`, [rep.id]);
    await t.db.query(
      `INSERT INTO report_files (id, sample_id, registration_id, kit_id, version, status, lab_test_id, report_date, flag_physician_review, flag_toxic_high, file_name, size_bytes,
         sha256, storage_driver, storage_key, stored_bytes, scan_status, scan_engine, scanned_at, privacy_status, findings, processing, uploaded_by)
       SELECT $2::uuid, sample_id, registration_id, 'TRC-SA-11/26-00099-S01', version + 1, 'validated', lab_test_id, report_date, flag_physician_review, flag_toxic_high, file_name, size_bytes,
         sha256, storage_driver, 'files/' || $2::text || '.v' || (version + 1) || '.trc', stored_bytes, scan_status, scan_engine, scanned_at, privacy_status, findings, processing, uploaded_by
         FROM report_files WHERE id = $1`, [rep.id, legacyId]);
    const q = (await reviewer.c.get('/admin/report-review')).body.items.find((i: { reportFileId: string }) => i.reportFileId === legacyId);
    expect(q).toBeTruthy();
    expect(q.kitId).toBeNull();
    const l = (await admin.c.get('/admin/lab-reports')).body.items.find((i: { id: string }) => i.id === legacyId);
    expect(l.kitId).toBeNull();
    expect(JSON.stringify([q, l])).not.toContain('-S01');
    // A permanent Kit ID is still shown.
    expect((await admin.c.get('/admin/lab-reports')).body.items.find((i: { id: string }) => i.id === rep.id).kitId).toBe(o.sample.kitId);
  });
});

describe('who can see what', () => {
  it('laboratory, collection staff and ordinary admins never open reports; partners only for assigned branches, download separately', async () => {
    const o = await analysed(adult('Amal', 'Ghamdi'));
    const rep = await labUpload(o.sample, makePdf(), { physicianReviewRequired: false, toxicHigh: false });
    await reviewer.c.post(`/admin/report-review/${rep.id}/start`);
    await reviewer.c.post(`/admin/report-review/${rep.id}/approve`, { confirmKitId: o.sample.kitId, associationVerified: true });
    const p = await personalise(reviewer.c, rep.id, makePdf({ pages: [{ text: 'Final report Amal Ghamdi' }] }));
    const rel = await releaser();
    await rel.c.post(`/admin/report-review/${rep.id}/release`, { code: rel.code });
    const pid = p.body.personalised.id;

    // Laboratory: no review routes, no personalised (named) report.
    expect((await lab.c.get('/admin/report-review')).status).toBe(403);
    expect((await lab.c.get(`/admin/report-review/${rep.id}/files/personalised/${pid}?part=0`)).status).toBe(403);
    expect((await lab.c.get(`/staff/reports/${pid}/file?part=0`)).status).toBe(403);
    expect(JSON.stringify((await lab.c.get(`/lab/samples/${o.sample.id}/reports`)).body)).not.toMatch(/Amal|personalised/i);
    // Ordinary collection staff: availability only.
    expect((await staffRuh.c.get('/staff/reports')).status).toBe(403);
    expect((await staffRuh.c.get(`/staff/reports/${pid}/file?part=0`)).status).toBe(403);
    // Ordinary admin: status metadata (incl. review state), never content.
    expect((await admin.c.get(`/admin/report-review/${rep.id}/files/personalised/${pid}?part=0`)).status).toBe(403);
    const meta = (await admin.c.get('/admin/lab-reports')).body.items.find((i: { id: string }) => i.id === rep.id);
    expect(meta.reviewState).toBe('released');
    expect(JSON.stringify(meta)).not.toMatch(/Amal|Ghamdi/);

    // Partners: assigned branch only; download is a separate permission.
    const viewer = await t.mfaStaff(['partner_report_viewer']);
    await assignBranch(t, viewer.userId, branch['DEV-RUH-01']!);
    const list = (await viewer.c.get('/staff/reports')).body;
    expect(list.canDownload).toBe(false);
    // K1 (D5): operational status only; no initials, names, Order ID, flags or files for partner accounts.
    expect(list.items.length).toBeGreaterThan(0);
    for (const i of list.items) expect(Object.keys(i).sort()).toEqual(['kitId', 'releasedAt', 'status']);
    expect(JSON.stringify(list)).not.toMatch(/Amal|Ghamdi|A\. G\.|patientInitials|orderId|TRC-SA-\d{2}\//);
    for (const purpose of ['view', 'download']) {
      const f = await viewer.c.get(`/staff/reports/${pid}/file?purpose=${purpose}&part=0`);
      expect(f.status).toBe(403);
      expect(f.body.error.code).toBe('PARTNER_REPORT_FILES_DISABLED');
    }
    const dl = await t.mfaStaff(['partner_report_downloader']);
    await assignBranch(t, dl.userId, branch['DEV-RUH-01']!);
    expect((await dl.c.get(`/staff/reports/${pid}/file?purpose=download&part=0`)).body.error.code).toBe('PARTNER_REPORT_FILES_DISABLED');
    expect((await t.db.query(`SELECT 1 FROM audit_logs WHERE action = 'report.partner_file_refused' AND actor_user_id = $1`, [dl.userId])).rowCount).toBe(1);
    const elsewhere = await t.mfaStaff(['partner_report_viewer']);
    const otherBranch = Object.entries(branch).find(([k]) => k !== 'DEV-RUH-01')![1];
    await assignBranch(t, elsewhere.userId, otherBranch);
    expect((await elsewhere.c.get('/staff/reports')).body.items).toHaveLength(0);
    expect((await elsewhere.c.get(`/staff/reports/${pid}/file?part=0`)).status).toBe(403);
    // Two-step is optional (migration 0028); a partner viewer with no assigned branch still sees no report.
    const noMfa = await t.staff(['partner_report_viewer']);
    expect((await noMfa.c.get('/staff/reports')).body.items).toHaveLength(0);
    expect((await noMfa.c.get(`/staff/reports/${pid}/file?part=0`)).status).toBe(403);
    // Collection staff keep seeing availability only (existing order view flag).
    const views = (await t.db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action IN ('report.viewed', 'report.downloaded') AND target_id = $1`, [rep.id])).rows[0].n;
    expect(views).toBe(0); // K1 D5: no partner ever opened the file
    void superAdmin;
  });

  it('with the switch off every Milestone 5 route is unavailable', async () => {
    t.config.reportRelease = false;
    try {
      expect((await reviewer.c.get('/admin/report-review')).status).toBe(404);
      const cu = await t.customer();
      expect((await cu.c.get('/me/reports')).status).toBe(404);
    } finally {
      t.config.reportRelease = true;
    }
  });
});
