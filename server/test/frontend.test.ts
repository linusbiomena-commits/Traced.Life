import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { hasSensitiveQr } from './e2e/redact-qr.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const PORTAL_JS = path.join(ROOT, 'dist/portal/js');

function files(dir: string, ext: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(path.join(dir, e.name), ext) : e.name.endsWith(ext) ? [path.join(dir, e.name)] : []);
}

describe('portal translations', () => {
  it('English and Arabic have exactly the same keys and no empty strings', async () => {
    const en = (await import(path.join(PORTAL_JS, 'i18n/en.js'))).default as Record<string, string>;
    const ar = (await import(path.join(PORTAL_JS, 'i18n/ar.js'))).default as Record<string, string>;
    // Plural variants ("key#one", Arabic "key#two"/"key#few"…) are language-specific; every base key exists in both.
    const base = (d: Record<string, string>) => Object.keys(d).filter((k) => !k.includes('#')).sort();
    expect(base(ar)).toEqual(base(en));
    for (const d of [en, ar]) for (const k of Object.keys(d).filter((x) => x.includes('#'))) expect(d[k.split('#')[0]!], k).toBeTruthy();
    for (const [k, v] of Object.entries({ ...en, ...ar })) expect(v.trim(), k).not.toBe('');
  });

  it('Arabic strings are actually Arabic (apart from brand names and the English switch)', async () => {
    const ar = (await import(path.join(PORTAL_JS, 'i18n/ar.js'))).default as Record<string, string>;
    const allowedLatin = new Set(['app.name', 'nav.language', 'nav.languageLabel', 'reg.productValue']);
    for (const [k, v] of Object.entries(ar)) {
      if (!allowedLatin.has(k)) expect(v, k).toMatch(/[؀-ۿ]/);
    }
  });

  it('every translation key used in the portal code exists', async () => {
    const en = (await import(path.join(PORTAL_JS, 'i18n/en.js'))).default as Record<string, string>;
    const used = new Set<string>();
    for (const f of files(PORTAL_JS, '.js')) {
      for (const m of readFileSync(f, 'utf8').matchAll(/\bt\('([a-zA-Z0-9_.]+)'/g)) used.add(m[1]!);
    }
    const missing = [...used].filter((k) => !(k in en));
    expect(missing).toEqual([]);
  });
});

describe('portal pages', () => {
  it('generated pages and the TRACED navigation patch are up to date', () => {
    execFileSync(process.execPath, [path.join(ROOT, 'scripts/build-portal-pages.mjs'), '--check'], { cwd: ROOT });
    execFileSync(process.execPath, [path.join(ROOT, 'scripts/patch-traced-account-links.mjs'), '--check'], { cwd: ROOT });
  });

  it('portal pages: strict CSP, noindex, no third-party or inline scripts, correct language', () => {
    const dirs = ['account', 'c', 's', 'k', 'staff', 'admin', 'lab'].flatMap((d) => [`dist/sa/en/${d}`, `dist/sa/ar/${d}`]);
    const pages = dirs.flatMap((d) => files(path.join(ROOT, d), '.html'));
    expect(pages).toHaveLength(120); // D16: + Partner Pickups (1 × EN/AR). Migration 0025: + central inventory, MENA receipt, international shipments (3 × EN/AR). D10: staff label + admin sample-label pages removed (2 × EN/AR). Before: 18 customer/staff/QR + 13 admin (Phase 5) + 10 Phase 6 + 2 Phase 7 + 1 Phase 9 (lab reports) admin pages + 6 Phase 9 kit pages (+ Milestone 4) + 4 Milestone 5 pages (My Reports, partner reports, review queue, review record) × EN/AR
    for (const p of pages) {
      const html = readFileSync(p, 'utf8');
      const arabic = p.includes(`${path.sep}ar${path.sep}`);
      expect(html).toContain(`<html lang="${arabic ? 'ar-SA' : 'en'}" dir="${arabic ? 'rtl' : 'ltr'}"`);
      expect(html).toMatch(/http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'/);
      expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
      expect(html).not.toMatch(/<script(?![^>]*\bsrc="\/portal\/)/); // only our own module, nothing inline
      // No external URLs at all; the only absolute URLs are this site's own canonical and hreflang tags (13 Dec 2026).
      expect(html.replace(/<link rel="(?:canonical|alternate)"[^>]*href="https:\/\/www\.tracedmena\.life\/[^"]*">/g, '')).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
      expect(html).not.toMatch(/style="/);
    }
  });

  it('portal JavaScript never builds HTML from strings, logs, evals or stores personal data', () => {
    for (const f of files(PORTAL_JS, '.js')) {
      const src = readFileSync(f, 'utf8');
      const name = path.relative(ROOT, f);
      expect(src, name).not.toMatch(/\.innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
      expect(src, name).not.toMatch(/\beval\(|new Function\(/);
      expect(src, name).not.toMatch(/console\.(log|info|debug|warn|error)/);
      expect(src, name).not.toMatch(/sessionStorage|indexedDB/);
      // Only the language preference and the staff member's selected branch id (no personal data).
      for (const m of src.matchAll(/localStorage\.(?:setItem|getItem)\(([^,)]+)/g)) expect(['LANG_KEY', 'BRANCH_KEY'], name).toContain(m[1]);
    }
  });
  it('the bundled PDF viewer is the unmodified installed pdf.js build, served from the portal origin', () => {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    const installed = JSON.parse(readFileSync(path.join(ROOT, 'node_modules/pdfjs-dist/package.json'), 'utf8')).version;
    expect(pkg.dependencies?.['pdfjs-dist'] ?? pkg.devDependencies?.['pdfjs-dist']).toBe(installed);
    for (const f of ['pdf.min.mjs', 'pdf.worker.min.mjs', 'LICENSE']) {
      expect(readFileSync(path.join(ROOT, 'dist/portal/vendor/pdfjs', f)).equals(readFileSync(path.join(ROOT, 'node_modules/pdfjs-dist', f === 'LICENSE' ? f : `build/${f}`))), f).toBe(true);
    }
    const viewer = readFileSync(path.join(PORTAL_JS, 'core/pdf-viewer.js'), 'utf8');
    expect(viewer).toContain("isEvalSupported: false");
    expect(viewer).not.toMatch(/createObjectURL|window\.open/); // no blob: URL or new tab for viewing
  });
});

// Regression (owner report, 3 Dec 2026): the header logo of all 55 public pages had been rewritten to the Store packages
// by an over-broad "Shop" link patch. The logo must return home in the page's language; only the Shop / المتجر link may
// open the packages section; the public-update patch must be idempotent so a re-run can never reintroduce the defect.
describe('public website navigation', () => {
  const publicPages = files(path.join(ROOT, 'dist'), 'index.html')
    .map((f) => path.relative(ROOT, f).replace(/\\/g, '/'))
    .filter((f) => /^dist\/sa\/(en|ar)\//.test(f) && !/\/(portal|media|account|staff|admin|lab)\//.test(f));
  const LOGO = /<a\b[^>]*?\bhref="([^"]*)"[^>]*>(?:(?!<\/a>)[\s\S]){0,400}?<img\b[^>]*\bsrc="\/media\/traced-mena-logo\.png"/;
  const PACKAGES = /<a\b[^>]*\bhref="([^"]*#traced-packages)"[^>]*>((?:(?!<\/a>)[\s\S]){0,600})<\/a>/g;

  it('the header logo returns to the home page of the page language on every public page', () => {
    let withLogo = 0;
    for (const rel of publicPages) {
      const html = readFileSync(path.join(ROOT, rel), 'utf8');
      const m = LOGO.exec(html);
      if (!m) continue;
      withLogo++;
      expect(m[1], rel).toBe(rel.startsWith('dist/sa/ar/') ? '/sa/ar/' : '/sa/en/');
    }
    expect(withLogo).toBeGreaterThanOrEqual(55);
  });

  it('only the Shop / المتجر link opens the Store packages section', () => {
    let shopLinks = 0;
    for (const rel of publicPages) {
      const html = readFileSync(path.join(ROOT, rel), 'utf8');
      for (const a of html.matchAll(PACKAGES)) {
        const text = (a[2] ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        expect(text, `${rel}: ${a[1]}`).toMatch(/^(Shop|المتجر)$/);
        expect(a[1], rel).toBe(rel.startsWith('dist/sa/ar/') ? '/sa/ar/products/test/#traced-packages' : '/sa/en/products/test/#traced-packages');
        shopLinks++;
      }
    }
    expect(shopLinks).toBe(56); // 55 + the English landing, a full page again since the bilingual site (5 Dec 2026)
  });

  // Follow-up (3 Dec 2026): on phones Shop opened the Store page at the top; the packages arrived late or not at all.
  // A deferred external script was not enough (it waited ~3 s behind third-party deferred scripts), so the code is inline.
  it('every page with the packages section carries the inline anchor-scroll code exactly once, not deferred', () => {
    const withPackages = publicPages.filter((rel) => readFileSync(path.join(ROOT, rel), 'utf8').includes('id="traced-packages"'));
    expect(withPackages.sort()).toEqual(['dist/sa/ar/products/test/index.html', 'dist/sa/en/products/test/index.html']);
    const snippet = readFileSync(path.join(ROOT, 'scripts/public-snippets/anchor-scroll.js'), 'utf8').trim();
    for (const rel of withPackages) {
      const html = readFileSync(path.join(ROOT, rel), 'utf8');
      expect(html.split('<script data-traced-anchor-scroll>').length - 1, rel).toBe(1);
      expect(html, rel).toContain(`<script data-traced-anchor-scroll>${snippet}</script>`);
      expect(html.indexOf('<script data-traced-anchor-scroll>'), rel).toBeGreaterThan(html.indexOf('id="traced-packages"'));
      expect(html, rel).not.toContain('/traced-anchor-scroll.js');
    }
    expect(snippet).toContain('scrollIntoView');
    expect(snippet).not.toMatch(/<\/script|fetch\(|XMLHttpRequest|localStorage|sessionStorage|document\.cookie|innerHTML|eval\(/);
  });

  // Follow-up (3 Dec 2026): the press article folder was named "…traced™-…"; Vercel answered 404 for its encoded URL,
  // so the link on both press pages was broken. Published paths must be plain ASCII and every internal link must resolve.
  it('no published file path contains non-ASCII characters', () => {
    const odd = files(path.join(ROOT, 'dist'), '').map((f) => path.relative(ROOT, f)).filter((f) => /[^\x00-\x7f]/.test(f));
    expect(odd).toEqual([]);
  });

  it('every internal TRACED link on the public pages resolves to a published page or file', () => {
    const broken = new Set<string>();
    for (const rel of publicPages) {
      for (const m of readFileSync(path.join(ROOT, rel), 'utf8').matchAll(/href="(\/sa\/(?:en|ar)\/[^"#?]*)/g)) {
        const target = path.join(ROOT, 'dist', decodeURIComponent(m[1]!));
        const ok = [target, path.join(target, 'index.html')].some((t) => { try { return statSync(t).isFile(); } catch { return false; } });
        if (!ok) broken.add(`${rel}: ${m[1]}`);
      }
    }
    expect([...broken]).toEqual([]);
  });

  // Bilingual site (owner, 5 Dec 2026): every public page exists in English and Arabic; the English landing is a full
  // page again (not the 29 Nov redirect stub to Arabic) with the same sections as the Arabic one, and no landing turns
  // the language switch off.
  it('the whole public site is bilingual: same pages in English and Arabic, both landings full pages with the switch on', () => {
    const en = publicPages.filter((p) => p.startsWith('dist/sa/en/')).map((p) => p.replace(/^dist\/sa\/en\//, '')).sort();
    const ar = publicPages.filter((p) => p.startsWith('dist/sa/ar/')).map((p) => p.replace(/^dist\/sa\/ar\//, '')).sort();
    expect(ar).toEqual(en);
    const sections = (html: string) => [...html.matchAll(/id="(shopify-section-[^"]+|traced-[a-z-]+)"/g)].map((m) => m[1]);
    const enHome = readFileSync(path.join(ROOT, 'dist/sa/en/index.html'), 'utf8');
    const arHome = readFileSync(path.join(ROOT, 'dist/sa/ar/index.html'), 'utf8');
    expect(enHome).not.toContain('data-traced-redirect-stub');
    expect(enHome).toContain('<link rel="canonical" href="https://www.tracedmena.life/sa/en/">');
    expect(enHome).toContain('Sample collection options');
    expect(sections(enHome)).toEqual(sections(arHome));
    // Collection options (owner, 5 Dec 2026): three cards, the third at a partner branch (not "a Wareed branch"); no
    // Wareed logo slot, nearest-branch placeholder or separate partner-branch card.
    for (const [home, partner, old] of [[enHome, 'Collection at a partner branch', 'Collection at a Wareed branch'], [arHome, 'جمع العينة في أحد فروع شركائنا', 'جمع العينة في أحد فروع وريد']] as const) {
      expect(home.split('id="traced-collection-options"').length - 1).toBe(1);
      expect(home.split('class="tco-card ').length - 1).toBe(3);
      expect(home).toContain(partner);
      expect(home).not.toContain(old);
      expect(home).not.toMatch(/data-traced-placeholder|data-traced-partner-branches|tco-logo-slot/);
    }
    for (const rel of publicPages) expect(readFileSync(path.join(ROOT, rel), 'utf8'), rel).not.toContain('name="traced-language-switch" content="off"');
    const vercel = JSON.parse(readFileSync(path.join(ROOT, 'vercel.json'), 'utf8')) as { redirects?: { source: string }[] };
    expect((vercel.redirects ?? []).filter((r) => /^\/traced(\/|\/index\.html)?$/.test(r.source))).toEqual([]);
  });

  it('the public-update patch is idempotent (a re-run changes nothing)', () => {
    execFileSync(process.execPath, [path.join(ROOT, 'scripts/patch-public-update-2026-12.mjs'), '--check'], { cwd: ROOT });
  });

  it('contact email, LinkedIn and the Terms and Conditions pages (owner, 5 Dec 2026)', () => {
    execFileSync(process.execPath, [path.join(ROOT, 'scripts/patch-terms-2026-12.mjs'), '--check'], { cwd: ROOT });
    for (const rel of publicPages) {
      const html = readFileSync(path.join(ROOT, rel), 'utf8');
      expect(html, rel).not.toMatch(/LinusBio@karama\.tech/i);
      // Footer credit: site by KaRama IT, incubated by KaRama VS (6 Dec 2026); operator statement with the only link to
      // traced.life, opening in a new tab (owner, 14 Dec 2026). The US lab address and its map link are gone.
      if (html.includes('data-traced-attribution')) {
        expect(html, rel).toContain('href="https://www.karama.tech/"');
        expect(html, rel).toContain('href="https://karamavs.com/"');
        const at = html.indexOf('data-traced-attribution');
        const credit = html.slice(at, html.indexOf('</div>', at)); // the footer credit block only (other US lab mentions stay)
        expect(credit, rel).not.toMatch(/675 US-1|North Brunswick|google\.com\/maps|Test platform, developed|منصة الفحص من تطوير/);
        // Owner, 15 Dec 2026: "LinusBio" and "New Jersey, USA" in the credit are links (new tab).
        expect(credit.match(/<a href="https:\/\/www\.linusbio\.com\/" target="_blank" rel="noopener noreferrer"[^>]*>LinusBio<\/a>, Inc\./g), rel).toHaveLength(1);
        expect(credit.match(/<a href="https:\/\/maps\.app\.goo\.gl\/DyYFXNd53mdSL9VZ6" target="_blank" rel="noopener noreferrer"[^>]*>(New Jersey, USA|ولاية نيوجيرسي، الولايات المتحدة الأمريكية)<\/a>/g), rel).toHaveLength(1);
        const ar = /\/sa\/ar\//.test(rel.split(path.sep).join('/'));
        expect(html, rel).toContain(ar
          ? 'يتم بيع وتشغيل Traced في المملكة العربية السعودية بواسطة لينوس بيو مينا (LinusBio MENA)، المشغّل المعتمد لـ Traced في المملكة العربية السعودية.'
          : 'Traced in Saudi Arabia is sold and operated by LinusBio MENA, the authorized operator of Traced in the Kingdom of Saudi Arabia.');
        expect(html, rel).toContain(ar
          ? 'ويمكن للعملاء في الولايات المتحدة زيارة الموقع الإلكتروني <a href="https://traced.life/" target="_blank" rel="noopener noreferrer" data-traced-us-site dir="ltr"'
          : 'Customers in the United States can visit <a href="https://traced.life/" target="_blank" rel="noopener noreferrer" data-traced-us-site dir="ltr"');
        expect(html.split('data-traced-us-site').length - 1, rel).toBe(1);
      }
      // LinkedIn: LinusBio MENA company page (owner, 13 Dec 2026), never the LinusBio US page.
      if (html.includes('<!-- traced-social-2026-12 -->')) expect(html.split('href="https://www.linkedin.com/company/linusbio-mena/"').length - 1, rel).toBe(1);
      expect(html, rel).not.toContain('linkedin.com/company/linusbio/"');
    }
    expect(readFileSync(path.join(ROOT, 'dist/traced-enquiry.js'), 'utf8')).toContain("var TO = 'info@tracedmena.life';");
    // Owner, 6 Dec 2026: the home and Store pages and the Terms refer to partners, not Wareed.
    for (const rel of ['sa/en/index.html', 'sa/ar/index.html', 'sa/en/products/test/index.html', 'sa/ar/products/test/index.html',
      'sa/en/policies/terms-of-service/index.html', 'sa/ar/policies/terms-of-service/index.html']) {
      expect(readFileSync(path.join(ROOT, 'dist', rel), 'utf8'), rel).not.toMatch(/Wareed|وريد|فروع وريد|أطباء وريد|تطبيق وريد|فريق وريد/);
    }
    for (const [rel, title, first] of [
      ['dist/sa/en/policies/terms-of-service/index.html', 'Terms and Conditions', '1. About these Terms'],
      ['dist/sa/ar/policies/terms-of-service/index.html', 'الشروط والأحكام', '1. نبذة عن هذه الشروط'],
    ] as const) {
      const html = readFileSync(path.join(ROOT, rel), 'utf8');
      expect(html).not.toContain('window.location.replace(');
      expect(html).toContain('data-traced-terms="LBM-TRC-TC-001 v1.0"');
      expect(html).toContain(title);
      expect(html).toContain(first);
      expect(html).toContain('17. ');
      expect(html).not.toMatch(/●|LinusBio MENA Terms and Conditions/);
    }
  });

  it('packages show no pricing, Duo wording, and the US address is labelled Lab (owner, 7 Dec 2026)', () => {
    for (const lang of ['en', 'ar'] as const) {
      const rel = `sa/${lang}/products/test/index.html`;
      const html = readFileSync(path.join(ROOT, 'dist', rel), 'utf8');
      const a = html.indexOf('<!-- traced-packages-2026-12');
      const section = html.slice(a, html.indexOf('<!-- /traced-packages-2026-12 -->'));
      expect(a, rel).toBeGreaterThan(-1);
      expect(section.split('class="tpk-card"').length - 1, rel).toBe(3);
      expect(section.split('data-traced-package=').length - 1, rel).toBe(3);
      expect(section, rel).not.toMatch(/SAR|ريال|VAT|ضريبة|\d,\d{3}|price|السعر|سعر|tpk-card__price|tpk__lead|partner doctor|confirmatory|أطباء الشريك|تأكيدية/i);
      // Comparison table: five rows (tests, frequency, doctor reviews, blood panels, care coordinator).
      expect(section.split('<th scope="row">').length - 1, rel).toBe(5);
      // The copied US store data carries no price either (Open Graph, schema.org offers, inline store data).
      expect(html, rel).not.toMatch(/og:price|product:price|"offers"|priceCurrency|29900|23900|299\.0|239\.0|\$299|\$239/);
      for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) expect(() => JSON.parse(m[1]!), rel).not.toThrow();
    }
    const en = readFileSync(path.join(ROOT, 'dist/sa/en/products/test/index.html'), 'utf8');
    expect(en).toContain('<li>Two doctor reviews</li><li>One blood panel</li>');
    for (const rel of publicPages) {
      const html = readFileSync(path.join(ROOT, rel), 'utf8');
      if (!html.includes('data-traced-attribution')) continue;
      // Footer no longer names a US office or lab address (owner, 14 Dec 2026).
      expect(html, rel).not.toMatch(/>Office: |>المكتب: |>Lab: <a |>المختبر: <a /);
    }
  });
});

describe('committed evidence', () => {
  it('no screenshot contains a decodable customer QR token or MFA enrolment code', async () => {
    const shots = execFileSync('git', ['ls-files', 'docs/*.png'], { cwd: ROOT, encoding: 'utf8' }).split(/\r?\n/).filter(Boolean);
    expect(shots.length).toBeGreaterThan(100);
    const leaking: string[] = [];
    for (const f of shots) if (await hasSensitiveQr(path.join(ROOT, f))) leaking.push(f);
    expect(leaking).toEqual([]);
  }, 300_000);
});


// URL structure (owner, 8 Dec 2026): tracedmena.life/ chooses country and language; pages live under /<country>/<language>/.
// Old /traced/ and /ar/traced/ URLs are 301-redirected by middleware.ts (vercel-middleware.test.ts), never linked.
describe('country and language URL structure', () => {
  // Also the regex-escaped form (e.g. /^\/(?:ar\/)?traced\/account\//) used in page scripts.
  const OLD = /\btraced\\?\/[(a-z]|(?:href|src|action|content)="(?:https?:\/\/(?:www\.)?tracedmena\.life)?\/(?:ar\/)?traced(?:\/|")|["'`]\/ar\/traced\/|["'`]\/traced\//;
  it('no page or site script links to an old /traced/ or /ar/traced/ address', () => {
    const offenders = [...files(path.join(ROOT, 'dist'), '.html'), ...files(path.join(ROOT, 'dist'), '.js')]
      .filter((f) => !f.includes(`${path.sep}vendor${path.sep}`) && OLD.test(readFileSync(f, 'utf8')))
      .map((f) => path.relative(ROOT, f));
    expect(offenders).toEqual([]);
  });

  it('the site root is the selector: Saudi Arabia in Arabic and English, no redirect away', () => {
    const html = readFileSync(path.join(ROOT, 'dist/index.html'), 'utf8');
    expect(html).toContain('data-traced-site-selector');
    expect(html).toContain('href="/sa/ar/"');
    expect(html).toContain('href="/sa/en/"');
    expect(html).not.toMatch(/http-equiv="refresh"/);
    expect(html).toContain('<link rel="alternate" hreflang="x-default" href="https://www.tracedmena.life/">');
  });

  it('every page exists at /sa/en/ and /sa/ar/, and the old folders are gone', () => {
    for (const d of ['traced', 'ar']) expect(() => statSync(path.join(ROOT, 'dist', d)), d).toThrow();
    for (const p of ['index.html', 'products/test/index.html', 'account/sign-up/index.html', 'c/index.html', 'k/index.html', 's/index.html', 'admin/sign-in/index.html']) {
      for (const l of ['en', 'ar']) expect(statSync(path.join(ROOT, 'dist/sa', l, p)).isFile(), `${l}/${p}`).toBe(true);
    }
  });
});

describe('independent hosting, no US-store code or trackers (owner, 8 Dec 2026)', () => {
  const pages = files(path.join(ROOT, 'dist'), '.html')
    .map((f) => path.relative(ROOT, f).replace(/\\/g, '/'))
    .filter((f) => !/^dist\/(portal|media)\//.test(f));
  // Every URL a page makes the browser load: src/href (scripts, styles, icons, preloads), srcset, poster, CSS url().
  const LOADED = /<(?:script|link|img|source|video|audio|iframe|embed|object)\b[^>]*?\b(?:src|href|poster|data)=["']((?:https?:)?\/\/[^"']+)|\bsrcset=["']([^"']*\/\/[^"']+)|url\(\s*["']?((?:https?:)?\/\/[^"')]+)/gi;
  const NOT_LOADED = /<link\b[^>]*\brel=["'](?:canonical|alternate)["']/i;

  it('the cleanup and image checks pass (idempotent: a re-run changes nothing)', () => {
    for (const s of ['remove-legacy-store.mjs', 'remove-store-remnants-2026-12.mjs', 'localize-external-images.mjs', 'snapshot-reviews.mjs']) {
      execFileSync(process.execPath, [path.join(ROOT, 'scripts', s), '--check'], { cwd: ROOT, stdio: 'pipe' });
    }
  });

  it('no page loads anything from another site on page load (only same-origin and tracedmena.life)', () => {
    const external: string[] = [];
    for (const f of pages) {
      const s = readFileSync(path.join(ROOT, f), 'utf8');
      for (const m of s.matchAll(LOADED)) {
        const tag = s.slice(s.lastIndexOf('<', m.index), s.indexOf('>', m.index) + 1);
        if (NOT_LOADED.test(tag) || /^<a\b/i.test(tag)) continue;
        for (const u of (m[1] ?? m[3] ?? m[2] ?? '').split(',').map((x) => x.trim().split(/\s+/)[0] ?? '').filter((x) => /\/\//.test(x))) {
          const host = new URL(u.startsWith('//') ? `https:${u}` : u).hostname;
          if (!/(^|\.)tracedmena\.life$/.test(host)) external.push(`${f}: ${u}`);
        }
      }
    }
    expect(external).toEqual([]);
  });

  it('the YouTube video is click-to-play from youtube-nocookie.com with a local thumbnail', () => {
    const p = 'dist/sa/en/blogs/guides/spotlight-on-america-goes-inside-the-traced-lab/index.html';
    for (const f of [p, p.replace('/sa/en/', '/sa/ar/')]) {
      const s = readFileSync(path.join(ROOT, f), 'utf8');
      expect(s).toMatch(/class="traced-yt" data-yt-id="SmSiFu1V3ts"/);
      expect(s).toContain('/media/youtube-SmSiFu1V3ts.jpg');
      expect(s).toContain('<script src="/youtube-embed.js" defer></script>');
    }
    expect(readFileSync(path.join(ROOT, 'dist/youtube-embed.js'), 'utf8')).toContain('https://www.youtube-nocookie.com/embed/');
  });

  it('reviews come from the local snapshot, never live from Okendo', () => {
    const js = readFileSync(path.join(ROOT, 'dist/traced-reviews.js'), 'utf8');
    expect(js).not.toMatch(/okendo\.io/);
    expect(js).toContain("'/media/traced-reviews.json'");
    const snap = JSON.parse(readFileSync(path.join(ROOT, 'dist/media/traced-reviews.json'), 'utf8'));
    expect(snap.reviews.length).toBeGreaterThan(0);
    for (const r of snap.reviews) expect(Object.keys(r).sort()).toEqual(['body', 'dateCreated', 'helpfulCount', 'isRecommended', 'rating', 'reviewId', 'reviewer', 'title', 'unhelpfulCount']);
  });
});

describe('search and language metadata (owner, 13 Dec 2026)', () => {
  const ORIGIN = 'https://www.tracedmena.life';
  const PORTAL = /^(account|staff|admin|lab|c|s|k)\//;
  const rels = (lang: string) => files(path.join(ROOT, 'dist', 'sa', lang), '.html')
    .map((f) => path.relative(path.join(ROOT, 'dist', 'sa', lang), f).replace(/\\/g, '/'))
    .filter((f) => f.endsWith('index.html')).map((f) => f.replace(/index\.html$/, ''));
  const ar = rels('ar');
  const en = rels('en');

  it('every Arabic page has an English page at the same slug, and vice versa', () => {
    expect([...ar].sort()).toEqual([...en].sort());
  });

  it('the SEO patch is current (re-running changes nothing)', () => {
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'patch-seo-2026-12.mjs'), '--check'], { cwd: ROOT, stdio: 'pipe' });
  });

  it('each page: self canonical (full URL) and hreflang ar-SA, en-SA, x-default; no traced.life in structured data', () => {
    for (const lang of ['ar', 'en']) {
      for (const rel of lang === 'ar' ? ar : en) {
        const html = readFileSync(path.join(ROOT, 'dist', 'sa', lang, rel, 'index.html'), 'utf8');
        const where = `/sa/${lang}/${rel}`;
        const canon = [...html.matchAll(/<link rel="canonical" href="([^"]*)">/g)].map((m) => m[1]);
        expect(canon, where).toEqual([`${ORIGIN}/sa/${lang}/${rel}`]);
        expect(html, where).toContain(`<link rel="alternate" hreflang="ar-SA" href="${ORIGIN}/sa/ar/${rel}">`);
        expect(html, where).toContain(`<link rel="alternate" hreflang="en-SA" href="${ORIGIN}/sa/en/${rel}">`);
        expect(html, where).toContain(`<link rel="alternate" hreflang="x-default" href="${ORIGIN}/">`);
        if (PORTAL.test(rel)) continue;
        for (const m of html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
          expect(m[1], where).not.toMatch(/\/\/(www\.)?traced\.life/);
        }
        // Only the owner-approved footer link (data-traced-us-site, 14 Dec 2026) may point to the US site.
        expect(html.replace(/<a href="https:\/\/traced\.life\/" target="_blank" rel="noopener noreferrer" data-traced-us-site /, ''), where).not.toMatch(/<a\b[^>]*href="https?:\/\/(www\.)?traced\.life/);
        expect(html, where).toMatch(new RegExp(`<meta property="og:url" content="${ORIGIN}/sa/${lang}/${rel}">|^(?![\\s\\S]*og:url)`));
        expect(html, where).not.toMatch(/<meta property="og:site_name" content="Traced">|og:locale" content="en_US"|(?:og|product):availability/);
      }
    }
  });

  it('the sitemap lists every public page with the same alternates; robots.txt points to it', () => {
    const xml = readFileSync(path.join(ROOT, 'dist', 'sitemap.xml'), 'utf8');
    const pub = ar.filter((r) => !PORTAL.test(r));
    for (const rel of pub) {
      for (const lang of ['ar', 'en']) expect(xml).toContain(`<loc>${ORIGIN}/sa/${lang}/${rel}</loc>`);
    }
    expect(xml).toContain(`<loc>${ORIGIN}/</loc>`);
    expect(xml).not.toMatch(/\/(account|staff|admin|lab)\//);
    expect(xml.match(/hreflang="x-default"/g)?.length).toBe(pub.length * 2 + 1);
    expect(readFileSync(path.join(ROOT, 'dist', 'robots.txt'), 'utf8')).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`);
  });
});

describe('no US store or tracking traces (LinusBio US, 13 Dec 2026)', () => {
  const pages = files(path.join(ROOT, 'dist'), '.html')
    .map((f) => path.relative(ROOT, f).replace(/\\/g, '/'))
    .filter((f) => !/^dist\/(portal|media)\//.test(f) && !/^dist\/sa\/(en|ar)\/(account|staff|admin|lab|c|s|k)\//.test(f));
  const US = [/G-LGE5Q9M6YR/, /AW-18309390806/, /clarity\.ms|microsoft-clarity/i, /awin1\.com|dwin1\.com|\bawin\b/i, /130415/,
    /goaffpro/i, /seal-?subscriptions|sealapps/i, /myshopify/i, /70566805578/, /var __st\b/, /google-site-verification" content="xSyoEr6v6HyBRS/,
    /href="https:\/\/okendo\.reviews/, /linusbio-host\.s3[^"]*(?:Terms|Privacy)/, /googletagmanager|google-analytics\.com|gtag\(|fbq\(|connect\.facebook\.net/i];
  it('no page names the US analytics, ads, session recording, affiliate, subscription or Shopify accounts', () => {
    const hits: string[] = [];
    for (const f of pages) {
      const s = readFileSync(path.join(ROOT, f), 'utf8');
      for (const re of US) if (re.test(s)) hits.push(`${f}: ${re}`);
    }
    expect(hits).toEqual([]);
  });
});

describe('site identity in search results; no public prices (owner, 13 Dec 2026)', () => {
  const pub = (lang: string) => files(path.join(ROOT, 'dist', 'sa', lang), '.html')
    .filter((f) => !/[\\/](account|staff|admin|lab|c|s|k)[\\/]/.test(path.relative(path.join(ROOT, 'dist', 'sa', lang), f)));
  it('every page links the Traced mark as square PNG/ICO icons (multiples of 48 px) that exist', () => {
    for (const f of ['favicon.ico', 'favicon-48.png', 'favicon-96.png', 'favicon-192.png']) expect(statSync(path.join(ROOT, 'dist', f)).size).toBeGreaterThan(500);
    for (const f of [path.join(ROOT, 'dist', 'index.html'), ...pub('ar'), ...pub('en'), path.join(ROOT, 'dist/sa/en/account/sign-in/index.html')]) {
      const html = readFileSync(f, 'utf8');
      expect(html, f).toContain('<link rel="icon" type="image/png" sizes="48x48" href="/favicon-48.png">');
      expect(html, f).toContain('<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48">');
    }
  });
  it('the root page names the site TRACED MENA (WebSite structured data)', () => {
    const m = readFileSync(path.join(ROOT, 'dist', 'index.html'), 'utf8').match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    expect(m).not.toBeNull();
    const d = JSON.parse(m![1]!);
    expect(d['@type']).toBe('WebSite');
    expect(d.name).toBe('TRACED MENA');
    expect(d.url).toBe('https://www.tracedmena.life/');
  });
  it('package prices stay hidden until the owner approves Saudi prices (no SAR, riyal or dollar amounts)', () => {
    for (const lang of ['ar', 'en']) {
      const html = readFileSync(path.join(ROOT, 'dist', 'sa', lang, 'products', 'test', 'index.html'), 'utf8');
      const visible = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ');
      expect(visible, lang).not.toMatch(/\d[\d,.]*\s*(?:SAR|ر\.س|ريال)|(?:SAR|ر\.س)\s*\d|\$\s?\d/);
      expect(html, lang).not.toMatch(/"priceCurrency"|"price"\s*:/);
    }
  });
});

describe('US customer reviews are labelled as US reviews (owner, 13 Dec 2026)', () => {
  it('the product page says the reviews come from US customers on traced.life, in EN and AR, and keeps the reviews', () => {
    const en = readFileSync(path.join(ROOT, 'dist/sa/en/products/test/index.html'), 'utf8');
    const ar = readFileSync(path.join(ROOT, 'dist/sa/ar/products/test/index.html'), 'utf8');
    expect(en).toContain('These reviews were written by Traced customers in the United States on traced.life. They are not reviews from customers in Saudi Arabia.');
    expect(ar).toContain('كتب هذه المراجعات عملاء Traced في الولايات المتحدة');
    for (const html of [en, ar]) {
      expect(html.indexOf('data-traced-reviews-origin')).toBeLessThan(html.search(/<div\s+data-oke-widget/));
      expect(html.split('data-traced-reviews-origin').length - 1).toBe(1);
      expect(html).toContain('oke-w-reviews-list');
    }
  });
});

describe('cookie consent and LinusBio MENA analytics (owner, 13 Dec 2026)', () => {
  const all = files(path.join(ROOT, 'dist'), '.html').map((f) => path.relative(ROOT, f).replace(/\\/g, '/'));
  const portal = all.filter((f) => /^dist\/portal\//.test(f) || /^dist\/sa\/(en|ar)\/(account|staff|admin|lab|c|s|k)\//.test(f));
  const publicHtml = all.filter((f) => f === 'dist/index.html' || (/^dist\/sa\/(en|ar)\//.test(f) && !portal.includes(f)));
  const js = readFileSync(path.join(ROOT, 'dist', 'traced-consent.js'), 'utf8');

  it('every public page loads the consent script; no portal page does', () => {
    expect(publicHtml.length).toBe(57);
    expect(portal.length).toBeGreaterThan(50);
    for (const f of publicHtml) expect(readFileSync(path.join(ROOT, f), 'utf8'), f).toMatch(/<script src="\/traced-consent\.js\?v=[^"]+" defer><\/script>/);
    for (const f of portal) expect(readFileSync(path.join(ROOT, f), 'utf8'), f).not.toMatch(/traced-consent|googletagmanager|GTM-|G-WX8FDHWF1B/);
    execFileSync(process.execPath, [path.join(ROOT, 'scripts/patch-consent-2026-12.mjs'), '--check'], { cwd: ROOT });
  });

  it('footer "Cookie Settings" is in the footer of every public page, hidden until consent is active (EN/AR)', () => {
    for (const f of publicHtml.filter((x) => x !== 'dist/index.html')) {
      const html = readFileSync(path.join(ROOT, f), 'utf8');
      const label = f.startsWith('dist/sa/ar/') ? 'إعدادات ملفات تعريف الارتباط' : 'Cookie Settings';
      expect(html, f).toContain(`<button type="button" data-traced-cookie-settings hidden class="`);
      expect(html, f).toContain(`>${label}</button>`);
    }
  });

  it('only the approved MENA IDs; Google is loaded only after consent; advertising always denied', () => {
    expect(js).toContain("var GTM_ID = 'GTM-PGWWG4K9';");
    expect(js).toContain("var GA_ID = 'G-WX8FDHWF1B';");
    expect(js).toContain("var CONSENT_EVENT = 'mena_analytics_consent_granted';");
    expect(js).toMatch(/gtag\('consent', 'default', \{ analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' \}\)/);
    expect(js).not.toMatch(/ad_storage: 'granted'|ad_user_data: 'granted'|ad_personalization: 'granted'/);
    // The only googletagmanager reference sits inside startAnalytics, which runs only after an analytics "yes".
    const start = js.indexOf('function startAnalytics()');
    const end = js.indexOf('function clearAnalyticsCookies()');
    expect(js.indexOf('googletagmanager.com')).toBeGreaterThan(start);
    expect(js.indexOf('googletagmanager.com')).toBeLessThan(end);
    expect(js.split('googletagmanager.com').length - 1).toBe(1);
    expect(js.match(/startAnalytics\(\)/g)!.length).toBe(3); // definition + "accept/save with analytics" + saved consent
    // Google's documented order: consent default (top of the script), then the container snippet, then the consent
    // update, then the custom event that fires the GA4 tag.
    const body = js.slice(start, end);
    expect(js.indexOf("gtag('consent', 'default'")).toBeLessThan(start);
    expect(body.indexOf("event: 'gtm.js'")).toBeLessThan(body.indexOf("gtag('consent', 'update'"));
    expect(body.indexOf('gtm.js?id=')).toBeLessThan(body.indexOf("gtag('consent', 'update'"));
    expect(body.indexOf("gtag('consent', 'update'")).toBeLessThan(body.indexOf('event: CONSENT_EVENT'));
    // Google's tag takes the page address from the browser for its first page_view, so the query string is removed
    // from the address before Tag Manager loads.
    expect(body.indexOf('history.replaceState(history.state, \'\', location.pathname + location.hash)')).toBeGreaterThan(-1);
    expect(body.indexOf('history.replaceState')).toBeLessThan(body.indexOf('gtm.js?id='));
    // No cookieless pings: no Google tag command or url_passthrough/redaction that would send while denied.
    expect(js).not.toMatch(/gtag\('config'|gtag\('event'|gtag\('js'/);
    // Privacy Policy link and Manage Preferences open the official policy page in a new tab.
    expect(js).toContain("href: PRIVACY_URL, target: '_blank', rel: 'noopener'");
    expect(js).toContain("href: PRIVACY_URL + '#cookies', target: '_blank', rel: 'noopener'");
    expect(js).toContain("var PRIVACY_URL = '/sa/' + lang + '/policies/privacy-policy/';");
  });

  it('runs only on public marketing paths and is live only on the approved production hosts', () => {
    expect(js).toContain("var LIVE_HOSTS = ['www.tracedmena.life', 'tracedmena.life'];");
    const m = js.match(/var ALLOW = (\/.*\/);/);
    expect(m).not.toBeNull();
    const ALLOW = new Function(`return ${m![1]}`)() as RegExp;
    const ok = (p: string) => ALLOW.test(p) && !/\/(account|staff|admin|lab|c|s|k|portal|api)(\/|$)/.test(p);
    for (const p of ['/', '/sa/en/', '/sa/ar/', '/sa/en/products/test/', '/sa/ar/pages/faqs/', '/sa/en/blogs/press/', '/sa/ar/policies/privacy-policy/']) expect(ok(p), p).toBe(true);
    for (const p of ['/sa/en/account/', '/sa/en/account/sign-in/', '/sa/ar/account/sign-up/', '/sa/en/staff/', '/sa/en/admin/', '/sa/en/lab/',
      '/sa/en/c/x', '/sa/en/s/x', '/sa/en/k/TRC-SA-00001', '/portal/', '/api/v1/health', '/sa/en/unknown/', '/sa/fr/']) expect(ok(p), p).toBe(false);
  });

  it('page URLs and referrers are sanitised; no form fields or personal data are pushed', () => {
    expect(js).toContain('function sanitizedLocation() { return location.origin + location.pathname; }');
    // The only use of location.search / location.hash is the line that REMOVES the query string before Google loads.
    const stripLine = "if (location.search) { try { history.replaceState(history.state, '', location.pathname + location.hash); } catch (e) { return; } }";
    expect(js.split(stripLine).length - 1).toBe(1);
    expect(js.replace(stripLine, '')).not.toMatch(/location\.(search|hash|href)/);
    expect(js).not.toMatch(/FormData|querySelectorAll\('input|\.value\b/);
  });
});

describe('approved Privacy Policy section 15, cookies and analytics (Legal approval relayed 13 Dec 2026)', () => {
  it('EN/AR text is the approved disclosure, with no reviewer notes, and is held back until analytics go-live', async () => {
    const mod = await import(path.join(ROOT, 'scripts/patch-privacy-cookies-2026-12.mjs').replace(/\\/g, '/').replace(/^([A-Za-z]):/, 'file:///$1:') + '?test') as { PUBLISH: boolean; EFFECTIVE: unknown; SECTION: Record<'en' | 'ar', string> };
    const draft = readFileSync(path.join(ROOT, 'docs/website/PRIVACY-COOKIE-DISCLOSURE-DRAFT.md'), 'utf8');
    for (const lang of ['en', 'ar'] as const) {
      const html = mod.SECTION[lang];
      expect(html).toMatch(/^<h2 id="cookies"/);
      expect(html).not.toMatch(/\[|\]|reviewer|المراجع/);
      for (const phrase of lang === 'en'
        ? ['Google Analytics 4, loaded through Google Tag Manager', 'Until you consent, these tools are not loaded at all', 'Kit ID', 'outside the Kingdom of Saudi Arabia', 'Personal Data Protection Law', '"Cookie Settings"', '_ga_WX8FDHWF1B', 'up to 6 months', '2 months']
        : ['Google Analytics 4', 'Google Tag Manager', 'خارج المملكة العربية السعودية', 'نظام حماية البيانات الشخصية', '_ga_WX8FDHWF1B', 'حتى 6 أشهر', 'شهرين']) expect(html, `${lang}: ${phrase}`).toContain(phrase);
      // Every numbered paragraph of the approved draft is present.
      const n = (lang === 'en' ? draft.slice(0, draft.indexOf('## العربية')) : draft.slice(draft.indexOf('## العربية'))).match(/^15\.\d/gm)!.length;
      expect(html.match(/<p>15\.\d/g)!.length).toBe(n);
    }
    if (!mod.PUBLISH) {
      for (const lang of ['en', 'ar']) expect(readFileSync(path.join(ROOT, 'dist/sa', lang, 'policies/privacy-policy/index.html'), 'utf8')).not.toContain('id="cookies"');
      // Published only together with analytics: the banner must also still be off.
      expect(readFileSync(path.join(ROOT, 'dist/traced-consent.js'), 'utf8')).toContain('var LIVE_HOSTS = [];');
    }
    // Analytics may only go live with the approved policy published (and the policy only with analytics).
    expect(mod.PUBLISH).toBe(!readFileSync(path.join(ROOT, 'dist/traced-consent.js'), 'utf8').includes('var LIVE_HOSTS = [];'));
    execFileSync(process.execPath, [path.join(ROOT, 'scripts/patch-privacy-cookies-2026-12.mjs'), '--check'], { cwd: ROOT });
  });
});

