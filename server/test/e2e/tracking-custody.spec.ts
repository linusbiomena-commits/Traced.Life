/// <reference lib="dom" />
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { Secret, TOTP } from 'otpauth';
import pg from 'pg';
import type { Config } from '../../src/config.ts';
import { createStaffAccount } from '../../src/modules/accounts/accounts.service.ts';
import { MemoryMailer } from '../../src/modules/mail/mailer.ts';
import type { RoleKey } from '../../src/modules/rbac/catalogue.ts';
import { decodeQrPng } from '../helpers/registration.ts';
import { makePdf } from '../helpers/pdf.ts';
import { kitLabelContent, kitLabelLayoutOptions, type KitLabelLayoutId, type KitLabelResolution } from '../../src/modules/identifiers/label-pdf.ts';
import { cameraPage, tubeLabelVideo } from './fake-camera.ts';
import { noHorizontalScroll, PASSWORD, signUpAndSignIn, uniqueEmail } from './helpers.ts';
import { saveScreenshot } from './redact-qr.ts';

// File name sorts after staff.spec.ts on purpose: Edge shares one fake camera device per browser
// process, and a page that opened it earlier can leave later camera tests reading a stale video.
// End to end (D10 final, 1 Dec 2026: the permanent kit QR is the only physical tracking code; no Sample ID):
// registration → kit linked → collection → packaging → dispatch → laboratory receipt (simulated camera on the real
// kit QR) → analysis → report → customer timeline; plus rejection and recollection with a NEW kit.
const SHOTS = path.resolve('docs/phase-6/screenshots');
mkdirSync(SHOTS, { recursive: true });
const shot = async (page: Page, name: string) => {
  await page.evaluate(() => window.scrollTo(0, 0));
  await saveScreenshot(page, path.join(SHOTS, `${name}.png`)); // retries + QR redaction
};
const ip = () => { const b = randomBytes(3); return `10.${b[0]}.${b[1]}.${b[2]}`; };
const totp = (secret: string) => new TOTP({ algorithm: 'SHA1', digits: 6, period: 30, secret: Secret.fromBase32(secret) }).generate();

async function invite(roles: RoleKey[], name: string, branchCodes: string[] = []) {
  const env = JSON.parse(readFileSync('test-results/e2e-env.json', 'utf8'));
  const db = new pg.Pool({ connectionString: env.databaseUrl, max: 2 });
  try {
    const config = { env: 'development', appOrigin: env.appOrigin, tokenHmacKey: Buffer.from(env.tokenHmacKey, 'base64'), dataEncryptionKey: Buffer.from(env.dataEncryptionKey, 'base64') } as Config;
    const email = uniqueEmail(roles[0]!.replace('_', ''));
    const { userId, setupLink } = await createStaffAccount({ config, db, mailer: new MemoryMailer() }, { email, roles, locale: 'en', meta: { actorUserId: null, actorRole: 'system_cli', ip: null, userAgent: 'e2e', requestId: null } });
    await db.query('UPDATE users SET full_name = $2 WHERE id = $1', [userId, name]);
    for (const code of branchCodes) await db.query('INSERT INTO staff_branch_assignments (user_id, branch_id) SELECT $1, id FROM collection_branches WHERE code = $2', [userId, code]);
    // K1: laboratory operators see only samples routed to their laboratory (synthetic DEV-LAB-01).
    if (roles.includes('lab_operator')) await db.query(`INSERT INTO staff_lab_assignments (user_id, laboratory_id) SELECT $1, id FROM laboratories WHERE code = 'DEV-LAB-01'`, [userId]);
    return { email, token: /#token=([A-Za-z0-9_-]+)/.exec(setupLink)![1]! };
  } finally {
    await db.end();
  }
}

/** Signed-in browser context for a staff-side role (MFA enrolled through the API for privileged roles). */
async function signedIn(browser: Browser, roles: RoleKey[], name: string, branches: string[] = [], viewport?: { width: number; height: number }) {
  const { email, token } = await invite(roles, name, branches);
  const ctx = await browser.newContext(viewport ? { viewport, isMobile: true } : {});
  await ctx.setExtraHTTPHeaders({ 'x-forwarded-for': ip() });
  const page = await ctx.newPage();
  await page.addInitScript(() => { (window as unknown as { __printed: number }).__printed = 0; window.print = () => { (window as unknown as { __printed: number }).__printed++; }; });
  await page.goto('/sa/en/staff/sign-in/');
  const secret = await page.evaluate(async ({ token, email, password, mfa }) => {
    const post = (url: string, body: unknown, csrf?: string) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(csrf ? { 'X-CSRF-Token': csrf } : {}) }, body: JSON.stringify(body) });
    await post('/api/v1/auth/account-setup', { token, password });
    const s = await (await post('/api/v1/auth/sign-in', { email, password })).json();
    if (!mfa) return null;
    const setup = await (await post('/api/v1/auth/mfa/setup', {}, s.csrfToken)).json();
    return { secret: setup.secret as string, csrf: s.csrfToken as string };
  }, { token, email, password: PASSWORD, mfa: true }); // enrolled voluntarily (two-step is optional; enrolled accounts must verify)
  if (secret) await page.evaluate(async ({ code, csrf }) => { await fetch('/api/v1/auth/mfa/enable', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: JSON.stringify({ code }) }); }, { code: totp(secret.secret), csrf: secret.csrf });
  return { ctx, page };
}

async function customerRegistration(browser: Browser, firstName: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signUpAndSignIn(page, 'en', uniqueEmail('cust'));
  const reg = await page.evaluate(async (fn) => {
    const me = await (await fetch('/api/v1/auth/me')).json();
    const form = await (await fetch('/api/v1/me/registration-form?locale=en')).json();
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());
    const res = await fetch('/api/v1/me/registrations', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': me.csrfToken, 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({ relationship: 'child', patient: { firstName: fn, lastName: 'Alqahtani', dateOfBirth: `${Number(today.slice(0, 4)) - 7}-02-14`, gender: 'female' },
        contact: { fullName: 'Maha Alqahtani', phone: '0551234500' }, branchId: form.branches.find((b: { code: string }) => b.code === 'DEV-RUH-01').id, consentDocumentIds: form.consents.map((c: { id: string }) => c.id) }) });
    return (await res.json()).registration as { id: string; trackingId: string };
  }, firstName);
  const png = await page.request.get(`/api/v1/me/registrations/${reg.id}/qr.png`);
  return { ctx, page, reg, qrText: decodeQrPng(Buffer.from(await png.body()))! };
}

/** A permanent kit received at DEV-RUH-01 (admin API: batch → allocate → dispatch; staff API: receive). Returns its QR text and Kit ID. */
async function receivedKit(admin: Page, staff: Page) {
  const kit = await admin.evaluate(async () => {
    const me = await (await fetch('/api/v1/auth/me')).json();
    const post = (url: string, body: unknown) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': me.csrfToken }, body: JSON.stringify(body) }).then((r) => r.json());
    const batch = await post('/api/v1/admin/kits/batches', { quantity: 1, note: 'e2e synthetic kit' });
    const item = (await (await fetch(`/api/v1/admin/kits?batchId=${batch.batchId}`)).json()).items[0] as { id: string; kitId: string };
    const branch = (await (await fetch('/api/v1/admin/branches')).json()).items.find((b: { code: string }) => b.code === 'DEV-RUH-01');
    await post('/api/v1/admin/kits/allocate', { kitIds: [item.id], branchId: branch.id });
    await post('/api/v1/admin/kits/dispatch', { kitIds: [item.id], shipmentRef: 'E2E 000001' });
    return item;
  });
  await staff.evaluate(async (id) => {
    const me = await (await fetch('/api/v1/auth/me')).json();
    await fetch('/api/v1/staff/kits/receive', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': me.csrfToken }, body: JSON.stringify({ kitIds: [id] }) });
  }, kit.id);
  const png = await admin.request.get(`/api/v1/admin/kits/${kit.id}/qr.png`);
  return { id: kit.id, kitId: kit.kitId, qr: decodeQrPng(Buffer.from(await png.body()))! };
}

/** Staff: collect through the existing flow (manual entry of the customer QR), linking the permanent kit first. */
/** Kit ID copy button (29 Dec 2026): it puts exactly the Kit ID on the clipboard. */
async function copiesKitId(page: Page, kitId: string) {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write', 'camera']);
  await page.bringToFront();
  await page.evaluate(() => navigator.clipboard.writeText('something else'));
  const url = page.url();
  await page.getByRole('button', { name: `Copy Kit ID ${kitId}` }).first().click();
  await expect(page.getByRole('status').filter({ hasText: `Kit ID ${kitId} copied` })).toHaveCount(1);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(kitId);
  expect(page.url()).toBe(url); // beside a link: copying never opens it
}

async function collectInBrowser(page: Page, qrText: string, kit: { kitId: string; qr: string }) {
  await page.goto('/sa/en/staff/scan/');
  await page.getByLabel('QR code content').fill(qrText);
  await page.getByRole('button', { name: 'Check code' }).click();
  const partner = page.getByLabel('Partner ID (from the Wareed system)');
  if (!(await partner.inputValue())) await partner.fill(`WRD-E2E-${kit.kitId.slice(-5)}`); // pre-filled at recollection
  await page.getByLabel('Kit QR or Kit ID').fill(kit.qr); // the scanned QR content (USB scanner or paste)
  await page.getByRole('button', { name: 'Link kit' }).click();
  await expect(page.getByText(`Linked: Kit ${kit.kitId} and Partner ID`)).toBeVisible();
  // 8 Dec 2026 (owner): the partner records PHYSICAL KIT RECEIPT (no clinical instructions or hair-collection checklist).
  const receipt = page.locator('[data-card="kit-receipt"]');
  await expect(receipt.getByRole('button', { name: 'Acknowledge kit receipt' })).toBeDisabled();
  await receipt.getByLabel('Intact').check();
  await receipt.getByRole('checkbox', { name: `I physically received kit ${kit.kitId} for order` }).check();
  await page.screenshot({ path: `test-results/kit-receipt/ready-${kit.kitId}.png`, fullPage: true });
  await receipt.getByRole('button', { name: 'Acknowledge kit receipt' }).click();
  await expect(page.getByRole('heading', { name: 'Kit received' })).toBeVisible();
  await page.screenshot({ path: `test-results/kit-receipt/done-${kit.kitId}.png`, fullPage: true });
  await expect(page.getByText('The permanent kit label already on the tube is the sample’s only label.')).toBeVisible();
  await expect(page.getByRole('link', { name: /Print sample label/ })).toHaveCount(0);
  return (await page.locator('strong.p-ltr').last().textContent())!;
}

async function staffAction(page: Page, kitId: string, label: string, extra?: (form: ReturnType<Page['locator']>) => Promise<void>) {
  await page.getByLabel('Kit label content or Kit ID').fill(kitId);
  const scanned = page.waitForResponse((r) => r.url().endsWith('/api/v1/staff/samples/scan'));
  await page.getByRole('button', { name: 'Find sample' }).click();
  await scanned; // the sample card re-renders when the scan returns; fill the fresh form only
  const form = page.locator('form').filter({ has: page.getByRole('button', { name: label }) });
  if (extra) await extra(form);
  await form.getByRole('checkbox').check();
  await form.getByRole('button', { name: label }).click();
  await expect(page.getByText(/^Recorded:/)).toBeVisible();
}

/** Partner Staff: "Mark ready for MENA pickup" (package condition; no courier fields, no dispatch action). */
async function readyForPickup(page: Page, kitId: string) {
  await staffAction(page, kitId, 'Mark ready for MENA pickup', async (form) => {
    await expect(form.getByLabel(/Courier|Tracking|airway/i)).toHaveCount(0);
    await form.getByLabel('Package condition').selectOption('intact');
    await form.getByLabel('Notes (optional)').fill('sealed bag');
  });
  await expect(page.locator('.p-badge').filter({ hasText: 'Ready for MENA pickup' }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: /Dispatch/ })).toHaveCount(0);
}

/**
 * D16: LinusBio MENA picks the kit up at the partner branch (Partner Pickups: branch, scan, condition, confirm), the partner
 * employee acknowledges the handover, then MENA confirms arrival (Kit QR / Kit ID), accepts and ships it to the laboratory.
 */
async function menaInBrowser(browser: Browser, kitId: string, courier: string, awb: string, shotPrefix?: string, partner?: Page) {
  const mena = await signedIn(browser, ['mena_inventory'], 'Mona Mena');
  await mena.page.goto('/sa/en/admin/central-inventory/');
  await expect(mena.page.locator('tr', { hasText: kitId })).toBeVisible(); // ready for MENA pickup (at the partner)
  if (shotPrefix) await shot(mena.page, `${shotPrefix}-mena-awaiting-pickup`);
  await mena.page.goto('/sa/en/admin/central-inventory/pickups/');
  // 7 Dec 2026 (owner): choose the partner (one entry for Wareed), not each branch; its only partner is preselected.
  const partnerSel = mena.page.getByLabel('Partner', { exact: true });
  await expect(partnerSel.locator('option', { hasText: 'DEV-RUH-01' })).toHaveCount(0);
  await expect(partnerSel.locator('option', { hasText: 'WAREED' })).toHaveCount(1);
  await expect(partnerSel).toHaveValue('WAREED');
  const row = mena.page.locator('[data-pickup-queue] tr', { hasText: kitId });
  await expect(row).toBeVisible();
  await expect(row).toContainText('sealed bag');
  await mena.page.getByLabel('Kit label content or Kit ID').fill(kitId); // typed Kit ID / USB scanner input
  await mena.page.getByRole('button', { name: 'Find kit' }).click();
  await expect(mena.page.getByText(`Kit ${kitId} verified and added to the list.`)).toBeVisible();
  await mena.page.getByLabel(`Condition at pickup ${kitId}`).selectOption('intact');
  if (shotPrefix) await shot(mena.page, `${shotPrefix}-mena-pickup-scanned`);
  mena.page.once('dialog', (d) => d.accept());
  await mena.page.getByRole('button', { name: 'Confirm pickup from Partner' }).click();
  await expect(mena.page.getByText(/Pickup recorded for 1 kit\(s\); 0 refused/)).toBeVisible();
  if (shotPrefix) await shot(mena.page, `${shotPrefix}-mena-pickup-confirmed`);
  if (partner) {
    // The partner employee acknowledges the physical handover with their own account (after MENA's confirmation).
    await partner.goto('/sa/en/staff/samples/');
    await partner.getByLabel('Kit label content or Kit ID').fill(kitId);
    const scanned = partner.waitForResponse((r) => r.url().endsWith('/api/v1/staff/samples/scan'));
    await partner.getByRole('button', { name: 'Find sample' }).click();
    await scanned;
    const ack = partner.locator('form[data-ack]');
    await ack.getByRole('checkbox').check();
    await ack.getByRole('button', { name: 'Acknowledge handover' }).click();
    await expect(partner.getByText('Handover acknowledged.')).toBeVisible();
    if (shotPrefix) await shot(partner, `${shotPrefix}-partner-handover-acknowledged`);
  }
  await mena.page.goto('/sa/en/admin/central-inventory/receive/');
  const find = async () => {
    await mena.page.getByLabel('Kit label content or Kit ID').fill(kitId);
    const scanned = mena.page.waitForResponse((r) => r.url().endsWith('/api/v1/admin/mena/scan'));
    await mena.page.getByRole('button', { name: 'Find kit' }).click();
    await scanned;
  };
  await find();
  const rec = mena.page.locator('form[data-action="receive_at_mena"]');
  await rec.getByLabel('Package condition').selectOption('intact');
  await rec.getByRole('button', { name: 'Confirm arrival at MENA Central Inventory' }).click();
  await expect(mena.page.getByText(/^Recorded:/)).toBeVisible();
  if (shotPrefix) await shot(mena.page, `${shotPrefix}-mena-received`);
  await mena.page.locator('form[data-action="accept_for_shipment"]').getByRole('button', { name: 'Accept for shipment preparation' }).click();
  await expect(mena.page.getByText(/Ready for international shipment/).first()).toBeVisible();
  await mena.page.goto('/sa/en/admin/shipments/');
  await mena.page.getByRole('checkbox', { name: kitId }).check();
  const lab = mena.page.getByLabel('Destination laboratory');
  await expect(lab.locator('option')).not.toHaveCount(1);
  await lab.selectOption({ index: 1 });
  await mena.page.getByLabel('Courier company').fill(courier);
  await mena.page.getByLabel('Tracking number / airway bill').fill(awb);
  await mena.page.getByRole('button', { name: 'Prepare shipment' }).click();
  await expect(mena.page.getByText(/Shipment prepared with 1 kit/)).toBeVisible();
  if (shotPrefix) await shot(mena.page, `${shotPrefix}-mena-shipment-prepared`);
  await mena.page.getByRole('button', { name: 'Dispatch to Laboratory' }).first().click();
  await mena.page.getByRole('button', { name: 'Dispatch now' }).click(); // in-page confirmation (no browser dialog)
  await expect(mena.page.locator('[data-shipment="dispatched"]').first()).toBeVisible();
  if (shotPrefix) {
    await shot(mena.page, `${shotPrefix}-mena-shipment-dispatched`);
    // Arabic (RTL) views of the same pages.
    for (const [path, name] of [['/sa/ar/admin/central-inventory/?view=dispatched', 'inventory'], ['/sa/ar/admin/central-inventory/pickups/', 'pickups'], ['/sa/ar/admin/shipments/', 'shipments']] as const) {
      await mena.page.goto(path);
      await expect(mena.page.locator('html')).toHaveAttribute('dir', 'rtl');
      await mena.page.waitForLoadState('networkidle');
      await shot(mena.page, `${shotPrefix}-mena-${name}-ar`);
    }
    await mena.page.goto(`/sa/ar/admin/central-inventory/receive/#${encodeURIComponent(kitId)}`);
    await expect(mena.page.getByRole('heading', { name: kitId })).toBeVisible();
    await shot(mena.page, `${shotPrefix}-mena-receive-ar`);
  }
  await mena.ctx?.close?.();
}

// Each camera step runs in its own Edge instance (cameraPage); closed after every test.
const cams: { close: () => Promise<void> }[] = [];
const track = <T extends { close: () => Promise<void> }>(c: T): T => { cams.push(c); return c; };
test.afterEach(async () => { await Promise.all(cams.splice(0).map((c) => c.close())); });

test('full chain of custody: kit link → collection → package → dispatch → lab receipt (camera) → analysis → report → customer timeline → admin record', async ({ browser }) => {
  test.setTimeout(240_000); // four roles and the whole journey in one test
  const cust = await customerRegistration(browser, 'Danah');
  const staff = await signedIn(browser, ['collection_staff'], 'Ruba Collector', ['DEV-RUH-01']);
  const admin = await signedIn(browser, ['admin'], 'Custody Admin');
  const kit = await receivedKit(admin.page, staff.page);
  const sampleId = await collectInBrowser(staff.page, cust.qrText, kit); // the Kit ID is the sample's only identifier
  expect(sampleId).toBe(kit.kitId);
  await shot(staff.page, 'b01-collection-confirmed-kit-id');
  const sampleQr = kit.qr; // the permanent kit QR is the only physical tracking code
  expect(sampleQr).toMatch(/#k1_/);

  // Branch custody on the Samples page.
  await staff.page.goto('/sa/en/staff/samples/');
  await staffAction(staff.page, sampleId, 'Confirm packaging');
  // D16: the partner marks the sample ready for MENA pickup (no courier, no dispatch); LinusBio MENA collects it.
  await readyForPickup(staff.page, sampleId);
  await expect(staff.page.getByText('Female')).toBeVisible(); // age/gender only
  await expect(staff.page.getByText('Danah')).toHaveCount(0);
  await shot(staff.page, 'b03-partner-ready-for-mena-pickup');
  await menaInBrowser(browser, sampleId, 'SMSA Express', 'SMSA-0001-TEST', 'b03', staff.page);

  // Laboratory: dashboard shows the expected sample; receipt via the simulated camera.
  const lab = await signedIn(browser, ['lab_operator'], 'Laila Lab');
  await lab.page.goto('/sa/en/lab/');
  await expect(lab.page.getByRole('link', { name: sampleId })).toBeVisible();
  await expect(lab.page.locator('li, tr', { hasText: sampleId }).filter({ hasText: 'SMSA-0001-TEST' }).first()).toBeVisible();
  await shot(lab.page, 'b04-lab-dashboard-incoming');
  await copiesKitId(lab.page, sampleId);
  await cust.page.goto('/sa/en/account/registrations/');
  await copiesKitId(cust.page, sampleId);
  await lab.page.goto('/sa/en/lab/scan/');
  const labCam = track(await cameraPage(lab.page, sampleQr, '/sa/en/lab/scan/')); // the operator holds the sample label up to the camera
  await lab.page.goto('about:blank');
  lab.page = labCam.page;
  await lab.page.getByRole('button', { name: 'Scan with camera' }).click();
  await expect(lab.page.getByRole('heading', { name: sampleId })).toBeVisible({ timeout: 20_000 }); // camera decode (as in the staff tests)
  await expect(lab.page.locator('video')).toBeHidden(); // camera released after the read
  await expect(lab.page.getByText('Danah')).toHaveCount(0);
  await expect(lab.page.getByText('Alqahtani')).toHaveCount(0);
  // Phase 9 D12: the lab sees the age (whole years) and gender; since 24 Dec 2026 (owner) also the full date of birth.
  const labFacts = lab.page.locator('dl.p-dl');
  await expect(labFacts).toContainText('Gender');
  await expect(labFacts).toContainText('Female');
  await expect(labFacts).toContainText('Patient age');
  const birthYear = String(new Date().getUTCFullYear() - 7);
  await expect(labFacts.first()).toContainText('Date of birth');
  await expect(labFacts.first()).toContainText(new RegExp(`14 Feb(ruary)? ${birthYear}`));
  const receipt = lab.page.locator('form').filter({ has: lab.page.getByRole('heading', { name: 'Receipt' }) });
  await receipt.getByLabel('Intact', { exact: true }).check();
  await receipt.getByRole('checkbox').check();
  await shot(lab.page, 'b05-lab-receipt');
  await receipt.getByRole('button', { name: 'Confirm' }).click();
  await expect(lab.page.getByText('Recorded: Received by laboratory.')).toBeVisible();
  for (const label of ['Start analysis', 'Complete analysis']) {
    const f = lab.page.locator('form').filter({ has: lab.page.getByRole('button', { name: label }) });
    await f.getByRole('checkbox').check();
    await f.getByRole('button', { name: label }).click();
    await expect(lab.page.getByText(/^Recorded:/)).toBeVisible();
  }
  // Phase 9 Package 1: upload the completed (synthetic, coded) PDF report.
  const up = lab.page.locator('form').filter({ has: lab.page.getByRole('heading', { name: 'Upload the completed report (PDF)' }) });
  await up.getByLabel('Confirm Kit ID').fill('TRC-SA-99999'); // another Kit ID
  await up.getByLabel('Laboratory test ID').fill('LB000149EXP');
  await up.getByLabel('Report date').fill(new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10));
  await up.getByRole('group', { name: /physician review/ }).getByLabel('No').check();
  await up.getByRole('group', { name: /toxic element/ }).getByLabel('No').check();
  await up.getByLabel('PDF file').setInputFiles({ name: 'coded-report-LB000149EXP.pdf', mimeType: 'application/pdf', buffer: makePdf() });
  await up.getByRole('button', { name: 'Upload report' }).click();
  await expect(up.getByText('The Kit ID you typed does not match this sample.')).toBeVisible(); // wrong Kit ID is refused
  await up.getByLabel('Confirm Kit ID').fill(sampleId);
  await up.getByRole('button', { name: 'Upload report' }).click();
  await expect(lab.page.getByText('Report version 1 received: Validated.')).toBeVisible({ timeout: 30_000 });
  await expect(lab.page.getByText('Current report: version 1 (Validated).')).toBeVisible();
  await expect(lab.page.getByText('Danah')).toHaveCount(0);
  await shot(lab.page, 'b06a-lab-report-uploaded');
  // As in production, only the reviewer's confirmation makes a report available (reviewer-journey.spec.ts).
  await expect(lab.page.getByRole('button', { name: 'Mark report available' })).toHaveCount(0);
  await shot(lab.page, 'b06-lab-report-available');

  // Customer timeline (dates only, no internals).
  await cust.page.goto(`/sa/en/account/registration/?id=${cust.reg.id}`);
  for (const step of ['Registration completed', 'Sample collected', 'Sample sent for shipment preparation', 'Received for shipment preparation', 'Sent to the laboratory', 'Received by the laboratory', 'Analysis in progress', 'Analysis completed']) {
    await expect(cust.page.locator('.p-timeline li').filter({ hasText: step }).first()).toBeVisible();
  }
  await expect(cust.page.getByText('SMSA')).toHaveCount(0);
  await expect(cust.page.getByText('Laila')).toHaveCount(0);
  await shot(cust.page, 'b07-customer-timeline-report-available');

  // Admin: sample list and the full custody record.
  await admin.page.goto(`/sa/en/admin/samples/?q=${encodeURIComponent(sampleId)}`);
  await admin.page.getByRole('button', { name: 'Search' }).click();
  await admin.page.getByRole('link', { name: sampleId }).click();
  await expect(admin.page.getByRole('heading', { name: 'Custody timeline' })).toBeVisible();
  await expect(admin.page.getByText('SMSA-0001-TEST').first()).toBeVisible();
  await expect(admin.page.locator('main')).not.toContainText(`${cust.reg.trackingId}-S01`); // no Sample ID anywhere
  await shot(admin.page, 'b08-admin-sample-record');
  // Phase 9 Package 1: report status for administrators; no way to open the file.
  await admin.page.goto(`/sa/en/admin/lab-reports/?status=validated`);
  await expect(admin.page.getByRole('heading', { name: 'Laboratory reports' })).toBeVisible();
  await expect(admin.page.getByText('Report files cannot be opened or downloaded here.')).toBeVisible();
  await expect(admin.page.locator('table').getByText(sampleId)).toBeVisible();
  await expect(admin.page.locator('tr', { hasText: sampleId }).getByText('Validated')).toBeVisible();
  await expect(admin.page.getByRole('link', { name: /download|open/i })).toHaveCount(0);
  await shot(admin.page, 'b08a-admin-lab-reports');
  for (const c of [cust, staff, lab, admin]) await c.ctx.close();
});

test('rejection and admin-authorised recollection: rejected kit kept, new QR, new permanent kit, same Order ID', async ({ browser }) => {
  test.setTimeout(180_000);
  const cust = await customerRegistration(browser, 'Jana');
  const staff = await signedIn(browser, ['collection_staff'], 'Ruba Collector', ['DEV-RUH-01']);
  const admin = await signedIn(browser, ['admin'], 'Custody Admin');
  const kit1 = await receivedKit(admin.page, staff.page);
  const sampleId = await collectInBrowser(staff.page, cust.qrText, kit1);
  await staff.page.goto('/sa/en/staff/samples/');
  await staffAction(staff.page, sampleId, 'Confirm packaging');
  await readyForPickup(staff.page, sampleId);
  await menaInBrowser(browser, sampleId, 'Aramex', 'ARX-9999-TEST');
  const lab = await signedIn(browser, ['lab_operator'], 'Laila Lab');
  await lab.page.goto(`/sa/en/lab/scan/?sample=${encodeURIComponent(sampleId)}`);
  const receipt = lab.page.locator('form').filter({ has: lab.page.getByRole('heading', { name: 'Receipt' }) });
  await receipt.getByLabel('Damaged', { exact: true }).check();
  await receipt.getByLabel('Reject sample').check();
  await receipt.getByLabel('Rejection reason').selectOption('damaged_packaging');
  await receipt.getByLabel('Remarks').fill('Internal: outer bag torn');
  await receipt.getByRole('checkbox').check();
  await receipt.getByRole('button', { name: 'Confirm' }).click();
  await expect(lab.page.getByText('Recorded: Rejected.')).toBeVisible();
  await shot(lab.page, 'b09-lab-rejected');

  await cust.page.goto(`/sa/en/account/registration/?id=${cust.reg.id}`);
  await expect(cust.page.locator('.p-timeline li').filter({ hasText: 'Issue with the sample' })).toBeVisible();
  await expect(cust.page.getByText('outer bag torn')).toHaveCount(0);

  await admin.page.goto(`/sa/en/admin/samples/?q=${encodeURIComponent(sampleId)}`);
  await admin.page.getByRole('button', { name: 'Search' }).click();
  await admin.page.getByRole('link', { name: sampleId }).click();
  await admin.page.getByText('Authorise recollection', { exact: true }).first().click();
  const form = admin.page.locator('details[open]');
  await form.getByLabel('Reason').fill('Packaging damaged in transit');
  await form.getByRole('checkbox').check();
  await form.getByRole('button', { name: 'Authorise recollection' }).click();
  await expect(admin.page.getByText('Recollection authorised; the customer has been sent a new QR code.')).toBeVisible();
  await shot(admin.page, 'b10-admin-recollection-authorised');

  await cust.page.reload();
  await expect(cust.page.locator('.p-timeline li').filter({ hasText: 'New sample required' })).toBeVisible();
  await shot(cust.page, 'b11-customer-recollection-required');
  const png = await cust.page.request.get(`/api/v1/me/registrations/${cust.reg.id}/qr.png`);
  const newQr = decodeQrPng(Buffer.from(await png.body()))!;
  expect(newQr).not.toBe(cust.qrText);
  const kit2 = await receivedKit(admin.page, staff.page);
  const second = await collectInBrowser(staff.page, newQr, kit2);
  expect(second).toBe(kit2.kitId); // a NEW permanent Kit ID; the Order ID is unchanged
  expect(second).not.toBe(kit1.kitId);
  for (const c of [cust, staff, lab, admin]) await c.ctx.close();
});

test('Arabic laboratory portal (RTL) and mobile staff/lab sample pages fit the screen', async ({ browser }) => {
  const lab = await signedIn(browser, ['lab_operator'], 'مشغل مختبر');
  await lab.page.goto('/sa/ar/lab/');
  await expect(lab.page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(lab.page.getByRole('heading', { name: 'العينات الواردة المتوقعة' })).toBeVisible();
  await shot(lab.page, 'b12-lab-dashboard-ar');
  await lab.ctx.close();
  for (const [roles, pages, name] of [
    [['collection_staff'], ['/sa/en/staff/samples/', '/sa/ar/staff/samples/'], 'b13-mobile-staff-samples'],
    [['lab_operator'], ['/sa/en/lab/', '/sa/en/lab/scan/', '/sa/en/lab/history/', '/sa/ar/lab/scan/'], 'b14-mobile-lab-scan'],
  ] as [RoleKey[], string[], string][]) {
    const m = await signedIn(browser, roles, 'Mobile User', ['DEV-RUH-01'], { width: 375, height: 812 });
    for (const p of pages) {
      await m.page.goto(p);
      await expect(m.page.locator('#page-title')).toBeVisible();
      await m.page.waitForLoadState('networkidle');
      await noHorizontalScroll(m.page);
    }
    await shot(m.page, name);
    await m.ctx.close();
  }
});

test('kit inventory: generate, print labels, allocate, dispatch, partner receipt, admin kit scan (Phase 9 Package 2B)', async ({ browser }) => {
  test.setTimeout(180_000);
  const admin = await signedIn(browser, ['admin'], 'Kit Admin');
  await admin.page.goto('/sa/en/admin/kits/');
  await expect(admin.page.getByRole('heading', { name: 'Kit inventory', level: 1 })).toBeVisible();
  await admin.page.getByLabel('Quantity').fill('3');
  await admin.page.getByRole('button', { name: 'Generate', exact: true }).click();
  const done = admin.page.getByText(/3 kits generated: TRC-SA-\d{5} to TRC-SA-\d{5}\./);
  await expect(done).toBeVisible();
  const [, first] = /generated: (TRC-SA-\d{5})/.exec((await done.textContent()) ?? '')!;
  await shot(admin.page, 'k01-admin-kit-inventory');
  // Labels: KIT marker + Kit ID + QR, nothing personal; the print is recorded.
  await admin.page.getByRole('link', { name: 'Print labels' }).first().click();
  await expect(admin.page.locator('.p-slabel')).toHaveCount(3);
  await expect(admin.page.locator('.p-slabel').first()).toContainText('KIT');
  await expect(admin.page.locator('.p-slabel').first()).toContainText(first!);
  await admin.page.getByRole('button', { name: 'Print label' }).click();
  await expect(admin.page.getByText('3 label print(s) recorded.')).toBeVisible();
  // 7 Dec 2026: QR layouts and printer resolutions for the 45 x 25 mm label (physical test). Default stays "Original".
  const layoutSel = admin.page.getByLabel('QR size and layout (physical test)');
  await expect(layoutSel).toBeHidden(); // 50 x 30 mm: no layout options
  await admin.page.getByLabel('Label size').selectOption('45x25');
  await expect(layoutSel).toBeVisible();
  await expect(layoutSel).toHaveValue('original');
  await expect(admin.page.getByLabel('Printer resolution')).toHaveValue('exact');
  await expect(admin.page.locator('#kit-label-geometry')).toHaveText('QR including the quiet zone: 22.6 mm (module 0.502 mm).');
  await expect(admin.page.locator('.p-slabel__svg')).toHaveCount(0); // the existing layout is untouched
  await layoutSel.selectOption('qr18');
  await admin.page.getByLabel('Printer resolution').selectOption('203');
  await expect(admin.page.locator('#kit-label-geometry')).toHaveText('Printer-aligned QR: 16.9 mm instead of 18 mm (3 printer dots per module at 203 DPI).');
  await expect(admin.page.locator('.p-slabel__svg')).toHaveCount(3);
  await expect.poll(() => admin.page.locator('.p-slabel__svg').first().evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
  expect(await admin.page.locator('.p-slabel--svg').first().evaluate((e) => Math.round(e.getBoundingClientRect().width / (96 / 25.4)))).toBe(45);
  await admin.page.getByLabel('Reason for reprinting').fill('physical QR size test');
  const [download] = await Promise.all([admin.page.waitForEvent('download'), admin.page.getByRole('button', { name: 'Download 3 labels (PDF)' }).click()]);
  expect(download.suggestedFilename()).toBe('TRACED-kit-labels-45x25-qr18-203dpi-3-kits.pdf');
  await layoutSel.selectOption('flagB');
  await admin.page.getByLabel('Printer resolution').selectOption('exact');
  await expect(admin.page.getByText('Tube panel 9 mm, each flag panel 18 mm.', { exact: false })).toBeVisible();
  await shot(admin.page, 'k01b-admin-kit-label-layouts');
  // 9 Dec 2026: 8 mm and 6 mm wrap-around layouts, after 12 mm and before the flag labels.
  expect(await layoutSel.locator('option').allTextContents()).toEqual(['22.6 mm — Original (current default)', '18 mm', '15 mm', '12 mm', '8 mm', '6 mm',
    'Flag A — 15 mm (13 mm tube panel)', 'Flag B — 17 mm (9 mm tube panel)']);
  await layoutSel.selectOption('qr6');
  await expect(admin.page.locator('#kit-label-geometry')).toHaveText('QR including the quiet zone: 6 mm (module 0.133 mm).');
  await expect(admin.page.locator('#kit-label-wrap-hint')).toContainText('printed 3 times around the tube');
  await admin.page.getByLabel('Printer resolution').selectOption('300');
  await expect(admin.page.locator('#kit-label-geometry')).toHaveText('Printer-aligned QR: 3.8 mm instead of 6 mm (1 printer dots per module at 300 DPI).');
  await layoutSel.selectOption('qr8');
  await expect(admin.page.locator('#kit-label-geometry')).toHaveText('Printer-aligned QR: 7.6 mm instead of 8 mm (2 printer dots per module at 300 DPI).');
  await expect.poll(() => admin.page.locator('.p-slabel__svg').first().evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
  await shot(admin.page, 'k01c-admin-kit-label-wrap-8mm');
  await layoutSel.selectOption('qr12');
  await expect(admin.page.locator('#kit-label-wrap-hint')).toBeHidden();
  // Allocate the batch to the synthetic Riyadh branch, then dispatch it.
  await admin.page.goto('/sa/en/admin/kits/');
  await admin.page.getByRole('link', { name: 'Show kits' }).first().click();
  await expect(admin.page.getByRole('link', { name: first! })).toBeVisible();
  await admin.page.getByRole('checkbox', { name: 'Select all kits on this page' }).check();
  const alloc = admin.page.locator('details').filter({ hasText: 'Allocate to a partner branch' });
  const ruh = await alloc.locator('select option', { hasText: 'DEV-RUH-01' }).getAttribute('value');
  await alloc.locator('select').selectOption(ruh!);
  await alloc.getByRole('button', { name: 'Allocate' }).click();
  await expect(admin.page.getByText('Allocated: 3 (already allocated there: 0).')).toBeVisible();
  await admin.page.getByRole('checkbox', { name: 'Select all kits on this page' }).check();
  const disp = admin.page.locator('details').filter({ hasText: 'Dispatch to the partner' });
  await disp.locator('summary').click();
  await disp.getByLabel('Shipment reference').fill('SMSA 777');
  await disp.getByRole('button', { name: 'Dispatch' }).click();
  await expect(admin.page.getByText('Dispatched: 3.')).toBeVisible();
  // Partner staff at that branch receive: one ticked, one typed; a repeat changes nothing.
  const staff = await signedIn(browser, ['collection_staff'], 'Kit Receiver', ['DEV-RUH-01']);
  await staff.page.goto('/sa/en/staff/kits/');
  await expect(staff.page.getByText(`KIT ${first}`)).toBeVisible();
  await staff.page.getByRole('checkbox', { name: first! }).check();
  await staff.page.getByRole('button', { name: 'Confirm receipt of selected kits' }).click();
  await expect(staff.page.getByText('Received: 1 (already received: 0).')).toBeVisible();
  // A scanned / typed kit is looked up first; a kit already received changes nothing.
  await staff.page.getByLabel('Kit label content or Kit ID').fill(first!.toLowerCase());
  await staff.page.getByRole('button', { name: 'Find kit' }).click();
  await expect(staff.page.getByText(`Kit ${first} is already received at your branch. Nothing was changed.`)).toBeVisible();
  await shot(staff.page, 'k03-staff-kit-receipt');
  // Admin scan: full kit record, no order linked yet.
  await admin.page.goto('/sa/en/admin/kit-scan/');
  await admin.page.getByLabel('Kit label content or Kit ID').fill(first!);
  await admin.page.getByRole('button', { name: 'Find kit' }).click();
  await expect(admin.page.getByRole('heading', { name: `KIT ${first}` })).toBeVisible();
  await expect(admin.page.getByText('No customer order is linked to this kit yet.')).toBeVisible();
  await expect(admin.page.locator('table').getByText('Received by partner').first()).toBeVisible();
  await shot(admin.page, 'k04-admin-kit-scan');
  for (const c of [admin, staff]) await c.ctx.close();
});

// Production incident (8 Dec 2026): staff scanned a production Kit QR, the portal showed its Kit ID and "Link kit" then sent
// the DISPLAYED Kit ID text. Production refuses a typed Kit ID up to TRC-SA-00197 (reused pilot range, KIT_QR_SCAN_REQUIRED),
// so every production kit failed. The scanned QR must be what is sent. Checked on the request itself (the local server does
// not apply the production pilot range), in English and Arabic.
test('scanned Kit QR: Link kit sends the scanned QR, not the displayed Kit ID (EN and AR)', async ({ browser }) => {
  const staff = await signedIn(browser, ['collection_staff'], 'Scan Linker', ['DEV-RUH-01']);
  const admin = await signedIn(browser, ['admin'], 'Kit Admin Two');
  for (const locale of ['en', 'ar'] as const) {
    const cust = await customerRegistration(browser, locale === 'en' ? 'Hind' : 'Amal');
    const kit = await receivedKit(admin.page, staff.page);
    const page = staff.page;
    await page.goto(`/sa/${locale}/staff/scan/`);
    const manual = page.locator('form.p-mt-s').filter({ has: page.locator('input.p-input') });
    await manual.locator('input.p-input').fill(cust.qrText); // order QR content (manual entry / USB scanner)
    await manual.locator('button[type=submit]').click();
    const form = page.locator('.p-review-section').filter({ has: page.locator('[data-action="link-kit"]') });
    await expect(form).toBeVisible();
    await form.locator('input').first().fill(`WRD-SCAN-${locale.toUpperCase()}${kit.kitId.slice(-4)}`);
    const kitInput = form.locator('input[placeholder="TRC-SA-00000"]');
    await kitInput.fill(kit.qr);
    await kitInput.press('Enter'); // USB scanner: QR content + Enter → looked up and shown as the Kit ID
    await expect(kitInput).toHaveValue(kit.kitId);
    await expect(form.locator('.p-alert--success')).toContainText(kit.kitId);
    const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/link'));
    await form.locator('[data-action="link-kit"]').click();
    const body = (await sent).postDataJSON() as { code: string };
    expect(body.code).toMatch(/^k[12]_[A-Za-z0-9_-]{43}$/);
    expect(body.code).not.toBe(kit.kitId);
    await expect(page.locator('[data-identifiers]')).toContainText(kit.kitId);
    await expect(page.locator('[data-card="kit-receipt"] [data-action="receive-kit"]')).toBeVisible();
    await cust.ctx.close();
  }
  await staff.ctx.close();
  await admin.ctx.close();
});

// 9 Dec 2026: the 8 mm and 6 mm wrap-around labels, printed (the server's label SVG, rendered flat) and wrapped round the
// 15 mm tube, filmed by the simulated camera, scan in the Partner (EN and AR), Inventory and Laboratory portals at every
// printer resolution. Camera: 24 pixels per mm at the tube (a 640 × 480 frame 27 mm wide: a phone camera held close).
// Scanning only looks the kit up; nothing changes. Checked on the request each portal sends: the kit's own QR token.
const CAMERA_PX_PER_MM = 24;
const LABEL_PX_PER_MM = 40;
async function tubeVideo(admin: Page, kit: { id: string; kitId: string; qr: string }, layout: KitLabelLayoutId, resolution: KitLabelResolution) {
  const svg = await (await admin.request.get(`/api/v1/admin/kits/${kit.id}/label.svg?size=45x25&layout=${layout}&resolution=${resolution}`)).text();
  const page = await admin.context().newPage();
  await page.setViewportSize({ width: 45 * LABEL_PX_PER_MM, height: 25 * LABEL_PX_PER_MM });
  await page.setContent(`<style>html,body{margin:0;background:#fff}</style>${svg.replace('width="45mm" height="25mm"', `width="${45 * LABEL_PX_PER_MM}" height="${25 * LABEL_PX_PER_MM}"`)}`);
  const png = await page.locator('svg').screenshot();
  await page.close();
  // Middle copy of the QR faces the camera (geometry from the same drawing operators as the SVG).
  const { ops } = kitLabelContent({ kitId: kit.kitId, qrText: kit.qr }, '45x25', kitLabelLayoutOptions(layout, resolution));
  const xs = [...ops.matchAll(/^(-?[\d.]+) (-?[\d.]+) ([\d.]+) ([\d.]+) re$/gm)].map((m) => [+m[1]! / (72 / 25.4), +m[3]! / (72 / 25.4)] as const).filter(([x]) => x > 15 && x < 30);
  const centre = (Math.min(...xs.map(([x]) => x)) + Math.max(...xs.map(([x, w]) => x + w))) / 2;
  return { video: tubeLabelVideo(png, LABEL_PX_PER_MM, centre, CAMERA_PX_PER_MM) };
}

test('8 mm and 6 mm wrap-around labels on the 15 mm tube scan in the Partner, Inventory and Laboratory portals', async ({ browser }) => {
  test.setTimeout(300_000);
  const admin = await signedIn(browser, ['admin'], 'Label Admin');
  const staff = await signedIn(browser, ['collection_staff'], 'Tube Scanner', ['DEV-RUH-01']);
  const mena = await signedIn(browser, ['mena_inventory'], 'Tube Inventory');
  const lab = await signedIn(browser, ['lab_operator'], 'Tube Lab');
  await admin.page.goto('/sa/en/admin/');
  const scan = async (from: Page, url: string, video: { video: Buffer }, button: string | RegExp, endpoint: string, token: string) => {
    await from.goto(url);
    const cam = track(await cameraPage(from, video, url));
    const sent = cam.page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(endpoint), { timeout: 30_000 });
    await cam.page.getByRole('button', { name: button }).click();
    expect(((await sent).postDataJSON() as { code: string }).code).toBe(token); // decoded from the curved label
    return cam;
  };
  for (const layout of ['qr8', 'qr6'] as const) {
    const kit = await receivedKit(admin.page, staff.page);
    const token = kit.qr.slice(kit.qr.lastIndexOf('#') + 1);
    // Partner portal (English, exact dimensions): kit receipt lookup.
    let cam = await scan(staff.page, '/sa/en/staff/kits/', await tubeVideo(admin.page, kit, layout, 'exact'), 'Scan with camera', '/staff/kits/receipt-lookup', token);
    await expect(cam.page.getByText(`Kit ${kit.kitId} is already received at your branch. Nothing was changed.`)).toBeVisible();
    await cam.close();
    // Partner portal (Arabic, 300 DPI).
    cam = await scan(staff.page, '/sa/ar/staff/kits/', await tubeVideo(admin.page, kit, layout, '300'), 'المسح بالكاميرا', '/staff/kits/receipt-lookup', token);
    await expect(cam.page.locator('main')).toContainText(kit.kitId);
    await cam.close();
    // Inventory portal (LinusBio MENA central inventory, 203 DPI): arrival scan, read-only.
    cam = await scan(mena.page, '/sa/en/admin/central-inventory/receive/', await tubeVideo(admin.page, kit, layout, '203'), 'Scan with camera', '/admin/mena/scan', token);
    await expect(cam.page.getByText(`Kit ${kit.kitId} has no collected sample (unused kit).`)).toBeVisible();
    await cam.close();
    // Laboratory portal (300 DPI): sample scan, read-only.
    cam = await scan(lab.page, '/sa/en/lab/scan/', await tubeVideo(admin.page, kit, layout, '300'), 'Scan with camera', '/lab/samples/scan', token);
    await cam.close();
  }
  for (const c of [admin, staff, mena, lab]) await c.ctx.close();
});

test('Kit ID copy and paste: copy button, one-click selection, and paste with extra text, in the admin and staff portals', async ({ browser }) => {
  test.setTimeout(120_000);
  const admin = await signedIn(browser, ['admin'], 'Copy Admin');
  const staff = await signedIn(browser, ['collection_staff'], 'Copy Staff', ['DEV-RUH-01']);
  const kit = await receivedKit(admin.page, staff.page);

  // Admin list (the Kit ID is a link): the button copies and does not open the kit.
  await admin.page.goto('/sa/en/admin/kits/');
  await copiesKitId(admin.page, kit.kitId);
  // Paste into the search box: the "KIT" label, spaces and invisible direction marks are removed.
  const search = admin.page.getByPlaceholder('TRC-SA-00001');
  const paste = async (page: Page, text: string) => { await page.evaluate((v) => navigator.clipboard.writeText(v), text); await page.keyboard.press('Control+V'); };
  await search.click();
  await paste(admin.page, `  \u200EKIT ${kit.kitId}\u200F\n`);
  await expect(search).toHaveValue(kit.kitId);
  // Any other text is pasted unchanged (an Order ID is not a Kit ID).
  await search.fill('');
  await paste(admin.page, 'TRC-SA-12/26-00006');
  await expect(search).toHaveValue('TRC-SA-12/26-00006');

  // Kit page: one click on the Kit ID selects all of it, and Ctrl+C copies it.
  await admin.page.goto(`/sa/en/admin/kit/?id=${kit.id}`);
  await admin.page.locator('dd .p-kitid-text', { hasText: kit.kitId }).first().click();
  await admin.page.keyboard.press('Control+C');
  expect((await admin.page.evaluate(() => navigator.clipboard.readText())).trim()).toBe(kit.kitId);
  await saveScreenshot(admin.page, 'test-results/kit-copy-admin.png');

  // Staff: copied from the kit list, pasted into the scanner box, and found.
  await staff.page.goto('/sa/en/staff/kits/');
  await copiesKitId(staff.page, kit.kitId);
  const box = staff.page.getByLabel('Kit label content or Kit ID');
  await box.click();
  await staff.page.keyboard.press('Control+V');
  await expect(box).toHaveValue(kit.kitId);
  await box.press('Enter');
  await expect(staff.page.locator('dl', { hasText: kit.kitId })).toBeVisible();
  await staff.page.setViewportSize({ width: 375, height: 812 });
  await noHorizontalScroll(staff.page);
  await saveScreenshot(staff.page, 'test-results/kit-copy-staff-mobile.png');

  // Arabic page: same button, Arabic label, clean ID; Arabic digits and long dashes are understood.
  await admin.page.goto('/sa/ar/admin/kits/');
  await expect(admin.page.getByRole('button', { name: `نسخ رقم العدّة ${kit.kitId}` }).first()).toBeVisible();
  const cleaned = await admin.page.evaluate(async () => {
    const { cleanKitId } = await import('/portal/js/core/kit-id.js' as string);
    return ['TRC–SA–٠٠٠٠٢', 'Kit ID: trc-sa-00002', 'TRC-SA-00002 TRC-SA-00003', 'TRC-SA-12/26-00006', 'k1_abc', ''].map((x) => cleanKitId(x));
  });
  expect(cleaned).toEqual(['TRC-SA-00002', 'TRC-SA-00002', null, null, null, null]);
  await admin.ctx.close();
  await staff.ctx.close();
});
