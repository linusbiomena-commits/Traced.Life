#!/usr/bin/env node
// Browser verification of the cookie consent + consent-gated analytics (owner, 13 Dec 2026).
// Usage: node scripts/verify-consent.mjs <base-url> [screenshot-dir]
//   e.g. node scripts/verify-consent.mjs http://localhost:8768 ./consent-shots
// Uses synthetic browsing only (no forms, no accounts, no personal data). Every request to another host is recorded;
// before consent there must be none. Exit code 1 on any failed check.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const BASE = (process.argv[2] || 'http://localhost:8768').replace(/\/$/, '');
const SHOTS = process.argv[3] || '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const origin = new URL(BASE).origin;
const failures = [];
const results = [];
const ok = (name, cond, info = '') => { results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? `  (${info})` : ''}`); if (!cond) failures.push(name); };

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || 'msedge' });
const DESKTOP = { width: 1440, height: 900 };
const TABLET = { width: 768, height: 1024 };
const MOBILE = { width: 375, height: 812 };

async function fresh(viewport = DESKTOP, mobile = false) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile });
  const page = await ctx.newPage();
  const external = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.origin !== origin && !u.protocol.startsWith('data') && !u.protocol.startsWith('blob')) external.push(r.url()); });
  return { ctx, page, external };
}
const settle = (page, ms = 2500) => page.waitForTimeout(ms);
const banner = (page) => page.locator('#traced-consent');
const google = (list) => list.filter((u) => /google|doubleclick|gstatic/.test(u));
async function shot(page, name, el) { if (SHOTS) await (el || page).screenshot({ path: path.join(SHOTS, `${name}.png`) }); }
async function geometry(page) {
  return page.evaluate(() => {
    const b = document.querySelector('#traced-consent');
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { left: r.left, right: innerWidth - r.right, bottom: innerHeight - r.bottom, width: r.width, height: r.height,
      overflowX: document.documentElement.scrollWidth > innerWidth + 1, dir: b.getAttribute('dir'),
      btns: [...b.querySelectorAll('.tc-actions .tc-btn')].map((x) => { const q = x.getBoundingClientRect(); return [Math.round(q.width), Math.round(q.height)]; }) };
  });
}
const dl = (page) => page.evaluate(() => (window.dataLayer || []).map((x) => (x && x.length !== undefined && typeof x !== 'string') ? Array.from(x) : x));

// 1. First visit, English desktop: banner bottom-right, nothing sent to Google.
{
  const { ctx, page, external } = await fresh();
  await page.goto(`${BASE}/sa/en/`); await settle(page);
  const g = await geometry(page);
  ok('EN desktop: banner shown on first visit', !!g);
  ok('EN desktop: bottom-right, ~20 px from edges', g && Math.abs(g.right - 20) <= 1 && Math.abs(g.bottom - 20) <= 1, g && `right ${g.right}, bottom ${g.bottom}`);
  ok('EN desktop: width 600-650 px', g && g.width >= 600 && g.width <= 650, g && `${g.width}`);
  ok('EN desktop: three equal buttons', g && g.btns.length === 3 && new Set(g.btns.map((b) => b.join('x'))).size === 1, g && JSON.stringify(g.btns));
  ok('EN desktop: no heading, Privacy Policy link inside the text', await page.evaluate(() => !document.querySelector('#traced-consent h1, #traced-consent h2, #traced-consent h3') && !!document.querySelector('#traced-consent .tc-body .tc-link')));
  ok('EN desktop: no horizontal overflow', g && !g.overflowX);
  ok('EN: no request to any other host before consent', external.length === 0, external.slice(0, 3).join(' '));
  ok('EN: no Google cookies before consent', !(await ctx.cookies()).some((c) => /^_ga|^_gid|^_gcl/.test(c.name)));
  ok('EN: footer Cookie Settings visible', await page.locator('[data-traced-cookie-settings]').isVisible());
  await shot(page, '1-en-desktop-banner');
  await ctx.close();
}
// 2. Arabic desktop.
{
  const { ctx, page, external } = await fresh();
  await page.goto(`${BASE}/sa/ar/`); await settle(page);
  const g = await geometry(page);
  ok('AR desktop: banner shown, RTL', g && g.dir === 'rtl');
  ok('AR desktop: bottom-right, no overflow', g && Math.abs(g.right - 20) <= 1 && !g.overflowX);
  ok('AR: Arabic text and buttons', (await banner(page).locator('.tc-body').textContent()).startsWith('نستخدم ملفات تعريف الارتباط') && (await banner(page).locator('[data-tc="reject"]').textContent()) === 'رفض ملفات تعريف الارتباط غير الأساسية');
  ok('AR desktop: three equal buttons', g && new Set(g.btns.map((b) => b.join('x'))).size === 1, g && JSON.stringify(g.btns));
  ok('AR: no request to any other host before consent', external.length === 0);
  await shot(page, '2-ar-desktop-banner');
  await ctx.close();
}
// 3. Close (X): essential only, remembered, nothing loaded.
{
  const { ctx, page, external } = await fresh();
  await page.goto(`${BASE}/sa/en/`); await settle(page, 800);
  await page.locator('#traced-consent .tc-close').click();
  await settle(page, 1500);
  const c = await page.evaluate(() => JSON.parse(localStorage.getItem('traced-consent')));
  ok('Close X: banner hidden', (await banner(page).count()) === 0);
  ok('Close X: stored essential only', c && c.analytics === false && c.method === 'closed');
  await page.goto(`${BASE}/sa/en/pages/faqs/`); await settle(page);
  ok('Close X: not asked again on the next page', (await banner(page).count()) === 0);
  ok('Close X: no Google request', google(external).length === 0);
  const link = page.locator('[data-traced-cookie-settings]');
  await link.scrollIntoViewIfNeeded(); await settle(page, 600);
  ok('Footer Cookie Settings shown after closing the banner', await link.isVisible());
  await link.evaluate((x) => x.scrollIntoView({ block: 'center' })); await settle(page, 600);
  await shot(page, '6-en-footer-cookie-settings');
  await ctx.close();
}
// 4. Reject Non-Essential.
{
  const { ctx, page, external } = await fresh();
  await page.goto(`${BASE}/sa/ar/`); await settle(page, 800);
  await page.locator('#traced-consent [data-tc="reject"]').click(); await settle(page);
  await page.goto(`${BASE}/sa/en/products/test/`); await settle(page);
  const c = await page.evaluate(() => JSON.parse(localStorage.getItem('traced-consent')));
  ok('Reject: stored analytics false', c && c.analytics === false && c.method === 'reject');
  ok('Reject: no banner after switching language', (await banner(page).count()) === 0);
  ok('Reject: no Google request', google(external).length === 0);
  await ctx.close();
}
// 5. Accept All, navigation, language switch, one initialisation per page, portal exclusion, sanitised URL.
{
  const { ctx, page, external } = await fresh();
  await page.goto(`${BASE}/sa/en/pages/faqs/?utm_source=test&email=synthetic%40example.invalid#q`); await settle(page, 800);
  await page.locator('#traced-consent [data-tc="accept"]').click(); await settle(page, 3000);
  const d = await dl(page);
  const iUpd = d.findIndex((x) => Array.isArray(x) && x[0] === 'consent' && x[1] === 'update' && x[2].analytics_storage === 'granted');
  const iGtm = d.findIndex((x) => x && x.event === 'gtm.js');
  const iEvt = d.findIndex((x) => x && x.event === 'mena_analytics_consent_granted');
  const iDef = d.findIndex((x) => Array.isArray(x) && x[0] === 'consent' && x[1] === 'default');
  ok('Accept: order consent default → GTM start → consent update → custom event', iDef >= 0 && iDef < iGtm && iGtm < iUpd && iUpd < iEvt, `${iDef} ${iGtm} ${iUpd} ${iEvt}`);
  // What Google Tag Manager itself recorded (its consent state store).
  const ics = await page.evaluate(() => { const i = window.google_tag_data && window.google_tag_data.ics; return i && { usedDefault: i.usedDefault, usedUpdate: i.usedUpdate, wasSetLate: i.wasSetLate, e: JSON.parse(JSON.stringify(i.entries)) }; });
  ok('Accept: GTM applied the default (all denied) in time and then the update', ics && ics.usedDefault && ics.usedUpdate && !ics.wasSetLate && ['analytics_storage', 'ad_storage', 'ad_user_data', 'ad_personalization'].every((k) => ics.e[k] && ics.e[k].default === false), JSON.stringify(ics));
  ok('Accept: GTM state analytics granted, advertising denied', ics && ics.e.analytics_storage.update === true && ['ad_storage', 'ad_user_data', 'ad_personalization'].every((k) => ics.e[k].update === false));
  ok('Accept: advertising stays denied', d.filter((x) => Array.isArray(x) && x[0] === 'consent').every((x) => x[2].ad_storage === 'denied' && x[2].ad_user_data === 'denied' && x[2].ad_personalization === 'denied'));
  ok('Accept: one custom event on the page', d.filter((x) => x && x.event === 'mena_analytics_consent_granted').length === 1);
  const evt = d[iEvt] || {};
  ok('Accept: sanitised page_location (no query or fragment)', evt.mena_page_location === `${origin}/sa/en/pages/faqs/`, evt.mena_page_location);
  const gtm = external.filter((u) => u.includes('googletagmanager.com/gtm.js'));
  ok('Accept: Tag Manager requested once with GTM-PGWWG4K9', gtm.length === 1 && gtm[0].includes('id=GTM-PGWWG4K9'), gtm.join(' '));
  ok('Accept: no synthetic personal value in any Google request', !external.some((u) => /example\.invalid|email|utm_source/.test(u)));
  // Returning visitor on another public page, then the Arabic page.
  external.length = 0;
  await page.goto(`${BASE}/sa/ar/pages/science/`); await settle(page, 3000);
  const d2 = await dl(page);
  ok('Returning: no banner, consent restored on the Arabic page', (await banner(page).count()) === 0);
  ok('Returning: GTM once and one event on the new page', external.filter((u) => u.includes('gtm.js')).length === 1 && d2.filter((x) => x && x.event === 'mena_analytics_consent_granted').length === 1 && d2.filter((x) => x && x.event === 'gtm.js').length === 1);
  // Private portal pages with consent granted: nothing from Google, no consent script.
  for (const p of ['/sa/en/account/sign-in/', '/sa/ar/account/sign-up/', '/sa/en/staff/sign-in/', '/sa/en/admin/', '/sa/en/lab/']) {
    external.length = 0;
    await page.goto(`${BASE}${p}`); await settle(page, 1500);
    const hasScript = await page.evaluate(() => !!document.querySelector('script[src*="traced-consent"]') || !!window.__tracedConsent || !!window.dataLayer);
    ok(`Portal ${p}: no consent script, no dataLayer, no Google request`, !hasScript && google(external).length === 0, external.slice(0, 2).join(' '));
  }
  // 7. Withdraw from the footer Cookie Settings: reload without analytics, analytics cookies cleared.
  await page.goto(`${BASE}/sa/en/`); await settle(page, 2500);
  await ctx.addCookies([{ name: '_ga', value: 'GA1.1.synthetic', url: origin }, { name: '_ga_WX8FDHWF1B', value: 'GS1.synthetic', url: origin }]);
  await page.locator('[data-traced-cookie-settings]').click();
  await settle(page, 600);
  ok('Footer Cookie Settings reopens the banner', (await banner(page).count()) === 1);
  external.length = 0;
  await Promise.all([page.waitForEvent('load'), page.locator('#traced-consent [data-tc="reject"]').click()]);
  await settle(page, 2500);
  const c = await page.evaluate(() => JSON.parse(localStorage.getItem('traced-consent')));
  ok('Withdraw: stored analytics false', c && c.analytics === false && c.method === 'reject');
  ok('Withdraw: page reloaded without Tag Manager', google(external).length === 0 && !(await page.evaluate(() => window.__tracedConsent.gtmLoaded())));
  ok('Withdraw: analytics cookies cleared', !(await ctx.cookies()).some((x) => /^_ga|^_gid/.test(x.name)), (await ctx.cookies()).map((x) => x.name).join(','));
  await ctx.close();
}
// 6. Privacy Policy link and Manage Preferences open the official policy in a new tab; nothing is granted or stored.
for (const lang of ['en', 'ar']) {
  for (const [label, sel, href] of [['Privacy Policy link', '#traced-consent .tc-link', `/sa/${lang}/policies/privacy-policy/`], ['Manage Preferences', '#traced-consent [data-tc="manage"]', `/sa/${lang}/policies/privacy-policy/#cookies`]]) {
    const { ctx, page, external } = await fresh();
    await page.goto(`${BASE}/sa/${lang}/`); await settle(page, 800);
    const a = page.locator(sel);
    const attrs = await a.evaluate((n) => ({ href: n.getAttribute('href'), target: n.target, rel: n.rel, underline: getComputedStyle(n).textDecorationLine, visible: n.getBoundingClientRect().width > 0 }));
    ok(`${lang.toUpperCase()} ${label}: official policy URL, new tab, noopener`, attrs.href === href && attrs.target === '_blank' && attrs.rel === 'noopener', JSON.stringify(attrs));
    if (label === 'Privacy Policy link') ok(`${lang.toUpperCase()} ${label}: visible and underlined`, attrs.visible && attrs.underline.includes('underline'));
    const [tab] = await Promise.all([ctx.waitForEvent('page'), a.click()]);
    await tab.waitForLoadState('load'); await settle(tab, 1200);
    ok(`${lang.toUpperCase()} ${label}: new tab shows the full policy`, new URL(tab.url()).pathname === `/sa/${lang}/policies/privacy-policy/` && (await tab.locator('h2').count()) >= 14, tab.url());
    ok(`${lang.toUpperCase()} ${label}: original tab keeps the card, no choice stored, nothing granted`, (await banner(page).count()) === 1 && (await page.evaluate(() => localStorage.getItem('traced-consent'))) === null && !(await page.evaluate(() => window.__tracedConsent.gtmLoaded())) && google(external).length === 0);
    await ctx.close();
  }
}
// 6b. Preferences are preserved when the policy is opened by a visitor who already chose.
{
  const { ctx, page, external } = await fresh();
  await page.goto(`${BASE}/sa/en/`); await settle(page, 800);
  await page.locator('#traced-consent [data-tc="reject"]').click(); await settle(page, 500);
  await page.locator('[data-traced-cookie-settings]').click(); await settle(page, 500);
  const [tab] = await Promise.all([ctx.waitForEvent('page'), page.locator('#traced-consent .tc-link').click()]);
  await tab.waitForLoadState('load'); await settle(tab, 1200);
  const c = await tab.evaluate(() => JSON.parse(localStorage.getItem('traced-consent')));
  ok('Existing preference kept after opening the policy (reject stays reject)', c && c.analytics === false && c.method === 'reject' && google(external).length === 0);
  await ctx.close();
}
// 8. Mobile and tablet.
for (const [name, vp, mobile] of [['en-mobile', MOBILE, true], ['ar-mobile', MOBILE, true], ['en-tablet', TABLET, true], ['ar-tablet', TABLET, true]]) {
  const { ctx, page, external } = await fresh(vp, mobile);
  const lang = name.slice(0, 2);
  await page.goto(`${BASE}/sa/${lang}/`); await settle(page);
  const g = await geometry(page);
  ok(`${name}: banner within the screen, no horizontal overflow`, g && g.left >= 10 && g.right >= 10 && !g.overflowX, g && `left ${g.left} right ${g.right} h ${g.height}`);
  ok(`${name}: covers less than 60% of the screen height`, g && g.height < vp.height * 0.6, g && `${Math.round(g.height)} of ${vp.height}`);
  ok(`${name}: buttons at least 44 px tall`, g && g.btns.every((b) => b[1] >= 44));
  ok(`${name}: nothing sent before consent`, external.length === 0);
  const links = await page.evaluate(() => [...document.querySelectorAll('#traced-consent .tc-link, #traced-consent [data-tc="manage"]')].map((n) => { const r = n.getBoundingClientRect(); return n.target === '_blank' && r.width > 0 && r.right <= innerWidth && r.left >= 0; }));
  ok(`${name}: Privacy Policy link and Manage Preferences visible, open in a new tab`, links.length === 2 && links.every(Boolean));
  if (!name.endsWith('tablet')) await shot(page, `${name === 'en-mobile' ? '3' : '4'}-${name}-banner`);
  await ctx.close();
}

// 9. The GA4 request itself. The published container is still empty, so the GTM tag "GA4 – TRACED MENA" is simulated:
//    on mena_analytics_consent_granted it loads the Google tag G-WX8FDHWF1B, as the GTM Google tag does. Every request
//    to Google Analytics is captured and ABORTED here, so nothing reaches the GA4 property.
{
  const { ctx, page, external } = await fresh();
  const hits = [];
  await ctx.route(/google-analytics\.com\/g\/collect|google\.com\/ccm\/collect|\/g\/collect/, (r) => { hits.push(r.request().url() + (r.request().postData() ? '\n' + r.request().postData() : '')); r.abort(); });
  await page.goto(`${BASE}/sa/en/pages/faqs/`); await settle(page, 400);
  await page.goto(`${BASE}/sa/en/pages/science/?utm_source=test&email=synthetic%40example.invalid#top`); await settle(page, 800);
  await page.locator('#traced-consent [data-tc="accept"]').click(); await settle(page, 2500);
  ok('GA4: query string removed from the address before Google loads, #fragment kept', await page.evaluate(() => location.search === '' && location.hash === '#top'));
  await page.evaluate(() => { const s = document.createElement('script'); s.async = true; s.src = 'https://www.googletagmanager.com/gtag/js?id=G-WX8FDHWF1B'; document.head.appendChild(s); });
  await settle(page, 8000);
  const pv = hits.filter((h) => /en=page_view/.test(h));
  const q = pv.length ? new URL(pv[0].split('\n')[0]).searchParams : new URLSearchParams();
  ok('GA4: a page_view was produced (simulated tag)', pv.length >= 1, String(hits.length));
  ok('GA4: consent in the request: gcs=G101 (analytics granted, ads denied)', q.get('gcs') === 'G101', q.get('gcs'));
  ok('GA4: gcd = all four denied by default, only analytics updated to granted', /^13q3r3q3q5/.test(q.get('gcd') || ''), q.get('gcd'));
  ok('GA4: non-personalised (npa=1)', q.get('npa') === '1');
  ok('GA4: page address sent without parameters', q.get('dl') === `${origin.replace(/:\d+$/, '')}/sa/en/pages/science/` || q.get('dl') === `${origin}/sa/en/pages/science/`, q.get('dl'));
  ok('GA4: referrer is the site origin only', !q.get('dr') || /^https?:\/\/[^/]+\/?$/.test(q.get('dr')), q.get('dr'));
  ok('GA4: no synthetic personal value or campaign tag in any Google request', !hits.concat(external).some((u) => /example\.invalid|synthetic|utm_source|email/.test(u)));
  await ctx.close();
}
await browser.close();
console.log(results.join('\n'));
console.log(failures.length ? `\n${failures.length} check(s) FAILED` : `\nAll ${results.length} checks passed.`);
process.exit(failures.length ? 1 : 0);
