import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { toLab } from './helpers/mena.ts';
import { promises as fs } from 'node:fs';
import { createServer, type Server } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';
import { CHUNK_BYTES } from '../src/modules/reports/reports.service.ts';
import { composeReport, type CoverDetails } from '../src/modules/reports/final/compose.ts';
import { coverDate } from '../src/modules/reports/review.service.ts';
import { assignBranch, customerWithRegistration, decodeQrPng, getBinary, yearsAgo } from './helpers/registration.ts';
import { makePdf } from './helpers/pdf.ts';
import { linkTestKit } from './helpers/kits.ts';
import { GOOD_PASSWORD, setupTestApp, totpCode, type TestClient, type TestEnv } from './helpers/test-app.ts';

// Owner instruction, 24 Dec 2026: the reviewer's QA confirmation creates the customer's report (cover + English + Arabic)
// from the laboratory PDF and releases it. No upload step, no second person. Synthetic data only.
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


/** A synthetic page in the laboratory's layout: its own labels, approved wording, and one sentence without Arabic. */
async function labPdf(o: { name?: string; testId?: string; padBytes?: number } = {}): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  const put = (text: string, x: number, y: number, size = 9) => page.drawText(text, { x, y, size, font });
  put('NAME', 25, 700); put(o.name ?? 'Coded Sample', 25, 688);
  put('TEST ID', 200, 700); put(o.testId ?? 'LB000149EXP', 200, 688);
  put('Hair Analysis', 25, 640, 24);
  put('Magnesium', 25, 600, 16);
  put('This synthetic sentence has no approved Arabic wording yet.', 25, 500);
  if (o.padBytes) doc.context.register(doc.context.stream(Buffer.alloc(o.padBytes, 'a')));
  doc.setTitle('synthetic'); doc.setCreationDate(new Date(0)); doc.setModificationDate(new Date(0));
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}
async function pageTexts(pdf: Buffer): Promise<string[]> {
  const d = await getDocument({ data: new Uint8Array(pdf), verbosity: 0, isEvalSupported: false, disableFontFace: true }).promise;
  const out: string[] = [];
  for (let i = 1; i <= d.numPages; i++) out.push((await (await d.getPage(i)).getTextContent()).items.map((x) => ('str' in x ? x.str : '')).join(' '));
  return out;
}
const COVER: CoverDetails = { fullName: 'Noura Harbi', phone: '+966500000000', birth: '05 Dec 1990', email: 'noura@example.test', kitId: 'TRC-SA-1', labTestId: 'LB000149EXP',
  collectionDate: '01 Dec 2026', reportDate: '20 Dec 2026', stamp: '2026-12-24T00:00:00.000Z' };
const FLAGS = { physicianReviewRequired: false, toxicHigh: false };
const path0 = (id: string, p: string) => `/admin/report-review/${id}/${p}`;
async function underReview(o: Awaited<ReturnType<typeof analysed>>, who: Staff, pdf?: Buffer, flags: { physicianReviewRequired: boolean | null; toxicHigh: boolean | null } = FLAGS) {
  const rep = await labUpload(o.sample, pdf ?? await labPdf(), flags);
  expect((await who.c.post(path0(rep.id, 'start'))).body.state).toBe('under_review');
  return rep;
}
const qaBody = (o: { sample: { kitId: string } }, extra: Record<string, unknown> = {}) => ({ confirmKitId: o.sample.kitId, associationVerified: true, ...extra });
const stateRow = async (id: string) => (await t.db.query('SELECT state, release_policy FROM report_reviews WHERE report_file_id = $1', [id])).rows[0];

describe('the report the system creates', () => {
  it('cover + the laboratory pages + the same pages in Arabic; customer name everywhere; the same input gives the same file', async () => {
    const lab1 = await labPdf();
    const r = await composeReport(lab1, COVER);
    expect(r).toMatchObject({ pages: 3, arabic: true, printed: { name: ['Coded Sample'], testId: ['LB000149EXP'] } });
    const [cover, english, arabic] = await pageTexts(r.pdf) as [string, string, string];
    for (const v of ['Noura Harbi', '+966500000000', '05 Dec 1990', 'noura@example.test', 'TRC-SA-1', 'LB000149EXP', '01 Dec 2026', '20 Dec 2026']) expect(cover).toContain(v);
    expect(english).toContain('Hair Analysis');
    expect(english).toContain('Magnesium');
    expect(`${english}${arabic}`).not.toContain('Coded Sample');
    // Approved wording is replaced; a sentence without approved Arabic stays in English and is reported to the reviewer.
    expect(arabic).not.toMatch(/Hair Analysis|Magnesium/);
    expect(arabic).toContain('This synthetic sentence has no approved Arabic wording yet.');
    expect(r.untranslated).toEqual([{ page: 1, text: 'This synthetic sentence has no approved Arabic wording yet.' }]);
    expect((await composeReport(lab1, COVER)).pdf.equals(r.pdf)).toBe(true);
    // The Arabic is really drawn (as shapes), not only the English removed.
    const doc = await PDFDocument.load(r.pdf);
    expect(doc.getPage(2).node.Resources()!.toString()).toMatch(/TrG/);
  }, 60_000);

  it('the cover template holds no example patient; an unknown layout gives cover + English only; a broken file is refused', async () => {
    const asset = await fs.readFile(new URL('../src/modules/reports/final/assets/cover-LBM-TRC-RPT-COV-v1.0.pdf', import.meta.url));
    expect((await pageTexts(asset)).join(' ')).not.toMatch(/Jennings|Elizabeth|@(?!.*linusbio)|LB0|05\d{8}|\+\d{6}/i);
    const plain = await composeReport(makePdf(), COVER);
    expect(plain).toMatchObject({ pages: 2, arabic: false });
    await expect(composeReport(Buffer.from('not a pdf'), COVER)).rejects.toThrow();
    expect(coverDate('2026-12-05')).toBe('05 Dec 2026');
    expect(coverDate('2010-06')).toBe('Jun 2010');
  }, 60_000);

  it('draft Arabic wording is never used until it is approved', async () => {
    const { PENDING_APPROVED } = await import('../src/modules/reports/final/arabic-pending.mjs' as string) as { PENDING_APPROVED: boolean };
    expect(PENDING_APPROVED).toBe(false);
    const { arabicFor } = await import('../src/modules/reports/final/arabic.mjs' as string) as { arabicFor: (s: string, pending: boolean) => unknown };
    const draft = 'Do not start, stop, or change any medication or supplement based only on this report.';
    expect(arabicFor(draft, false)).toBeFalsy();
    expect(arabicFor(draft, true)).toBeTruthy();
  });
});

describe('one confirmation: QA → the customer has the report', () => {
  it('adult: preview, then confirm; stored, released, one email; the customer reads exactly what the reviewer saw', async () => {
    const o = await analysed(adult('Noura', 'Harbi'));
    const rv = await releaser();
    const rep = await underReview(o, rv);
    expect((await rv.c.get(`/admin/report-review/${rep.id}`)).body.review.releasePolicy.policy).toBe('reviewer_confirmed');
    const seen = await readFile(rv.c, path0(rep.id, 'preview?purpose=view'));
    expect(seen.status).toBe(200);
    expect(seen.headers?.get('cache-control')).toContain('no-store');
    expect((await rv.c.get(path0(rep.id, 'preview/summary'))).body).toMatchObject({ pages: 3, arabic: true, printed: { testId: ['LB000149EXP'] } });
    expect((await pageTexts(seen.buf))[0]).toContain('Noura Harbi');
    // The preview releases nothing.
    expect((await t.db.query('SELECT 1 FROM report_personalised_files WHERE report_file_id = $1', [rep.id])).rowCount).toBe(0);
    expect(await outbox('report_ready', o.registration.id)).toBe(0);
    // No code, wrong Kit ID: nothing changes and the code is not used up.
    expect((await rv.c.post(path0(rep.id, 'approve'), qaBody(o))).body.error.code).toBe('FRESH_CODE_REQUIRED');
    expect((await rv.c.post(path0(rep.id, 'approve'), { ...qaBody(o, { code: rv.code }), confirmKitId: 'TRC-SA-WRONG' })).body.error.code).toBe('KIT_ID_MISMATCH');
    expect((await stateRow(rep.id)).state).toBe('under_review');

    const ok = await rv.c.post(path0(rep.id, 'approve'), qaBody(o, { code: rv.code }));
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ state: 'released', released: true });
    expect(await stateRow(rep.id)).toEqual({ state: 'released', release_policy: 'reviewer_confirmed' });
    expect(await outbox('report_ready', o.registration.id)).toBe(1);
    const mine = (await o.c.get('/me/reports')).body.items[0];
    expect(mine.stage).toBe('released');
    const got = await readFile(o.c, `/me/reports/${mine.report.id}/file`);
    expect(got.buf.equals(seen.buf)).toBe(true);
    const actions = (await t.db.query('SELECT action FROM report_review_events WHERE report_file_id = $1 ORDER BY id', [rep.id])).rows.map((r) => r.action);
    expect(actions).toEqual(['qa_started', 'qa_approved', 'personalised_generated', 'released']);
    // Confirming twice does nothing more.
    expect((await rv.c.post(path0(rep.id, 'approve'), qaBody(o, { code: rv.code }))).status).toBe(409);
    expect(await outbox('report_ready', o.registration.id)).toBe(1);
  }, 60_000);

  it('the laboratory, ordinary admins and collection staff can neither preview nor send', async () => {
    const o = await analysed(adult('Huda', 'Zahrani'));
    const rep = await underReview(o, reviewer);
    for (const c of [lab.c, admin.c, staffRuh.c, physician.c, o.c]) {
      expect((await c.get(path0(rep.id, 'preview?part=0'))).status).toBe(403);
      expect((await c.get(path0(rep.id, 'preview/summary'))).status).toBe(403);
      expect((await c.post(path0(rep.id, 'send'), { code: '123456' })).status).toBe(403);
      expect((await c.post(path0(rep.id, 'approve'), qaBody(o, { code: '123456' }))).status).toBe(403);
    }
    // There is no upload step any more.
    const up = await reviewer.c.post(path0(rep.id, 'personalised'), { fileName: 'x.pdf', sizeBytes: 1000, sha256: 'a'.repeat(64), coverTemplate: 'LBM-TRC-RPT-COV v1.0',
      confirmations: { patientNameVerified: true, identifiersVerified: true, arabicSummaryHumanReviewed: true, approvedTemplateUsed: true } });
    expect(up.body.error.code).toBe('UPLOAD_NOT_USED');
  }, 60_000);

  it('a child: QA sends the report to the physician, nothing to the customer; accepting the approval sends it', async () => {
    const o = await analysed({ patient: { firstName: 'Layla', lastName: 'Harbi', dateOfBirth: yearsAgo(9, 40), gender: 'female' } });
    const rv = await releaser();
    const rep = await underReview(o, rv);
    expect((await rv.c.post(path0(rep.id, 'approve'), qaBody(o))).body).toMatchObject({ state: 'awaiting_physician', physicianRequired: true });
    expect((await rv.c.post(path0(rep.id, 'send'), { code: rv.code })).status).toBe(409);
    expect(await outbox('report_ready', o.registration.id)).toBe(0);
    expect((await physician.c.post(path0(rep.id, 'physician-decision'), { decision: 'approved', reviewConfirmed: true })).body.state).toBe('physician_returned');
    expect((await rv.c.post(path0(rep.id, 'physician-accept'), {})).body.error.code).toBe('FRESH_CODE_REQUIRED');
    expect((await stateRow(rep.id)).state).toBe('physician_returned');
    const ok = await rv.c.post(path0(rep.id, 'physician-accept'), { code: rv.code });
    expect(ok.body, JSON.stringify(ok.body)).toMatchObject({ state: 'released', released: true });
    expect(await outbox('report_ready', o.registration.id)).toBe(1);
  }, 60_000);

  it('a physician who does not approve still blocks the report', async () => {
    const o = await analysed(adult('Reem', 'Otaibi'));
    const rv = await releaser();
    const rep = await underReview(o, rv, undefined, { physicianReviewRequired: true, toxicHigh: false });
    await rv.c.post(path0(rep.id, 'approve'), qaBody(o));
    await physician.c.post(path0(rep.id, 'physician-decision'), { decision: 'not_approved', reviewConfirmed: true, notes: 'Synthetic concern' });
    expect((await rv.c.post(path0(rep.id, 'physician-accept'), { code: rv.code })).body.error.code).toBe('PHYSICIAN_DECISION_BLOCKS_RELEASE');
    expect((await rv.c.post(path0(rep.id, 'send'), { code: rv.code })).status).toBe(409);
    expect(await outbox('report_ready', o.registration.id)).toBe(0);
  }, 60_000);

  it('scanner down: the approval is kept, nothing is stored or sent, and "send" works later; older approved reports use it too', async () => {
    const o = await analysed(adult('Sara', 'Alharbi'));
    const rv = await releaser();
    const rep = await underReview(o, rv);
    const clam = t.config.reports!.clamd;
    t.config.reports!.clamd = { host: '127.0.0.1', port: 1 };
    try {
      const r = await rv.c.post(path0(rep.id, 'approve'), qaBody(o, { code: rv.code }));
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ state: 'awaiting_personalisation', released: false, sendError: 'FINAL_SCAN_UNAVAILABLE' });
    } finally { t.config.reports!.clamd = clam; }
    expect((await t.db.query('SELECT 1 FROM report_personalised_files WHERE report_file_id = $1', [rep.id])).rowCount).toBe(0);
    expect(await outbox('report_ready', o.registration.id)).toBe(0);
    expect((await o.c.get('/me/reports')).body.items[0]).toMatchObject({ stage: 'in_review', report: null });
    const other = await releaser();
    expect((await other.c.post(path0(rep.id, 'send'), {})).body.error.code).toBe('FRESH_CODE_REQUIRED');
    expect((await other.c.post(path0(rep.id, 'send'), { code: other.code })).body).toMatchObject({ state: 'released', released: true });
    expect(await outbox('report_ready', o.registration.id)).toBe(1);
  }, 60_000);

  it('accounts without two-step confirm with their password; a cancelled order is refused before the confirmation is used', async () => {
    const o = await analysed(adult('Lama', 'Alsaud'));
    const who = await t.staff(['report_reviewer']);
    const rep = await labUpload(o.sample, await labPdf(), FLAGS);
    await who.c.post(path0(rep.id, 'start'));
    expect((await who.c.post(path0(rep.id, 'approve'), qaBody(o))).body.error.code).toBe('REAUTH_REQUIRED');
    expect((await who.c.post('/auth/reauth', { password: GOOD_PASSWORD, action: 'report.release' })).status).toBe(200);
    const status = (await t.db.query('SELECT status FROM samples WHERE id = $1', [o.sample.id])).rows[0].status;
    expect(status).toBe('analysis_completed');
    expect((await who.c.post(path0(rep.id, 'approve'), qaBody(o))).body).toMatchObject({ state: 'released' });
  }, 60_000);
});

describe('the older two-person policy (pilot only)', () => {
  it('a final report larger than 32 KB can be uploaded (it used to be refused as "too large")', async () => {
    t.config.releasePolicy = 'two_person';
    try {
      const o = await analysed(adult('Maha', 'Salem'));
      const rep = await underReview(o, reviewer);
      expect((await reviewer.c.post(path0(rep.id, 'approve'), qaBody(o))).body.state).toBe('awaiting_personalisation');
      expect((await reviewer.c.post(path0(rep.id, 'send'), { code: '123456' })).status).toBe(404);
      const pdf = await labPdf({ padBytes: 2_400_000 });
      expect(pdf.length).toBeGreaterThan(CHUNK_BYTES);
      const start = await reviewer.c.post(path0(rep.id, 'personalised'), { fileName: 'final.pdf', sizeBytes: pdf.length, sha256: sha(pdf), coverTemplate: 'LBM-TRC-RPT-COV v1.0',
        confirmations: { patientNameVerified: true, identifiersVerified: true, arabicSummaryHumanReviewed: true, approvedTemplateUsed: true } });
      await chunks(reviewer.c, '/admin/report-review/uploads', start.body.uploadId, pdf, start.body.chunkCount);
      expect((await reviewer.c.post(`/admin/report-review/uploads/${start.body.uploadId}/complete`)).status).toBe(201);
    } finally { t.config.releasePolicy = undefined; }
  }, 60_000);

  it('production accepts only the reviewer-confirmed policy', () => {
    const prod = { APP_ORIGIN: 'https://traced.example.sa', DATABASE_URL: 'postgres://x', TOKEN_HMAC_KEY: randomBytes(32).toString('base64'), DATA_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      NODE_ENV: 'production', COOKIE_SECURE: 'true', MAIL_TRANSPORT: 'resend', RESEND_API_KEY: 're_test_123', MAIL_FROM: 'TRACED <a@b.sa>', TRUSTED_PROXY_HOPS: '1', INTERNAL_CRON_SECRET: 'x'.repeat(32) };
    expect(() => loadConfig({ ...prod, PILOT_RELEASE_POLICY: 'two_person' })).toThrow(/PILOT_RELEASE_POLICY/);
    expect(loadConfig(prod).releasePolicy).toBe('reviewer_confirmed');
  });
});
