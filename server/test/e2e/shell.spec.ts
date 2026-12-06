/// <reference lib="dom" />
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Browser } from '@playwright/test';
import { Secret, TOTP } from 'otpauth';
import pg from 'pg';
import type { Config } from '../../src/config.ts';
import { createStaffAccount } from '../../src/modules/accounts/accounts.service.ts';
import { MemoryMailer } from '../../src/modules/mail/mailer.ts';
import type { RoleKey } from '../../src/modules/rbac/catalogue.ts';
import { PASSWORD, uniqueEmail } from './helpers.ts';
import { saveScreenshot } from './redact-qr.ts';

// Phase 4 operational shell: sidebar (≥1200px), icon rail (768–1199px), drawer (<768px), English and Arabic (RTL).
const SHOTS = path.resolve('docs/phase-4/screenshots/shell');
mkdirSync(SHOTS, { recursive: true });
const totp = (secret: string) => new TOTP({ algorithm: 'SHA1', digits: 6, period: 30, secret: Secret.fromBase32(secret.replace(/\s/g, '')) }).generate();
const ip = () => { const b = randomBytes(3); return `10.${b[0]}.${b[1]}.${b[2]}`; };

async function signedInAdmin(browser: Browser, roles: RoleKey[], viewport: { width: number; height: number }) {
  const env = JSON.parse(readFileSync('test-results/e2e-env.json', 'utf8'));
  const db = new pg.Pool({ connectionString: env.databaseUrl, max: 2 });
  const config = { env: 'development', appOrigin: env.appOrigin, tokenHmacKey: Buffer.from(env.tokenHmacKey, 'base64'), dataEncryptionKey: Buffer.from(env.dataEncryptionKey, 'base64') } as Config;
  const email = uniqueEmail('shell');
  let setupLink: string;
  try {
    ({ setupLink } = await createStaffAccount({ config, db, mailer: new MemoryMailer() }, {
      email, roles, locale: 'en', meta: { actorUserId: null, actorRole: 'system_cli', ip: null, userAgent: 'e2e', requestId: null } }));
  } finally {
    await db.end();
  }
  const ctx = await browser.newContext({ viewport });
  await ctx.setExtraHTTPHeaders({ 'x-forwarded-for': ip() });
  const page = await ctx.newPage();
  const token = /#token=([A-Za-z0-9_-]+)/.exec(setupLink)![1];
  await page.goto('/traced/admin/sign-in/');
  const s = await page.evaluate(async ({ token, email, password }) => {
    const post = (url: string, body: unknown, csrf?: string) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(csrf ? { 'X-CSRF-Token': csrf } : {}) }, body: JSON.stringify(body) });
    await post('/api/v1/auth/account-setup', { token, password });
    const signIn = await (await post('/api/v1/auth/sign-in', { email, password })).json();
    const setup = await (await post('/api/v1/auth/mfa/setup', {}, signIn.csrfToken)).json();
    return { secret: setup.secret as string, csrf: signIn.csrfToken as string };
  }, { token, email, password: PASSWORD });
  await page.evaluate(async ({ code, csrf }) => {
    await fetch('/api/v1/auth/mfa/enable', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: JSON.stringify({ code }) });
  }, { code: totp(s.secret), csrf: s.csrf });
  return { page, ctx };
}

for (const lang of ['en', 'ar'] as const) {
  const base = lang === 'ar' ? '/ar/traced/admin/' : '/traced/admin/';
  test(`admin shell (${lang}): sidebar on desktop, icon rail on tablet, drawer on phone`, async ({ browser }) => {
    const { page, ctx } = await signedInAdmin(browser, ['admin'], { width: 1366, height: 860 });
    try {
      await page.goto(`${base}registrations/`);
      const side = page.locator('#ops-sidebar');
      await expect(side).toBeVisible();
      // Content is not wider than the screen next to the sidebar.
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
      const current = side.locator('a[aria-current="page"]');
      await expect(current).toHaveCount(1);
      await expect(side.locator('.p-side__label').first()).toBeVisible();
      // Sidebar sits on the reading-start side (left in English, right in Arabic) and does not cover the content.
      const box = (await side.boundingBox())!;
      const main = (await page.locator('main').boundingBox())!;
      if (lang === 'ar') expect(box.x + box.width).toBeGreaterThan(1300); else expect(box.x).toBeLessThan(2);
      expect(lang === 'ar' ? main.x + main.width <= box.x + 1 : main.x >= box.x + box.width - 1).toBe(true);
      await expect(page.locator('.p-menu-toggle')).toBeHidden();
      await saveScreenshot(page, path.join(SHOTS, `admin-${lang}-1366.png`), false);

      // Tablet: icon rail, labels hidden visually but still the links' accessible names.
      await page.setViewportSize({ width: 900, height: 1000 });
      await expect(side).toBeVisible();
      expect((await side.boundingBox())!.width).toBeLessThan(90);
      await expect(side.getByRole('link', { name: lang === 'ar' ? /.+/ : 'Registrations' }).first()).toBeVisible();
      await saveScreenshot(page, path.join(SHOTS, `admin-${lang}-900.png`), false);

      // Phone: drawer closed; the menu button opens it, Escape closes it and returns focus.
      await page.setViewportSize({ width: 390, height: 844 });
      const toggle = page.locator('.p-menu-toggle');
      await expect(toggle).toBeVisible();
      await expect(side).toBeHidden();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
      await toggle.click();
      await expect(side).toBeVisible();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(side.locator('a').first()).toBeFocused();
      await page.waitForTimeout(350); // let the slide-in finish before the screenshot
      await saveScreenshot(page, path.join(SHOTS, `admin-${lang}-390-drawer.png`), false);
      await page.keyboard.press('Escape');
      await expect(side).toBeHidden();
      await expect(toggle).toBeFocused();
      await saveScreenshot(page, path.join(SHOTS, `admin-${lang}-390.png`), false);
    } finally {
      await ctx.close();
    }
  });
}
