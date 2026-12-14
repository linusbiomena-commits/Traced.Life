// Live production check of the cookie consent + MENA GA4 integration (REAL Google requests, nothing intercepted).
// Run from the repo root: node scripts/verify-consent-live.cjs https://www.tracedmena.life [screenshot-dir]
// Each run that accepts sends real GA4 page views (visible in Realtime). Uses only synthetic values.
const { chromium } = require(process.cwd() + '/node_modules/playwright');
const BASE = process.argv[2] || 'https://www.tracedmena.life';
const SHOTS = process.argv[3];
const GOOGLE = /google|doubleclick|gstatic\.com\/.*gtag|googletagmanager/;
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra !== undefined ? '  (' + extra + ')' : ''}`); };
const settle = (p, ms = 2500) => p.waitForTimeout(ms);

async function newCtx(browser, vp = { width: 1366, height: 768 }) {
  const ctx = await browser.newContext({ viewport: vp, locale: 'en-US' });
  const reqs = [];
  ctx.on('request', (r) => { if (GOOGLE.test(new URL(r.url()).hostname)) reqs.push(r); });
  return { ctx, reqs };
}
const collects = (reqs) => reqs.filter((r) => /\/g\/collect/.test(r.url()));
const pageViews = (reqs) => collects(reqs).flatMap((r) => {
  const u = new URL(r.url()); const body = r.postData() || '';
  const lines = body ? body.split('\n').filter(Boolean) : [''];
  return lines.map((l) => { const p = new URLSearchParams(u.search); new URLSearchParams(l).forEach((v, k) => p.set(k, v)); return p; });
}).filter((p) => p.get('en') === 'page_view');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge' });
  const SECRET = 'livecheck-synthetic%40example.com';
  const Q = `?utm_source=livecheck&email=${SECRET}`;

  // 1. First visit: banner shown, nothing to Google.
  { const { ctx, reqs } = await newCtx(browser); const p = await ctx.newPage();
    await p.goto(`${BASE}/sa/en/pages/faqs/${Q}`, { waitUntil: 'load' }); await settle(p);
    ok('first visit: banner visible', await p.locator('#traced-consent').isVisible());
    ok('first visit: no Google request before a choice', reqs.length === 0, reqs.map((r) => r.url().slice(0, 80)).join(' | '));
    ok('first visit: no _ga cookie', !(await ctx.cookies()).some((c) => c.name.startsWith('_ga')));
    ok('first visit: Privacy Policy link -> EN policy, new tab', await p.evaluate(() => { const a = document.querySelector('#traced-consent .tc-link'); return a && a.getAttribute('href') === '/sa/en/policies/privacy-policy/' && a.target === '_blank'; }));
    ok('first visit: Manage Preferences -> #cookies, new tab', await p.evaluate(() => { const a = document.querySelector('#traced-consent [data-tc="manage"]'); return a && a.getAttribute('href') === '/sa/en/policies/privacy-policy/#cookies' && a.target === '_blank'; }));
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/live-1-en-banner.png` });
    // 2. Reject: still nothing, also after navigation.
    await p.locator('#traced-consent [data-tc="reject"]').click(); await settle(p);
    await p.goto(`${BASE}/sa/en/pages/science/`, { waitUntil: 'load' }); await settle(p);
    ok('reject: banner gone, no Google request after rejecting and navigating', !(await p.locator('#traced-consent').isVisible()) && reqs.length === 0, reqs.length);
    // 3. Change mind via footer Cookie Settings -> Accept: GTM + exactly one page_view.
    await p.locator('[data-traced-cookie-settings]').click(); await settle(p, 800);
    await p.locator('#traced-consent [data-tc="accept"]').click(); await settle(p, 5000);
    const gtm = reqs.filter((r) => /gtm\.js\?id=/.test(r.url()));
    ok('accept: only GTM-PGWWG4K9 loaded', gtm.length === 1 && gtm[0].url().includes('GTM-PGWWG4K9'), gtm.map((r) => r.url()).join(' '));
    let pv = pageViews(reqs);
    ok('accept: exactly one GA4 page_view', pv.length === 1, pv.length);
    if (pv[0]) {
      ok('accept: tid = G-WX8FDHWF1B', pv[0].get('tid') === 'G-WX8FDHWF1B');
      ok('accept: gcs=G101 (analytics granted, ads denied)', pv[0].get('gcs') === 'G101', pv[0].get('gcs'));
      ok('accept: gcd defaults denied, analytics updated', (pv[0].get('gcd') || '').startsWith('13q3r3q3q5'), pv[0].get('gcd'));
      ok('accept: npa=1', pv[0].get('npa') === '1');
      ok('accept: dl has no query', pv[0].get('dl') === `${BASE}/sa/en/pages/science/`, pv[0].get('dl'));
    }
    const ids = [...new Set(reqs.map((r) => (r.url().match(/\b(?:G|GT|AW|DC|GTM)-[A-Z0-9]{6,12}\b/g) || [])).flat())];
    ok('accept: no other Google tag IDs requested', ids.every((i) => ['GTM-PGWWG4K9', 'G-WX8FDHWF1B'].includes(i)), ids.join(','));
    ok('accept: no ads / doubleclick request', !reqs.some((r) => /doubleclick|googleadservices|\/ads\/|pagead/.test(r.url())));
    ok('accept: _ga cookie set', (await ctx.cookies()).some((c) => c.name === '_ga'));
    // 4. Returning visit with a sensitive query: one page_view, no query, no secret.
    const before = reqs.length;
    await p.goto(`${BASE}/sa/en/products/test/${Q}`, { waitUntil: "load" }); await settle(p, 10000);
    const after = reqs.slice(before); pv = pageViews(after);
    ok('returning visit: banner not shown', !(await p.locator('#traced-consent').isVisible()));
    ok('returning visit: exactly one page_view', pv.length === 1, pv.length);
    if (pv[0]) ok('returning visit: dl without query', pv[0].get('dl') === `${BASE}/sa/en/products/test/`, pv[0].get('dl'));
    const all = reqs.map((r) => r.url() + ' ' + (r.postData() || '')).join('\n');
    ok('no synthetic email or campaign value in any Google request', !/livecheck|example\.com|example%2Ecom/i.test(all));
    ok('address bar no longer shows the query', new URL(p.url()).search === '', p.url());
    // 5. Withdraw: footer Cookie Settings -> Reject: no more requests, _ga removed.
    await p.locator('[data-traced-cookie-settings]').click(); await settle(p, 800);
    await Promise.all([p.waitForEvent('load'), p.locator('#traced-consent [data-tc="reject"]').click()]); await settle(p);
    const mark = reqs.length;
    await p.goto(`${BASE}/sa/en/pages/faqs/`, { waitUntil: 'load' }); await settle(p, 4000);
    ok('withdrawal: no Google request afterwards', reqs.length === mark, reqs.length - mark);
    ok('withdrawal: _ga cookies removed', !(await ctx.cookies()).some((c) => c.name.startsWith('_ga')), (await ctx.cookies()).map((c) => c.name).join(','));
    await ctx.close(); }

  // 6. Close (X) = no consent.
  { const { ctx, reqs } = await newCtx(browser); const p = await ctx.newPage();
    await p.goto(`${BASE}/sa/en/`, { waitUntil: 'load' }); await settle(p, 1500);
    await p.locator('#traced-consent .tc-close').click(); await settle(p);
    await p.goto(`${BASE}/sa/en/pages/faqs/`, { waitUntil: 'load' }); await settle(p);
    ok('close: no Google request', reqs.length === 0, reqs.length);
    await ctx.close(); }

  // 7. Arabic.
  { const { ctx, reqs } = await newCtx(browser, { width: 390, height: 844 }); const p = await ctx.newPage();
    await p.goto(`${BASE}/sa/ar/`, { waitUntil: 'load' }); await settle(p);
    ok('AR mobile: Arabic banner', (await p.locator('#traced-consent .tc-body').textContent() || '').startsWith('نستخدم ملفات تعريف الارتباط'));
    ok('AR: policy link -> AR policy', await p.evaluate(() => document.querySelector('#traced-consent .tc-link').getAttribute('href') === '/sa/ar/policies/privacy-policy/'));
    ok('AR: nothing to Google before a choice', reqs.length === 0);
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/live-2-ar-mobile-banner.png` });
    await ctx.close(); }

  // 8. Privacy Policy section 15 live (EN/AR), no consent granted by opening it.
  { const { ctx, reqs } = await newCtx(browser); const p = await ctx.newPage();
    for (const lang of ['en', 'ar']) {
      await p.goto(`${BASE}/sa/${lang}/policies/privacy-policy/#cookies`, { waitUntil: 'load' }); await settle(p, 1500);
      const t = await p.locator('#cookies').textContent().catch(() => '');
      ok(`${lang.toUpperCase()} policy: section 15 live`, !!t && (lang === 'en' ? /^15\./.test(t.trim()) : t.includes('15')), t && t.trim().slice(0, 50));
      ok(`${lang.toUpperCase()} policy: version 1.1, effective 14 December 2026`, (await p.content()).includes(lang === 'en' ? 'version 1.1 of this notice, effective 14 December 2026' : 'الإصدار 1.1 من هذا الإشعار، ويسري اعتباراً من 14 ديسمبر 2026م'));
    }
    if (SHOTS) { await p.goto(`${BASE}/sa/en/policies/privacy-policy/#cookies`, { waitUntil: 'load' }); await settle(p, 1000); await p.screenshot({ path: `${SHOTS}/live-3-en-policy-section-15.png` }); }
    ok('policy pages: no Google request, no stored choice', reqs.length === 0 && (await p.evaluate(() => localStorage.getItem('traced-consent'))) === null);
    await ctx.close(); }

  // 9. Portals: no consent code, no Google request, even with analytics accepted on the public site.
  { const { ctx, reqs } = await newCtx(browser); const p = await ctx.newPage();
    await p.goto(`${BASE}/sa/en/`, { waitUntil: 'load' }); await settle(p, 1500);
    await p.locator('#traced-consent [data-tc="accept"]').click(); await settle(p, 4000);
    const mark = reqs.length;
    for (const path of ['/sa/en/account/sign-in/', '/sa/ar/account/sign-in/', '/sa/en/account/register/', '/sa/en/staff/', '/sa/en/lab/', '/sa/en/admin/']) {
      const r = await p.goto(`${BASE}${path}`, { waitUntil: 'load' }).catch(() => null); await settle(p, 2500);
      const html = await p.content();
      ok(`portal ${path}: no consent script / GTM in page`, !/traced-consent\.js|googletagmanager|gtag\(/.test(html), r && r.status());
    }
    ok('portals: zero Google requests', reqs.length === mark, reqs.slice(mark).map((r) => r.url().slice(0, 70)).join(' | '));
    await ctx.close(); }

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
