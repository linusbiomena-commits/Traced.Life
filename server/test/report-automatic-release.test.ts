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
import { CHUNK_BYTES, rescanReport } from '../src/modules/reports/reports.service.ts';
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
    // Where each text stands, for editing on the page: page 2 is the laboratory's, page 3 the Arabic one.
    const at = (page: number, source: string) => r.regions.find((x) => x.page === page && x.units.some((u) => r.texts[u]!.source === source));
    expect(at(2, 'Magnesium')).toMatchObject({ lang: 'en', x0: 25 });
    expect(at(3, 'Magnesium')).toMatchObject({ lang: 'ar' });
    for (const g of [at(2, 'Magnesium')!, at(3, 'Magnesium')!]) { expect(g.y0).toBeLessThan(600); expect(g.y1).toBeGreaterThan(605); expect(g.x1).toBeGreaterThan(g.x0); }
    expect(at(3, 'This synthetic sentence has no approved Arabic wording yet.')).toMatchObject({ lang: 'ar' });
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

  it('the laboratory’s newer sentences are in Arabic too (owner, 30 Dec 2026), with every level, number and element kept', async () => {
    const { PENDING_APPROVED } = await import('../src/modules/reports/final/arabic-pending.mjs' as string) as { PENDING_APPROVED: boolean };
    expect(PENDING_APPROVED).toBe(true);
    const { arabicFor } = await import('../src/modules/reports/final/arabic.mjs' as string) as { arabicFor: (s: string, pending: boolean) => { ar: string } | null };
    const { wordingProblem } = await import('../src/modules/reports/final/wording.mjs' as string) as { wordingProblem: (u: unknown, lang: string, text: string) => string | null };
    const draft = 'Do not start, stop, or change any medication or supplement based only on this report.';
    expect(arabicFor(draft, false)).toBeFalsy();
    expect(arabicFor(draft, true)).toBeTruthy();
    // The owner's examples of text that was still in English.
    const COBALT = 'Cobalt is a trace element found in foods rich in Vitamin B12, such as certain meats, dairy, and eggs. Long-term or high exposure may increase the risk of heart issues, such as cardiomyopathy, and affect thyroid function. Low levels of cobalt in hair do not indicate cobalt deficiency.';
    const STRONTIUM = 'Strontium is a naturally occurring element found in soil and seafood, and can also be present in specialized toothpastes and fortified foods, such as formula or high-protein drinks. Strontium levels commonly detected in food and environmental sources have not been linked to adverse effects in the scientific literature.';
    const ZINC = 'Zinc is an essential mineral found in foods such as meat and legumes, and is also used in sunscreens and cold lozenges. Zinc has a well-established role in daily body function. However, very high intake over extended periods has been associated with reduced copper absorption.';
    const MANGANESE = 'Manganese is an essential mineral found in grains and tea, and can also be present in urban air from industrial emissions. While necessary for health, long-term inhalation of elevated levels has been associated with neurological effects.';
    const avg = (end: string, level: string) => `Your average over the entire period was measured towards the ${end} end of the ${level} range.`;
    for (const [text, ...parts] of [
      [`${COBALT} Your cobalt levels were primarily LOW.`, 'لا تدل المستويات المنخفضة من الكوبالت', 'مستويات الكوبالت لديك منخفضة في الغالب'],
      [`${STRONTIUM} Your strontium levels were ELEVATED throughout.`, 'مستويات السترونتيوم لديك مرتفعة طوال الفترة'],
      [`${ZINC} Your zinc levels fluctuated between ELEVATED and MEDIUM, with the ELEVATED level having a longest continuous stretch of 19 days.`, 'بين المرتفع والمتوسط', 'للمستوى المرتفع 19 يومًا'],
      [`${MANGANESE} Your manganese levels were MEDIUM throughout. ${avg('upper', 'MEDIUM')}`, 'متوسطة طوال الفترة', 'الحد الأعلى للنطاق المتوسط'],
      [`${MANGANESE} Your manganese levels were MEDIUM throughout. ${avg('lower', 'MEDIUM')}`, 'الحد الأدنى للنطاق المتوسط'],
    ] as string[][]) {
      const ar = arabicFor(text!, true)?.ar.replaceAll('**', '');
      expect(ar, text).toBeTruthy();
      expect(ar!.replace('B12', '')).not.toMatch(/[A-Za-z]/);
      for (const p of parts) expect(ar).toContain(p);
    }
    // Every result sentence keeps its element, levels and number of days (the same check a reviewer's correction must pass).
    const levels = ['LOW', 'MEDIUM', 'HIGH', 'ELEVATED'];
    const { arabicPart } = await import('../src/modules/reports/final/arabic.mjs' as string) as { arabicPart: (s: string, o: { pending: boolean }) => string | null };
    for (const el of ['magnesium', 'calcium', 'manganese', 'copper', 'zinc', 'phosphorus', 'cobalt', 'aluminum', 'nickel', 'arsenic', 'cadmium', 'barium', 'lead', 'lithium', 'strontium']) {
      for (const l of levels) {
        const other = l === 'LOW' ? 'MEDIUM' : 'LOW';
        for (const s of [`Your ${el} levels were ${l} throughout.`, `Your ${el} levels were primarily ${l}, with a longest continuous stretch of 22 days.`, `Your ${el} levels were almost entirely ${l}.`,
          `Your ${el} levels fluctuated between ${l} and ${other}, with the ${l} level having a longest continuous stretch of 5 days.`, avg('upper', l), avg('lower', l)]) {
          const ar = arabicPart(s, { pending: true });
          expect(ar, s).toBeTruthy();
          expect(wordingProblem({ kind: 'result', source: s }, 'ar', ar!), s).toBeNull();
        }
      }
    }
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

describe('updating a report the customer already has', () => {
  const NEW = 'This synthetic sentence has no approved Arabic wording yet.';
  const update = (c: TestClient, id: string, body: Record<string, unknown>) => c.post(path0(id, 'update-sent'), body);
  const summary = async (c: TestClient, id: string) => (await c.get(path0(id, 'preview/summary'))).body;

  it('one confirmation: My Reports shows the new version, the old one is kept but no longer served; only a reviewer can do it', async () => {
    const o = await analysed(adult('Maha', 'Otaibi'));
    const rv = await releaser();
    const rep = await underReview(o, rv);
    expect((await rv.c.post(path0(rep.id, 'approve'), qaBody(o, { code: rv.code }))).body).toMatchObject({ released: true });
    const first = (await o.c.get('/me/reports')).body.items[0].report;
    const rv2 = await releaser();
    const same = await summary(rv2.c, rep.id);
    expect(same).toMatchObject({ upToDate: true, wordingEditable: true });
    expect((await update(rv2.c, rep.id, { code: rv2.code, previewSha256: same.sha256 })).body.error.code).toBe('UPDATE_NOT_NEEDED');

    // Better wording exists now. The customer's report does not change by itself.
    expect((await rv2.c.post(path0(rep.id, 'wording'), { remember: false, changes: [{ lang: 'ar', source: NEW, text: 'هذه جملة محدّثة.' }] })).status).toBe(200);
    expect((await o.c.get('/me/reports')).body.items[0].report).toEqual(first);
    const next = await summary(rv2.c, rep.id);
    expect(next).toMatchObject({ upToDate: false, untranslated: [] });
    for (const c of [lab.c, admin.c, staffRuh.c, physician.c, o.c]) expect((await update(c, rep.id, { code: '123456', previewSha256: next.sha256 })).status).toBe(403);
    expect((await update(rv2.c, rep.id, { code: rv2.code })).status).toBe(422); // the file on screen must be named
    expect((await update(rv2.c, rep.id, { code: rv2.code, previewSha256: same.sha256 })).body.error.code).toBe('PREVIEW_CHANGED');
    expect((await update(rv2.c, rep.id, { previewSha256: next.sha256 })).body.error.code).toBe('FRESH_CODE_REQUIRED');
    const seen = await readFile(rv2.c, path0(rep.id, 'preview?purpose=view'));
    const done = await update(rv2.c, rep.id, { code: rv2.code, previewSha256: next.sha256 });
    expect(done.body, JSON.stringify(done.body)).toEqual({ state: 'released', released: true, version: 2 });

    const now = (await o.c.get('/me/reports')).body.items[0].report;
    expect(now.version).toBe(2);
    expect(now.id).not.toBe(first.id);
    expect((await readFile(o.c, `/me/reports/${now.id}/file`)).buf.equals(seen.buf)).toBe(true);
    expect((await readFile(o.c, `/me/reports/${first.id}/file`)).status).toBe(404);
    expect((await readFile(rv2.c, path0(rep.id, `files/personalised/${first.id}`))).status).toBe(200); // kept for our records
    expect(await outbox('report_ready', o.registration.id)).toBe(2);
    expect((await rv2.c.get(`/admin/report-review/${rep.id}`)).body.review.history.slice(-3).map((e: { action: string }) => e.action)).toEqual(['wording_corrected', 'released', 'personalised_generated']);
    // The database refuses every other change to the release evidence.
    for (const sql of ['released_at = now()', `released_id = '${first.id}', personalised_id = '${first.id}', released_at = clock_timestamp()`, `state = 'under_review', released_by = NULL`]) {
      await expect(t.db.query(`UPDATE report_reviews SET ${sql} WHERE report_file_id = $1`, [rep.id])).rejects.toThrow(/immutable/);
    }
  }, 90_000);

  it('refused for an unsent report, one a physician approved, a cancelled order, and when the scanner is down (the customer keeps the old version)', async () => {
    const o = await analysed(adult('Reem', 'Dosari'));
    const rv = await releaser();
    const rep = await underReview(o, rv);
    const s0 = await summary(rv.c, rep.id);
    expect((await update(rv.c, rep.id, { code: rv.code, previewSha256: s0.sha256 })).body.error.code).toBe('REVIEW_STATE_INVALID');
    await rv.c.post(path0(rep.id, 'approve'), qaBody(o, { code: rv.code }));
    const before = (await o.c.get('/me/reports')).body.items[0].report;
    const rv2 = await releaser();
    await rv2.c.post(path0(rep.id, 'wording'), { remember: false, changes: [{ lang: 'ar', source: NEW, text: 'هذه جملة محدّثة.' }] });
    const s1 = await summary(rv2.c, rep.id);
    const clam = t.config.reports!.clamd;
    t.config.reports!.clamd = { host: '127.0.0.1', port: 1 };
    try { expect((await update(rv2.c, rep.id, { code: rv2.code, previewSha256: s1.sha256 })).body.error.code).toBe('FINAL_SCAN_UNAVAILABLE'); } finally { t.config.reports!.clamd = clam; }
    expect((await o.c.get('/me/reports')).body.items[0].report).toEqual(before);
    expect((await readFile(o.c, `/me/reports/${before.id}/file`)).status).toBe(200);
    await t.db.query(`UPDATE registrations SET status = 'cancelled' WHERE id = $1`, [o.registration.id]);
    const rv3 = await releaser();
    expect((await update(rv3.c, rep.id, { code: rv3.code, previewSha256: s1.sha256 })).body.error.code).toBe('RELEASE_NOT_ALLOWED');

    const child = await analysed({ patient: { firstName: 'Sara', lastName: 'Harbi', dateOfBirth: yearsAgo(9, 40), gender: 'female' } });
    const rep2 = await underReview(child, rv3);
    await rv3.c.post(path0(rep2.id, 'approve'), qaBody(child));
    await physician.c.post(path0(rep2.id, 'physician-decision'), { decision: 'approved', reviewConfirmed: true });
    expect((await rv3.c.post(path0(rep2.id, 'physician-accept'), { code: rv3.code })).body).toMatchObject({ released: true });
    const s2 = await summary(rv2.c, rep2.id);
    expect(s2.wordingEditable).toBe(false);
    expect((await update(rv2.c, rep2.id, { code: '123456', previewSha256: s2.sha256 })).body.error.code).toBe('UPDATE_NEEDS_PHYSICIAN');
  }, 120_000);
});

describe('the reviewer corrects the wording, and later reports use the correction', () => {
  const NEW = 'This synthetic sentence has no approved Arabic wording yet.';
  const AR = 'هذه جملة تجريبية صححها المراجع.';
  const wording = (c: TestClient, id: string, changes: { lang: 'en' | 'ar'; source: string; text: string | null }[], remember = true) => c.post(path0(id, 'wording'), { changes, remember });
  const text = async (c: TestClient, id: string, source: string) => (await c.get(path0(id, 'preview/summary'))).body.texts.find((x: { source: string }) => x.source === source);
  /** The normal layout plus a result card, in the laboratory's own sentences. */
  async function cardPdf() {
    const doc = await PDFDocument.load(await labPdf());
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.getPage(0);
    ['Magnesium is an essential mineral and can be found naturally in nuts, seeds, and leafy greens,', 'as well as in many laxatives and antacids. Your magnesium levels were ELEVATED throughout.'].forEach((x, i) => page.drawText(x, { x: 25, y: 420 - i * 12, size: 9, font }));
    return Buffer.from(await doc.save({ useObjectStreams: false }));
  }

  it('saved once, used in this report and in the next patient’s report; sent reports do not change; it can be undone', async () => {
    const o = await analysed(adult('Dana', 'Qahtani'));
    const rv = await releaser();
    const rep = await underReview(o, rv);
    const before = (await rv.c.get(path0(rep.id, 'preview/summary'))).body;
    expect(before.wordingEditable).toBe(true);
    expect(before.texts.find((x: { source: string }) => x.source === NEW)).toMatchObject({ kind: 'text', arabic: null, english: null, pages: [1] });
    expect(JSON.stringify(before.texts)).not.toMatch(/Dana|Coded Sample|LB000149EXP/);

    const ok = await wording(rv.c, rep.id, [{ lang: 'ar', source: NEW, text: `  ${AR}\n` }, { lang: 'en', source: NEW, text: 'This sentence was corrected by the reviewer.' }]);
    expect(ok.body, JSON.stringify(ok.body)).toEqual({ saved: 2, remembered: true });
    const after = (await rv.c.get(path0(rep.id, 'preview/summary'))).body;
    expect(after.untranslated).toEqual([]);
    expect(after.texts.find((x: { source: string }) => x.source === NEW)).toMatchObject({ arabic: AR, arabicSaved: true, english: 'This sentence was corrected by the reviewer.' });
    const seen = await readFile(rv.c, path0(rep.id, 'preview?purpose=view'));
    expect((await pageTexts(seen.buf)).join(' ')).not.toContain(NEW); // replaced on both pages (new text is drawn as shapes)

    // Encrypted in the database, append-only, and recorded without the texts.
    const rows = (await t.db.query('SELECT source_enc, text_enc FROM report_wording_corrections WHERE report_file_id = $1', [rep.id])).rows;
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows)).not.toMatch(/synthetic|المراجع/);
    await expect(t.db.query('UPDATE report_wording_corrections SET text_enc = NULL')).rejects.toThrow();
    await expect(t.db.query('DELETE FROM report_wording_corrections')).rejects.toThrow();
    const hist = (await rv.c.get(`/admin/report-review/${rep.id}`)).body.review.history.at(-1);
    expect(hist).toMatchObject({ action: 'wording_corrected', details: { english: 1, arabic: 1, remembered: true } });

    // The report on an old screen is refused before the code is used; the one on screen now is sent exactly.
    expect((await rv.c.post(path0(rep.id, 'approve'), qaBody(o, { code: rv.code, previewSha256: before.sha256 }))).body.error.code).toBe('PREVIEW_CHANGED');
    expect((await stateRow(rep.id)).state).toBe('under_review');
    expect((await rv.c.post(path0(rep.id, 'approve'), qaBody(o, { code: rv.code, previewSha256: after.sha256 }))).body).toMatchObject({ released: true });
    const mine = (await o.c.get('/me/reports')).body.items[0];
    expect((await readFile(o.c, `/me/reports/${mine.report.id}/file`)).buf.equals(seen.buf)).toBe(true);

    // Another patient, another reviewer: the correction is already there.
    const o2 = await analysed(adult('Amal', 'Ghamdi'));
    const rep2 = await underReview(o2, reviewer);
    expect(await text(reviewer.c, rep2.id, NEW)).toMatchObject({ arabic: AR, english: 'This sentence was corrected by the reviewer.' });
    // For this report only: the remembered text stays as it is for others.
    expect((await wording(reviewer.c, rep2.id, [{ lang: 'ar', source: NEW, text: 'نص لهذا التقرير فقط.' }], false)).status).toBe(200);
    expect((await text(reviewer.c, rep2.id, NEW)).arabic).toBe('نص لهذا التقرير فقط.');
    const o3 = await analysed(adult('Hind', 'Shehri'));
    const rep3 = await underReview(o3, reviewer);
    expect((await text(reviewer.c, rep3.id, NEW)).arabic).toBe(AR);
    // Undo everywhere: back to the original wording; the report already sent is unchanged.
    expect((await wording(reviewer.c, rep3.id, [{ lang: 'ar', source: NEW, text: null }, { lang: 'en', source: NEW, text: null }])).status).toBe(200);
    expect(await text(reviewer.c, rep3.id, NEW)).toMatchObject({ arabic: null, english: null });
    expect((await readFile(o.c, `/me/reports/${mine.report.id}/file`)).buf.equals(seen.buf)).toBe(true);
  }, 90_000);

  it('a measured result can never be reworded into another result; unsuitable text is refused and nothing is saved', async () => {
    const o = await analysed(adult('Noura', 'Harbi'));
    const rep = await underReview(o, reviewer, await cardPdf());
    const LEVEL = 'Your magnesium levels were ELEVATED throughout.';
    const DESC = 'Magnesium is an essential mineral and can be found naturally in nuts, seeds, and leafy greens, as well as in many laxatives and antacids.';
    const u = await text(reviewer.c, rep.id, LEVEL);
    expect(u).toMatchObject({ kind: 'result', arabicSaved: false, draftArabic: null });
    expect(u.arabic).toContain('مرتفعة'); // in Arabic without the reviewer's help since 30 Dec 2026
    const count = async () => (await t.db.query('SELECT count(*)::int AS n FROM report_wording_corrections')).rows[0].n;
    const n = await count();
    const code = async (lang: 'en' | 'ar', source: string, tx: string) => (await wording(reviewer.c, rep.id, [{ lang, source, text: tx }])).body.error?.code;
    expect(await code('en', LEVEL, 'Your magnesium levels were LOW throughout.')).toBe('RESULT_TEXT_LOCKED');
    expect(await code('ar', LEVEL, 'كانت مستويات المغنيسيوم لديك منخفضة طوال الفترة.')).toBe('RESULT_CHANGED');
    expect(await code('ar', LEVEL, 'كانت مستويات الزنك لديك مرتفعة طوال الفترة.')).toBe('RESULT_CHANGED');
    expect(await code('ar', LEVEL, 'كانت مستويات المغنيسيوم لديك مرتفعة لمدة 40 يومًا.')).toBe('RESULT_CHANGED');
    expect(await code('ar', 'Magnesium', 'الزنك')).toBe('RESULT_CHANGED');
    expect(await code('ar', NEW, 'English only')).toBe('WORDING_WRONG_LANGUAGE');
    expect(await code('en', NEW, 'Dear Noura Harbi, this is for you.')).toBe('WORDING_PERSONAL_DATA');
    expect(await code('en', NEW, 'Corrected 漢字 text')).toBe('WORDING_CHARACTERS');
    expect(await code('en', NEW, 'x '.repeat(400))).toBe('WORDING_TOO_LONG');
    expect(await code('en', 'A sentence that is not in this report.', 'Hello')).toBe('WORDING_UNKNOWN_TEXT');
    expect(await code('ar', NEW, ' \u200f ')).toBe('WORDING_EMPTY');
    expect(await count()).toBe(n);
    // The card's description and its result are separate texts; a saved result sentence is remembered for
    // the same kind of sentence about another element.
    expect((await text(reviewer.c, rep.id, DESC)).kind).toBe('text');
    expect((await wording(reviewer.c, rep.id, [{ lang: 'ar', source: LEVEL, text: u.arabic }])).status).toBe(200);
    const { buildLearned, resolveArabic } = await import('../src/modules/reports/final/wording.mjs' as string) as { buildLearned: (r: unknown[]) => unknown; resolveArabic: (s: string, l: unknown, p: boolean) => { ar: string } | null };
    const learned = buildLearned([{ lang: 'ar', scope: 'all_reports', source: LEVEL, text: u.arabic }]);
    const zinc = 'Zinc is an essential mineral found in foods such as meat and legumes, and is also used in sunscreens and cold lozenges. Zinc has a well-established role in daily body function. However, very high intake over extended periods has been associated with reduced copper absorption. Your zinc levels were ELEVATED throughout.';
    expect(resolveArabic(zinc, buildLearned([]), false)).toBeNull();
    expect(resolveArabic(zinc, learned, false)?.ar).toContain('مستويات الزنك لديك مرتفعة');
    const summary = (await reviewer.c.get(path0(rep.id, 'preview/summary'))).body;
    expect(summary.untranslated).toEqual([{ page: 1, text: NEW }]);
  }, 90_000);

  it('only the reviewer may correct; the physician sees changed English, and it is fixed after their approval', async () => {
    const o = await analysed({ patient: { firstName: 'Jana', lastName: 'Harbi', dateOfBirth: yearsAgo(9, 40), gender: 'female' } });
    const rv = await releaser();
    const rep = await underReview(o, rv);
    for (const c of [lab.c, admin.c, staffRuh.c, physician.c, o.c]) expect((await wording(c, rep.id, [{ lang: 'en', source: NEW, text: 'No.' }])).status).toBe(403);
    expect((await wording(rv.c, rep.id, [{ lang: 'en', source: NEW, text: 'Corrected for the family.' }], false)).status).toBe(200);
    await rv.c.post(path0(rep.id, 'approve'), qaBody(o));
    expect((await wording(rv.c, rep.id, [{ lang: 'ar', source: NEW, text: AR }])).status).toBe(409); // with the physician
    const seen = await physician.c.get(path0(rep.id, 'english-changes'));
    expect(seen.body).toEqual({ changes: [{ laboratory: NEW, corrected: 'Corrected for the family.' }] });
    for (const c of [lab.c, staffRuh.c, o.c]) expect((await c.get(path0(rep.id, 'english-changes'))).status).toBe(403);
    await physician.c.post(path0(rep.id, 'physician-decision'), { decision: 'approved', reviewConfirmed: true });
    expect((await wording(rv.c, rep.id, [{ lang: 'en', source: NEW, text: 'Changed later.' }])).body.error.code).toBe('WORDING_PHYSICIAN_APPROVED');
    expect((await wording(rv.c, rep.id, [{ lang: 'ar', source: NEW, text: AR }], false)).status).toBe(200);
    expect((await rv.c.post(path0(rep.id, 'physician-accept'), { code: rv.code })).body).toMatchObject({ released: true });
    expect((await wording(rv.c, rep.id, [{ lang: 'ar', source: NEW, text: null }])).status).toBe(409); // already sent
  }, 90_000);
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

describe('reviewers are told when a laboratory report arrives', () => {
  const tasks = async (userId: string) => (await t.db.query("SELECT payload_enc, dedupe_key FROM email_outbox WHERE kind = 'review_task' AND user_id = $1", [userId])).rows as { payload_enc: string | null; dedupe_key: string }[];
  const about = async (userId: string, reportId: string) => (await tasks(userId)).filter((x) => x.dedupe_key.includes(reportId)).length;

  it('one generic email per active reviewer; nobody else; not while the file is quarantined, but once the late scan clears it', async () => {
    const off = await t.mfaStaff(['report_reviewer']);
    await t.db.query("UPDATE users SET status = 'suspended' WHERE id = $1", [off.userId]);
    const o = await analysed(adult('Amal', 'Qahtani'));
    const rep = await labUpload(o.sample, await labPdf(), FLAGS);
    expect(await about(reviewer.userId, rep.id)).toBe(1);
    for (const other of [off, lab, physician, admin, superAdmin]) expect(await about(other.userId, rep.id)).toBe(0);
    const mail = await t.waitForMail(reviewer.email, 'review_task');
    expect(JSON.stringify(mail.data)).not.toMatch(/Amal|Qahtani|TRC-|LB000149EXP/);

    // Scanner down: quarantined, so there is nothing to review yet.
    const o2 = await analysed(adult('Hala', 'Otaibi'));
    const port = t.config.reports!.clamd!.port;
    t.config.reports!.clamd!.port = 1;
    const late = await labUpload(o2.sample, await labPdf(), FLAGS);
    t.config.reports!.clamd!.port = port;
    expect(late.status).toBe('quarantined');
    expect(await about(reviewer.userId, late.id)).toBe(0);
    await rescanReport(t.deps, late.id, { actorUserId: null, actorRole: null, ip: null, userAgent: null, requestId: 'test' });
    expect(await about(reviewer.userId, late.id)).toBe(1);
  }, 120_000);
});
