/// <reference lib="dom" />
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { Secret, TOTP } from 'otpauth';
import pg from 'pg';
import type { Config } from '../../src/config.ts';
import { createStaffAccount } from '../../src/modules/accounts/accounts.service.ts';
import { importBranchDirectory, type DirectoryFile } from '../../src/modules/identifiers/branch-directory.ts';
import { MemoryMailer } from '../../src/modules/mail/mailer.ts';
import type { RoleKey } from '../../src/modules/rbac/catalogue.ts';
import { decodeQrPng } from '../helpers/registration.ts';
import { dobFor, fillDob, PASSWORD, signUpAndSignIn, uniqueEmail } from './helpers.ts';
import { saveScreenshot } from './redact-qr.ts';

// Migration 0038 (8 Dec 2026): Wareed branch network screens in English and Arabic, on the throwaway E2E stack only.
// The E2E database gets Wareed's PUBLISHED directory (docs/wareed/wareed-branches.json); three of those branches are
// authorised here only so the screens have something to show. That is test data, not a TRACED authorisation decision.
const SHOTS = path.resolve('docs/wareed/screenshots');
mkdirSync(SHOTS, { recursive: true });
const shot = async (page: Page, name: string) => {
  await page.evaluate(() => window.scrollTo(0, 0));
  await saveScreenshot(page, path.join(SHOTS, `${name}.png`), true);
};
const totp = (secret: string) => new TOTP({ algorithm: 'SHA1', digits: 6, period: 30, secret: Secret.fromBase32(secret.replace(/\s/g, '')) }).generate();
const ip = () => { const b = randomBytes(3); return `10.${b[0]}.${b[1]}.${b[2]}`; };
const opened: import('@playwright/test').BrowserContext[] = [];
test.afterEach(async () => { await Promise.all(opened.splice(0).map((c) => c.close().catch(() => {}))); });

function e2eDb() {
  const env = JSON.parse(readFileSync('test-results/e2e-env.json', 'utf8'));
  const db = new pg.Pool({ connectionString: env.databaseUrl, max: 2 });
  const config = { env: 'development', appOrigin: env.appOrigin, tokenHmacKey: Buffer.from(env.tokenHmacKey, 'base64'), dataEncryptionKey: Buffer.from(env.dataEncryptionKey, 'base64') } as Config;
  return { db, config };
}

async function invite(roles: RoleKey[], name: string) {
  const { db, config } = e2eDb();
  try {
    const email = uniqueEmail(roles[0]!.replace('_', ''));
    const { userId, setupLink } = await createStaffAccount({ config, db, mailer: new MemoryMailer() }, {
      email, roles, locale: 'en', meta: { actorUserId: null, actorRole: 'system_cli', ip: null, userAgent: 'e2e', requestId: null },
    });
    await db.query('UPDATE users SET full_name = $2 WHERE id = $1', [userId, name]);
    return { email, setupLink, userId };
  } finally {
    await db.end();
  }
}

/** Sets the password (and MFA for admins) through the API, signed in, in a fresh context. */
async function signedIn(browser: Browser, roles: RoleKey[], name: string, mfa: boolean) {
  const acct = await invite(roles, name);
  const ctx = await browser.newContext();
  opened.push(ctx);
  await ctx.setExtraHTTPHeaders({ 'x-forwarded-for': ip() });
  const page = await ctx.newPage();
  const token = /#token=([A-Za-z0-9_-]+)/.exec(acct.setupLink)![1];
  await page.goto(mfa ? '/sa/en/admin/sign-in/' : '/sa/en/staff/sign-in/');
  const s = await page.evaluate(async ({ token, email, password, mfa }) => {
    const post = (url: string, body: unknown, csrf?: string) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(csrf ? { 'X-CSRF-Token': csrf } : {}) }, body: JSON.stringify(body) });
    await post('/api/v1/auth/account-setup', { token, password });
    const signIn = await (await post('/api/v1/auth/sign-in', { email, password })).json();
    if (!mfa) return { secret: '', csrf: signIn.csrfToken as string };
    const setup = await (await post('/api/v1/auth/mfa/setup', {}, signIn.csrfToken)).json();
    return { secret: setup.secret as string, csrf: signIn.csrfToken as string };
  }, { token, email: acct.email, password: PASSWORD, mfa });
  if (mfa) {
    await page.evaluate(async ({ code, csrf }) => {
      await fetch('/api/v1/auth/mfa/enable', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: JSON.stringify({ code }) });
    }, { code: totp(s.secret), csrf: s.csrf });
  }
  return { page, ctx, ...acct };
}

/** Same-origin API call from a signed-in page (CSRF header from /auth/me). */
async function call(page: Page, method: string, url: string, body?: unknown) {
  return page.evaluate(async ({ method, url, body }) => {
    const me = await (await fetch('/api/v1/auth/me')).json();
    const res = await fetch(`/api/v1${url}`, { method, headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': me.csrfToken }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: await res.json().catch(() => null) };
  }, { method, url, body });
}

test('Wareed network: admin branches, staff organisation access, kits, working branch, cross-branch scan and customer branch finder (EN/AR)', async ({ browser }) => {
  test.setTimeout(480_000);
  // Published directory into the throwaway E2E database (inactive, not authorised), then three branches authorised by an admin.
  const { db } = e2eDb();
  const file = JSON.parse(readFileSync('docs/wareed/wareed-branches.json', 'utf8')) as DirectoryFile;
  try {
    const report = await importBranchDirectory(db, file);
    expect(report.problems).toEqual([]);
  } finally {
    await db.end();
  }
  const admin = await signedIn(browser, ['admin'], 'Hessa Alharbi', true);
  const pick = ['riyadh', 'jeddah', 'dammam'].map((city) => file.branches.find((b) => b.city_key === city)!);
  const branches = (await call(admin.page, 'GET', '/admin/branches')).body.items as { id: string; code: string; externalRef?: string | null; source?: { externalRef?: string } }[];
  const byRef = (ref: string) => branches.find((b) => b.externalRef === ref || b.source?.externalRef === ref)!;
  for (const b of pick) {
    const row = byRef(b.external_ref);
    expect(row, b.external_ref).toBeTruthy();
    expect((await call(admin.page, 'POST', `/admin/branches/${row.id}/status`, { active: true, reason: 'E2E screens (throwaway database)' })).status).toBe(200);
    expect((await call(admin.page, 'POST', `/admin/branches/${row.id}/authorization`, { collection: true, dropoff: true, home: false, reason: 'E2E screens (throwaway database)' })).status).toBe(200);
  }

  // 1. Admin → Branches (EN, AR)
  await admin.page.goto('/sa/en/admin/branches/');
  await expect(admin.page.getByRole('link', { name: 'Export CSV' })).toBeVisible();
  await expect(admin.page.getByText('Authorised for TRACED').first()).toBeVisible();
  await shot(admin.page, 'w01-admin-branches-en');
  await admin.page.goto('/sa/ar/admin/branches/');
  await expect(admin.page.getByRole('link', { name: 'تصدير CSV' })).toBeVisible();
  await expect(admin.page.locator('html')).toHaveAttribute('dir', 'rtl');
  await shot(admin.page, 'w02-admin-branches-ar');

  // 2. Admin → Staff member: Wareed organisation access with the exact owner wording (EN, AR)
  const staff = await signedIn(browser, ['collection_staff'], 'Sara Collector', false);
  const devRuh = branches.find((b) => b.code === 'DEV-RUH-01')!;
  expect((await call(admin.page, 'PUT', `/admin/staff/${staff.userId}/organization`, { organizationCode: 'WAREED', primaryBranchId: devRuh.id, reason: 'E2E organisation access' })).status).toBe(200);
  await admin.page.goto(`/sa/en/admin/staff-member/?id=${staff.userId}`);
  await expect(admin.page.getByText('This staff member has access to all authorized Wareed Medical Laboratories branches.').filter({ visible: true }).first()).toBeVisible();
  await shot(admin.page, 'w03-admin-staff-organisation-en');
  await admin.page.goto(`/sa/ar/admin/staff-member/?id=${staff.userId}`);
  await expect(admin.page.getByText('يتمتع هذا الموظف بصلاحية الوصول إلى جميع فروع مختبرات وريد الطبية المعتمدة.').filter({ visible: true }).first()).toBeVisible();
  await shot(admin.page, 'w04-admin-staff-organisation-ar');

  // 3. Admin → Kits: "Wareed – All Branches" or one branch; transfer; dispatch destination (EN, AR)
  await admin.page.goto('/sa/en/admin/kits/');
  await expect(admin.page.locator('option', { hasText: 'Wareed Medical Laboratories – All Branches' })).toHaveCount(2); // allocation + dispatch (8 Dec 2026)
  await admin.page.getByText('Transfer to another branch').click();
  await shot(admin.page, 'w05-admin-kits-en');
  await admin.page.goto('/sa/ar/admin/kits/');
  await expect(admin.page.locator('option', { hasText: 'مختبرات وريد الطبية – جميع الفروع' })).toHaveCount(2); // allocation + dispatch (8 Dec 2026)
  await shot(admin.page, 'w06-admin-kits-ar');

  // 4. Staff portal: working branch (primary first), organisation notice, "Change branch" with filters (EN, AR)
  await staff.page.goto('/sa/en/staff/');
  await expect(staff.page.getByText('You have access to all authorized Wareed Medical Laboratories branches.')).toBeVisible();
  await staff.page.getByRole('button', { name: 'Change branch' }).click();
  await expect(staff.page.getByLabel('Region', { exact: true })).toBeVisible();
  await shot(staff.page, 'w07-staff-working-branch-en');
  await staff.page.goto('/sa/ar/staff/');
  await expect(staff.page.getByText('لديك صلاحية الوصول إلى جميع فروع مختبرات وريد الطبية المعتمدة.')).toBeVisible();
  await staff.page.getByRole('button', { name: 'تغيير الفرع' }).click();
  await shot(staff.page, 'w08-staff-working-branch-ar');

  // 5. Customer: registration at DEV-JED-01; staff working at DEV-RUH-01 checks the code → cross-branch notice (EN, AR)
  const custCtx = await browser.newContext();
  opened.push(custCtx);
  const cust = await custCtx.newPage();
  await signUpAndSignIn(cust, 'en', uniqueEmail('cust'));
  const reg = await cust.evaluate(async () => {
    const me = await (await fetch('/api/v1/auth/me')).json();
    const form = await (await fetch('/api/v1/me/registration-form?locale=en')).json();
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());
    const res = await fetch('/api/v1/me/registrations', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': me.csrfToken, 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({ relationship: 'child', patient: { firstName: 'Layla', lastName: 'Alfahad', dateOfBirth: `${Number(today.slice(0, 4)) - 8}-01-10`, gender: 'female' },
        contact: { fullName: 'Guardianname Alfahad', phone: '0551239876' }, branchId: form.branches.find((b: { code: string }) => b.code === 'DEV-JED-01').id,
        consentDocumentIds: form.consents.map((c: { id: string }) => c.id) }),
    });
    return (await res.json()).registration as { id: string };
  });
  const text = decodeQrPng(Buffer.from(await (await cust.request.get(`/api/v1/me/registrations/${reg.id}/qr.png`)).body()))!;
  for (const lang of ['en', 'ar'] as const) {
    await staff.page.goto(`/sa/${lang}/staff/scan/`);
    await staff.page.getByLabel(lang === 'ar' ? 'محتوى رمز QR' : 'QR code content').fill(text);
    await staff.page.getByRole('button', { name: lang === 'ar' ? 'التحقق من الرمز' : 'Check code' }).click();
    await expect(staff.page.getByText(lang === 'ar' ? 'الفرع المفضّل للعميل' : 'Customer\'s preferred branch')).toBeVisible();
    await expect(staff.page.getByText(lang === 'ar' ? 'اختار العميل فرعًا آخر' : 'The customer chose another branch', { exact: false })).toBeVisible();
    const page = await staff.page.content();
    expect(page).not.toContain('Alfahad'); // age, date of birth and gender only
    expect(page).toContain(lang === 'ar' ? 'تاريخ الميلاد' : 'Date of birth');
    await shot(staff.page, `w${lang === 'ar' ? '10' : '09'}-staff-cross-branch-${lang}`);
  }

  // 6. Customer branch finder (EN): Wareed selected automatically, region/city/search, map links, no unverified hours
  await cust.goto('/sa/en/account/');
  await cust.getByRole('link', { name: 'New TRACED registration' }).first().click();
  await cust.getByLabel(/My child/).check();
  await cust.getByRole('button', { name: 'Continue' }).click();
  await cust.getByLabel('First name').fill('Yara');
  await cust.getByLabel('Last name').fill('Alfahad');
  await fillDob(cust, dobFor(7, 3));
  await cust.getByLabel('Female').check();
  await cust.getByRole('button', { name: 'Continue' }).click();
  await cust.getByLabel('Parent or guardian full name').fill('Guardianname Alfahad');
  await cust.getByLabel('Mobile number', { exact: true }).fill('055 123 4567');
  await cust.getByRole('button', { name: 'Continue' }).click();
  await expect(cust.getByText('selected automatically')).toBeVisible();
  await cust.getByLabel('Region', { exact: true }).selectOption('riyadh');
  await expect(cust.getByRole('link', { name: 'Open in Maps' }).first()).toBeVisible();
  await expect(cust.getByText('Opening hours')).toHaveCount(0);
  await shot(cust, 'w11-customer-branch-finder-en');
  // Arabic: the same steps in Arabic (switching language starts the form again at step 1).
  await cust.getByRole('link', { name: 'العربية' }).click();
  await cust.getByLabel(/طفلي/).check();
  await cust.getByRole('button', { name: 'متابعة' }).click();
  await cust.getByLabel('الاسم الأول').fill('Yara');
  await cust.getByLabel('اسم العائلة').fill('Alfahad');
  await fillDob(cust, dobFor(7, 3), 'ar');
  await cust.getByLabel('أنثى').check();
  await cust.getByRole('button', { name: 'متابعة' }).click();
  await cust.getByLabel('الاسم الكامل لولي الأمر أو الوصي').fill('Guardianname Alfahad');
  await cust.getByLabel('رقم الجوال', { exact: true }).fill('055 123 4567');
  await cust.getByRole('button', { name: 'متابعة' }).click();
  await expect(cust.getByText('تم اختياره تلقائيًا')).toBeVisible();
  await cust.getByLabel('المنطقة', { exact: true }).selectOption('riyadh');
  await expect(cust.locator('html')).toHaveAttribute('dir', 'rtl');
  await shot(cust, 'w12-customer-branch-finder-ar');
});
