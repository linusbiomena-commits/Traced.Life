/// <reference lib="dom" />
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import pg from 'pg';
import type { Config } from '../../src/config.ts';
import { createStaffAccount } from '../../src/modules/accounts/accounts.service.ts';
import { MemoryMailer } from '../../src/modules/mail/mailer.ts';
import type { RoleKey } from '../../src/modules/rbac/catalogue.ts';
import { enrolTwoStepUi, noHorizontalScroll, PASSWORD, signUpAndSignIn, uniqueEmail } from './helpers.ts';
import { saveScreenshot } from './redact-qr.ts';

// Stage A (before Phase 6): staff/admin login links on the customer sign-in page and role-based
// redirection from every sign-in page.
const SHOTS = path.resolve('docs/phase-6/screenshots');
mkdirSync(SHOTS, { recursive: true });
const shot = async (page: Page, name: string) => {
  await page.evaluate(() => window.scrollTo(0, 0));
  await saveScreenshot(page, path.join(SHOTS, `${name}.png`)); // retries + QR redaction
};
const ip = () => { const b = randomBytes(3); return `10.${b[0]}.${b[1]}.${b[2]}`; };

/** A staff-side account with its password set (bootstrap in the E2E database, as the CLI would). */
async function account(roles: RoleKey[], branchCodes: string[] = []) {
  const env = JSON.parse(readFileSync('test-results/e2e-env.json', 'utf8'));
  const db = new pg.Pool({ connectionString: env.databaseUrl, max: 2 });
  try {
    const config = { env: 'development', appOrigin: env.appOrigin, tokenHmacKey: Buffer.from(env.tokenHmacKey, 'base64'), dataEncryptionKey: Buffer.from(env.dataEncryptionKey, 'base64') } as Config;
    const email = uniqueEmail(roles[0]!.replace('_', ''));
    const { userId, setupLink } = await createStaffAccount({ config, db, mailer: new MemoryMailer() }, {
      email, roles, locale: 'en', meta: { actorUserId: null, actorRole: 'system_cli', ip: null, userAgent: 'e2e', requestId: null },
    });
    for (const code of branchCodes) await db.query('INSERT INTO staff_branch_assignments (user_id, branch_id) SELECT $1, id FROM collection_branches WHERE code = $2', [userId, code]);
    const token = /#token=([A-Za-z0-9_-]+)/.exec(setupLink)![1]!;
    return { email, token };
  } finally {
    await db.end();
  }
}

async function freshPage(browser: Browser) {
  const ctx = await browser.newContext();
  await ctx.setExtraHTTPHeaders({ 'x-forwarded-for': ip() });
  return { ctx, page: await ctx.newPage() };
}

async function activate(page: Page, token: string) {
  await page.goto('/sa/en/account/sign-in/');
  const r = await page.evaluate(async ({ token, password }) => (await fetch('/api/v1/auth/account-setup', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, password }),
  })).status, { token, password: PASSWORD });
  expect(r).toBe(200);
}

async function signInAt(page: Page, url: string, email: string) {
  await page.goto(url);
  await page.getByLabel('Email address', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.locator('form').getByRole('button', { name: 'Sign in' }).click();
}

test('customer sign-in page shows discreet Staff Login | Admin Login links (EN, AR, mobile) that open the real sign-in pages', async ({ page, browser }) => {
  await page.goto('/sa/en/account/sign-in/');
  const links = page.getByRole('navigation', { name: 'Staff and administrator sign-in' });
  await expect(links.getByRole('link', { name: 'Staff Login' })).toHaveAttribute('href', '/sa/en/staff/sign-in/');
  await expect(links.getByRole('link', { name: 'Admin Login' })).toHaveAttribute('href', '/sa/en/admin/sign-in/');
  await expect(page.getByRole('link', { name: 'Create an account' })).toBeVisible(); // existing link kept
  await shot(page, 'a01-customer-sign-in-links-en');
  await links.getByRole('link', { name: 'Staff Login' }).click();
  await expect(page.getByRole('heading', { name: 'Partner Portal sign in' })).toBeVisible();
  await page.goBack();
  await page.getByRole('link', { name: 'Admin Login' }).click();
  await expect(page.getByRole('heading', { name: 'Admin sign in' })).toBeVisible();
  // No registration for staff or admins.
  await expect(page.getByRole('link', { name: /Create/ })).toHaveCount(0);

  await page.goto('/sa/ar/account/sign-in/');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('link', { name: 'دخول الموظفين' })).toHaveAttribute('href', '/sa/ar/staff/sign-in/');
  await expect(page.getByRole('link', { name: 'دخول الإدارة' })).toHaveAttribute('href', '/sa/ar/admin/sign-in/');
  await shot(page, 'a02-customer-sign-in-links-ar');

  const mobile = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true });
  const mp = await mobile.newPage();
  for (const p of ['/sa/en/account/sign-in/', '/sa/ar/account/sign-in/']) {
    await mp.goto(p);
    await expect(mp.getByRole('link', { name: /Staff Login|دخول الموظفين/ })).toBeVisible();
    await noHorizontalScroll(mp);
  }
  await shot(mp, 'a03-customer-sign-in-links-mobile-ar');
  await mobile.close();
});

test('role-based redirection from every sign-in page; `next` links into another role’s area are ignored', async ({ browser }) => {
  // Customer signing in on the admin page lands in the customer dashboard, even with a next=admin link.
  const c = await freshPage(browser);
  const custEmail = uniqueEmail('cust');
  await signUpAndSignIn(c.page, 'en', custEmail);
  await c.page.evaluate(async () => {
    const me = await (await fetch('/api/v1/auth/me')).json();
    await fetch('/api/v1/auth/sign-out', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': me.csrfToken }, body: '{}' });
  });
  await signInAt(c.page, '/sa/en/admin/sign-in/?next=%2Fsa%2Fen%2Fadmin%2Fregistrations%2F', custEmail);
  await c.page.waitForURL('**/sa/en/account/');
  await c.page.goto('/sa/en/admin/');
  await expect(c.page.getByRole('heading', { name: 'No access' })).toBeVisible();
  await c.page.goto('/sa/en/staff/');
  await expect(c.page.getByRole('heading', { name: 'No access' })).toBeVisible();
  await c.ctx.close();

  // Collection staff signing in on the admin page land in the staff portal.
  const staff = await account(['collection_staff'], ['DEV-RUH-01']);
  const s = await freshPage(browser);
  await activate(s.page, staff.token);
  await signInAt(s.page, '/sa/en/admin/sign-in/', staff.email);
  await s.page.waitForURL('**/sa/en/staff/');
  await s.page.goto('/sa/en/account/');
  await s.page.waitForURL('**/sa/en/staff/'); // customer-only pages send staff to their portal
  await s.page.goto('/sa/en/admin/registrations/');
  await expect(s.page.getByRole('heading', { name: 'No access' })).toBeVisible();
  await s.ctx.close();

  // Two-step verification is optional (owner policy): admin and super admin signing in on the customer or staff page
  // go straight to the admin area (the customer-area next link is not kept).
  for (const [roles, url] of [[['admin'], '/sa/en/account/sign-in/'], [['super_admin'], '/sa/en/staff/sign-in/']] as [RoleKey[], string][]) {
    const a = await account(roles);
    const p = await freshPage(browser);
    await activate(p.page, a.token);
    await signInAt(p.page, `${url}?next=%2Fsa%2Fen%2Faccount%2Fregistrations%2F`, a.email);
    await p.page.waitForURL('**/sa/en/admin/');
    expect(p.page.url()).not.toContain('account');
    expect(p.page.url()).not.toContain('two-step');
    // After turning two-step on voluntarily, a new sign-in must pass it before any admin page.
    if (roles[0] === 'super_admin') {
      await p.page.goto('/sa/en/admin/two-step/?enrol=1');
      await enrolTwoStepUi(p.page);
      const q = await freshPage(browser);
      await signInAt(q.page, '/sa/en/admin/sign-in/', a.email);
      await q.page.waitForURL('**/sa/en/admin/two-step/**');
      await q.page.goto('/sa/en/admin/');
      await q.page.waitForURL('**/sa/en/admin/two-step/**'); // enrolled accounts always verify
      await q.ctx.close();
    }
    await p.ctx.close();
  }

  // An auditor goes to the admin area (only permitted admin views).
  const aud = await account(['auditor']);
  const ap = await freshPage(browser);
  await activate(ap.page, aud.token);
  await signInAt(ap.page, '/sa/en/account/sign-in/', aud.email);
  await ap.page.waitForURL('**/sa/en/admin/**');
  expect(ap.page.url()).not.toContain('two-step');
  await ap.ctx.close();

  // Lab operators (Phase 6) sign in on any page and go to the lab portal.
  const lab = await account(['lab_operator']);
  const lp = await freshPage(browser);
  await activate(lp.page, lab.token);
  await signInAt(lp.page, '/sa/en/account/sign-in/', lab.email);
  await lp.page.waitForURL('**/sa/en/lab/**');
  expect(decodeURIComponent(lp.page.url())).not.toContain('/sa/en/account/');
  await lp.ctx.close();
});
