/// <reference lib="dom" />
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import pg from 'pg';
import type { Config } from '../../src/config.ts';
import { createStaffAccount } from '../../src/modules/accounts/accounts.service.ts';
import { MemoryMailer } from '../../src/modules/mail/mailer.ts';
import type { RoleKey } from '../../src/modules/rbac/catalogue.ts';
import { linkTestKit } from '../helpers/kits.ts';
import { toLab } from '../helpers/mena.ts';
import { decodeQrPng } from '../helpers/registration.ts';
import type { TestClient, TestEnv } from '../helpers/test-app.ts';
import { latestMailFile, PASSWORD, signUpAndSignIn, uniqueEmail } from './helpers.ts';

// The reviewer's whole journey on the real local stack, nothing simulated between browser, API and database: the
// laboratory uploads, the reviewer finds the report, corrects its text and confirms, the customer is emailed and opens it,
// and the next report starts with the saved corrections. Accounts sign in with a password (two-step is optional).
// E2E_LAB_SAMPLE=<path> runs it with a laboratory PDF from outside the repository instead of the synthetic one.
const SAMPLE = process.env.E2E_LAB_SAMPLE;
const SENTENCE = 'This synthetic sentence has no approved Arabic wording yet.';
const ARABIC = 'هذه جملة تجريبية صححها المراجع.';
const ip = () => { const b = randomBytes(3); return `10.${b[0]}.${b[1]}.${b[2]}`; };
const env = () => JSON.parse(readFileSync('test-results/e2e-env.json', 'utf8')) as { databaseUrl: string; tokenHmacKey: string; dataEncryptionKey: string; appOrigin: string };
const local = () => env().appOrigin.replace('localhost', '127.0.0.1'); // the stack listens on IPv4 only

/** A signed-in API client for the steps before the laboratory (covered in the browser by tracking-custody.spec.ts). */
class Api {
  cookie = ''; csrf = ''; ip = ip();
  async request(method: string, path: string, body?: unknown) {
    const origin = env().appOrigin;
    const res = await fetch(`${local()}/api/v1${path}`, { method, headers: { origin, 'x-forwarded-for': this.ip, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(this.cookie ? { cookie: this.cookie } : {}), ...(this.csrf ? { 'x-csrf-token': this.csrf } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0]!;
    const json = (await res.json().catch(() => null)) as any;
    if (json?.csrfToken) this.csrf = json.csrfToken;
    return { status: res.status, body: json, headers: res.headers };
  }
  get(path: string) { return this.request('GET', path); }
  post(path: string, body: unknown = {}) { return this.request('POST', path, body); }
}

async function account(db: pg.Pool, roles: RoleKey[]) {
  const e = env();
  const config = { env: 'development', appOrigin: e.appOrigin, tokenHmacKey: Buffer.from(e.tokenHmacKey, 'base64'), dataEncryptionKey: Buffer.from(e.dataEncryptionKey, 'base64') } as Config;
  const email = uniqueEmail(roles[0]!.replace('_', ''));
  const { userId, setupLink } = await createStaffAccount({ config, db, mailer: new MemoryMailer() }, { email, roles, locale: 'en', meta: { actorUserId: null, actorRole: 'system_cli', ip: null, userAgent: 'e2e', requestId: null } });
  const c = new Api();
  expect((await c.post('/auth/account-setup', { token: /#token=([A-Za-z0-9_-]+)/.exec(setupLink)![1], password: PASSWORD })).status).toBe(200);
  return { c, email, userId };
}
const signedInApi = async (db: pg.Pool, roles: RoleKey[]) => { const a = await account(db, roles); expect((await a.c.post('/auth/sign-in', { email: a.email, password: PASSWORD })).status).toBe(200); return a; };

/** Signs in on the real sign-in page. */
async function signInPage(browser: Browser, email: string, path: string) {
  const ctx = await browser.newContext();
  await ctx.setExtraHTTPHeaders({ 'x-forwarded-for': ip() });
  const page = await ctx.newPage();
  await page.goto(path);
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.locator('form').getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((u) => !u.pathname.includes('sign-in'));
  return { ctx, page };
}

async function labPdf(): Promise<Buffer> {
  if (SAMPLE) return readFileSync(SAMPLE);
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  const put = (text: string, x: number, y: number, size = 9) => page.drawText(text, { x, y, size, font });
  put('NAME', 25, 700); put('Coded Sample', 25, 688); put('TEST ID', 200, 700); put('LB000149EXP', 200, 688);
  put('Hair Analysis', 25, 640, 24); put('Magnesium', 25, 600, 16); put(SENTENCE, 25, 500);
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}

async function setUp(db: pg.Pool) {
  const staff = await signedInApi(db, ['collection_staff']);
  await db.query(`INSERT INTO staff_branch_assignments (user_id, branch_id) SELECT $1, id FROM collection_branches WHERE code = 'DEV-RUH-01'`, [staff.userId]);
  const lab = await account(db, ['lab_operator']);
  await db.query(`INSERT INTO staff_lab_assignments (user_id, laboratory_id) SELECT $1, id FROM laboratories WHERE code = 'DEV-LAB-01'`, [lab.userId]);
  const reviewer = await account(db, ['report_reviewer']);
  // The API helpers of the server tests, pointed at the running stack.
  const t = { db, mfaStaff: async (roles: RoleKey[]) => signedInApi(db, roles),
    app: { request: (p: string, init: { headers: Record<string, string> }) => fetch(`${local()}${p}`, { ...init, headers: { ...init.headers, origin: env().appOrigin } }) } } as unknown as TestEnv;
  return { t, staff, lab, reviewer };
}

/** A customer (browser) whose synthetic sample is at the laboratory, received and in analysis. */
async function orderAtLab(browser: Browser, s: Awaited<ReturnType<typeof setUp>>, firstName: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const email = uniqueEmail('cust');
  await signUpAndSignIn(page, 'en', email);
  const regId = await page.evaluate(async (fn) => {
    const me = await (await fetch('/api/v1/auth/me')).json();
    const form = await (await fetch('/api/v1/me/registration-form?locale=en')).json();
    const res = await fetch('/api/v1/me/registrations', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': me.csrfToken, 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({ relationship: 'self', patient: { firstName: fn, lastName: 'Alqahtani', dateOfBirth: '1990-02-14', gender: 'female' }, contact: { fullName: `${fn} Alqahtani`, phone: '0551234500' },
        branchId: form.branches.find((b: { code: string }) => b.code === 'DEV-RUH-01').id,
        consentDocumentIds: form.consents.filter((c: { type: string }) => c.type !== 'guardian_authorization').map((c: { id: string }) => c.id) }) });
    return (await res.json()).registration.id as string;
  }, firstName);
  const qr = decodeQrPng(Buffer.from(await (await page.request.get(`/api/v1/me/registrations/${regId}/qr.png`)).body()))!;
  const sc = s.staff.c as unknown as TestClient;
  const branchId = (await s.t.db.query(`SELECT id FROM collection_branches WHERE code = 'DEV-RUH-01'`)).rows[0]!.id;
  const session = `/staff/collection-sessions/${(await sc.post('/staff/qr/validate', { code: qr, branchId })).body.collectionSessionId}`;
  const kit = await linkTestKit(s.t, sc, session.split('/').at(-1)!);
  const ready = (await sc.post(`${session}/identity/dev`, { outcome: 'verified' })).body;
  expect((await sc.post(`${session}/collect`, { instructionsId: ready.collectionInstructions.id, checklist: ready.collectionInstructions.checklist.map((i: { id: string }) => i.id) })).status).toBeLessThan(300);
  for (const [action, expectedStatus, extra] of [['package', 'collected', {}], ['ready_for_dispatch', 'packaged', { condition: 'intact' }]] as const) {
    expect((await sc.post('/staff/samples/action', { code: kit.qr, action, expectedStatus, idempotencyKey: randomUUID(), ...extra })).status).toBe(200);
  }
  await toLab(s.t, sc, kit.qr, { laboratoryId: (await s.t.db.query(`SELECT id FROM laboratories WHERE code = 'DEV-LAB-01'`)).rows[0]!.id });
  return { ctx, page, email, kitId: kit.kitId };
}

/** Laboratory (browser): receipt, analysis and the PDF upload. */
async function labUploads(page: Page, kitId: string, pdf: Buffer) {
  await page.goto(`/sa/en/lab/scan/?sample=${encodeURIComponent(kitId)}`);
  const receipt = page.locator('form').filter({ has: page.getByRole('heading', { name: 'Receipt' }) });
  await receipt.getByLabel('Intact', { exact: true }).check();
  await receipt.getByRole('checkbox').check();
  await receipt.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByText('Recorded: Received by laboratory.')).toBeVisible();
  for (const label of ['Start analysis', 'Complete analysis']) {
    const f = page.locator('form').filter({ has: page.getByRole('button', { name: label }) });
    await f.getByRole('checkbox').check();
    await f.getByRole('button', { name: label }).click();
    await expect(page.getByRole('button', { name: label })).toHaveCount(0);
  }
  const up = page.locator('form').filter({ has: page.getByRole('heading', { name: 'Upload the completed report (PDF)' }) });
  await up.getByLabel('Confirm Kit ID').fill(kitId);
  await up.getByLabel('Laboratory test ID').fill('LB000149EXP');
  await up.getByLabel('Report date').fill(new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10));
  await up.getByRole('group', { name: /physician review/ }).getByLabel('No').check();
  await up.getByRole('group', { name: /toxic element/ }).getByLabel('No').check();
  await up.getByLabel('PDF file').setInputFiles({ name: 'coded-report-LB000149EXP.pdf', mimeType: 'application/pdf', buffer: pdf });
  await up.getByRole('button', { name: 'Upload report' }).click();
  await expect(page.getByText(/Report version 1 received:/)).toBeVisible({ timeout: 40_000 });
}

/** Opens the pdf viewer from a button, waits for the first page, closes it again. */
async function viewReport(page: Page, shot: string) {
  const viewer = page.locator('dialog.p-pdfv');
  await expect(viewer).toBeVisible();
  await expect(viewer.locator('canvas').first()).toBeVisible({ timeout: 40_000 });
  await expect(viewer.locator('.p-pdfv__status')).toBeHidden({ timeout: 40_000 }); // the page is really drawn
  await page.screenshot({ path: `test-results/${shot}.png` });
  await page.keyboard.press('Escape');
  await expect(viewer).toBeHidden();
}

test('reviewer end to end: laboratory upload → text corrections → one confirmation → customer opens the report → the next report reuses the corrections', async ({ browser }) => {
  test.setTimeout(300_000);
  const db = new pg.Pool({ connectionString: env().databaseUrl, max: 3 });
  const problems: string[] = [];
  try {
    const s = await setUp(db);
    const pdf = await labPdf();
    const [first, second] = [await orderAtLab(browser, s, 'Danah'), await orderAtLab(browser, s, 'Reem')];
    const lab = await signInPage(browser, s.lab.email, '/sa/en/lab/sign-in/');
    await labUploads(lab.page, first.kitId, pdf);

    // The customer sees nothing before the reviewer's confirmation.
    await first.page.goto('/sa/en/account/reports/');
    await expect(first.page.getByText('Danah Alqahtani')).toBeVisible();
    await expect(first.page.getByRole('button', { name: 'View' })).toHaveCount(0);

    // The reviewer is told by email, signs in and finds the report on the first page they see.
    await latestMailFile(s.reviewer.email, 'review_task', '.txt');
    const rev = await signInPage(browser, s.reviewer.email, '/sa/en/admin/sign-in/');
    const page = rev.page;
    page.on('pageerror', (e) => problems.push(e.message));
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: 'test-results/journey-1-landing.png', fullPage: true });
    if (!page.url().includes('report-review')) await page.getByRole('link', { name: /report review/i }).first().click();
    const openLink = page.locator('tr', { hasText: first.kitId }).getByRole('link');
    await openLink.scrollIntoViewIfNeeded();
    await expect(page.locator('.p-table-wrap, table').first()).toBeVisible();
    expect(await openLink.evaluate((a) => { const r = a.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === a; })).toBe(true); // not cut off
    await openLink.click();
    await page.getByRole('button', { name: 'Start QA review' }).click();
    await page.getByRole('button', { name: 'Open & edit report' }).click({ timeout: 40_000 });
    const viewer = page.locator('dialog.p-pdfv');
    await expect(viewer.locator('.p-pdfv__status')).toBeHidden({ timeout: 40_000 });
    const next = viewer.getByRole('button', { name: /Next text without Arabic/ });
    // Since 30 Dec 2026 the laboratory's known sentences are already in Arabic; only unknown ones are left to the reviewer.
    if (process.env.E2E_LAB_SAMPLE) {
      await expect(next).toBeHidden();
      // The page itself is edited: page 23 of the report, the cadmium description.
      await viewer.getByRole('button', { name: 'Go to Arabic pages' }).click();
      for (let n = 16; n < 23; n++) { await expect(viewer.getByText(`Page ${n} of 29`)).toBeVisible(); await viewer.getByRole('button', { name: 'Next page' }).click(); }
      await expect(viewer.getByText('Page 23 of 29')).toBeVisible();
      const cadmium = viewer.getByRole('textbox', { name: /^Arabic text: Cadmium is a toxic heavy metal/ });
      await cadmium.click();
      await page.keyboard.press('Control+End');
      await page.keyboard.type(' جملة أضافها المراجع.');
      await page.screenshot({ path: 'test-results/journey-2-editing.png' });
    } else {
      await next.click();
      await expect(viewer.locator('[contenteditable]:focus')).toBeVisible(); // the page with that text is drawn
      await page.keyboard.type(ARABIC);
    }
    await viewer.getByRole('button', { name: 'Save text changes (1)' }).click();
    await expect(viewer.getByText('Saved: 1.')).toBeVisible({ timeout: 40_000 });
    await expect(next).toBeHidden();
    await page.screenshot({ path: 'test-results/journey-3-saved.png' });
    await viewReport(page, 'journey-4-preview');

    const confirm = async (kitId: string) => {
      await page.getByRole('textbox', { name: /Kit ID/ }).first().fill(kitId);
      await page.getByLabel('I have checked that this report belongs to this patient, order and sample.').check();
      const privacy = page.getByLabel(/privacy/i);
      if (await privacy.count()) await privacy.first().check();
      await page.locator('[data-step-up=password]').first().fill(PASSWORD);
      await page.getByRole('button', { name: 'Confirm QA & Send Report to Customer' }).click();
      await expect(page.getByText('Report released. The customer has been notified.')).toBeVisible({ timeout: 40_000 });
    };
    await confirm(first.kitId);
    await page.screenshot({ path: 'test-results/journey-5-sent.png', fullPage: true });

    // The customer is emailed and opens the report.
    await latestMailFile(first.email, 'report_ready', '.txt');
    await first.page.reload();
    await first.page.getByRole('button', { name: 'View' }).click();
    await viewReport(first.page, 'journey-6-customer');
    const [download] = await Promise.all([first.page.waitForEvent('download'), first.page.getByRole('button', { name: 'Download' }).click()]);
    const file = await PDFDocument.load(readFileSync((await download.path())!));
    expect(file.getPageCount()).toBe(1 + 2 * (await PDFDocument.load(pdf)).getPageCount()); // cover + English + Arabic
    await first.page.screenshot({ path: 'test-results/journey-7-customer-reports.png', fullPage: true });

    // The same sentences in the next report need no work, and the other customer still sees nothing.
    await second.page.goto('/sa/en/account/reports/');
    await expect(second.page.getByRole('button', { name: 'View' })).toHaveCount(0);
    await labUploads(lab.page, second.kitId, pdf);
    await page.goto('/sa/en/admin/report-review/');
    await page.locator('tr', { hasText: second.kitId }).getByRole('link').click();
    await page.getByRole('button', { name: 'Start QA review' }).click();
    await expect(page.getByRole('button', { name: 'Open & edit report' })).toBeVisible({ timeout: 40_000 });
    await expect(page.getByText('no approved Arabic wording yet')).toHaveCount(0);
    await confirm(second.kitId);
    await second.page.reload();
    await expect(second.page.getByRole('button', { name: 'View' })).toBeVisible();
    expect(problems).toEqual([]);
    for (const c of [first, second, lab, rev]) await c.ctx.close();
  } finally {
    await db.end();
  }
});
