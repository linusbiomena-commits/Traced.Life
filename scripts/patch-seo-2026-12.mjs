// Search and language metadata for the public site (owner request, 13 Dec 2026).
//   - Every public page under /sa/ar/ and /sa/en/ gets a self-referencing absolute canonical and hreflang tags for
//     ar-SA, en-SA and x-default (the selector at /). og:url points at the page itself.
//   - Structured data no longer names traced.life: the website and organisation are LinusBio MENA / tracedmena.life,
//     Traced is the brand, and links to traced.life pages are mapped to the matching page here (or dropped when there
//     is no matching page). Product offers (SAR price, seller LinusBio MENA, Saudi Arabia) are emitted only once the
//     owner has supplied the price: PRICE_SAR below.
//   - Body links to traced.life go to the matching page here; a link with no matching page is removed (text kept).
//   - dist/sitemap.xml lists every public page with the same hreflang alternates; dist/robots.txt points to it.
// Portal pages (account, staff, admin, lab, c, s, k) are noindex and get their tags from build-portal-pages.mjs.
// Idempotent.   node scripts/patch-seo-2026-12.mjs [--check]
import { readdirSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SOCIAL_PROFILES } from './social-links.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const check = process.argv.includes('--check');

export const ORIGIN = 'https://www.tracedmena.life';
const COUNTRY = 'sa';
const LANGS = ['ar', 'en'];
const HREFLANG = { ar: 'ar-SA', en: 'en-SA' };
const SITE_NAME = { ar: 'Traced السعودية', en: 'Traced Saudi Arabia' };
const OG_LOCALE = { ar: 'ar_SA', en: 'en_SA' };
export const ICON_LINKS = [`<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48">`, `<link rel="icon" type="image/png" sizes="48x48" href="/favicon-48.png">`, `<link rel="icon" type="image/png" sizes="96x96" href="/favicon-96.png">`, `<link rel="icon" type="image/png" sizes="192x192" href="/favicon-192.png">`];
const PORTAL_TOP = new Set(['account', 'staff', 'admin', 'lab', 'c', 's', 'k']);
// Owner to confirm the Saudi retail price (SAR, VAT included). null = no Offer in structured data yet.
export const PRICE_SAR = null;
const SOCIAL = SOCIAL_PROFILES; // scripts/social-links.mjs
const ORG_ID = `${ORIGIN}/#organization`;
const SITE_ID = `${ORIGIN}/#website`;

function publicPages(lang) {
  const base = path.join(DIST, COUNTRY, lang);
  const out = [];
  (function walk(dir, rel) {
    for (const e of readdirSync(dir)) {
      const p = path.join(dir, e);
      if (!statSync(p).isDirectory()) continue;
      if (rel === '' && PORTAL_TOP.has(e)) continue;
      walk(p, `${rel}${e}/`);
    }
    if (existsSync(path.join(dir, 'index.html'))) out.push(rel);
  })(base, '');
  return out.sort();
}
const url = (lang, rel) => `${ORIGIN}/${COUNTRY}/${lang}/${rel}`;
const pagesBy = Object.fromEntries(LANGS.map((l) => [l, new Set(publicPages(l))]));

// https://traced.life/<path>?q → the matching page here, or null when there is none.
function mapTracedLife(href, lang) {
  let u;
  try { u = new URL(href); } catch { return null; }
  if (!/^(www\.)?traced\.life$/i.test(u.hostname)) return null;
  let p = decodeURIComponent(u.pathname).replace(/™/g, '').replace(/^\/+|\/+$/g, '').toLowerCase();
  if (p === '') return url(lang, '');
  const rel = `${p}/`;
  return pagesBy[lang].has(rel) ? url(lang, rel) : null;
}
const isTracedLife = (s) => typeof s === 'string' && /^https?:\/\/(www\.)?traced\.life(\/|$|#|\?)/i.test(s);

function organization(lang) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': ORG_ID,
    name: 'LinusBio MENA',
    url: `${ORIGIN}/`,
    logo: `${ORIGIN}/media/traced-mena-logo.png`,
    email: 'info@tracedmena.life',
    areaServed: { '@type': 'Country', name: 'Saudi Arabia', identifier: 'SA' },
    brand: { '@type': 'Brand', name: 'Traced' },
    sameAs: SOCIAL,
  };
}
function website(lang) {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': SITE_ID,
    url: url(lang, ''),
    name: SITE_NAME[lang],
    inLanguage: HREFLANG[lang],
    publisher: { '@id': ORG_ID },
  };
}

function rewriteNode(node, lang, self) {
  if (Array.isArray(node)) return node.map((n) => rewriteNode(n, lang, self)).filter((n) => n !== undefined);
  if (node && typeof node === 'object') {
    const type = node['@type'];
    if (type === 'Organization' && isTracedLife(node['@id'])) return { '@id': ORG_ID };
    if (type === 'WebPage' && isTracedLife(node['@id'])) return { '@type': 'WebPage', '@id': self };
    if (type === 'ListItem') {
      const id = node.item && node.item['@id'];
      if (isTracedLife(id) && !mapTracedLife(id, lang)) return undefined;
    }
    const out = {};
    for (const [k, v] of Object.entries(node)) {
      const r = rewriteNode(v, lang, self);
      if (r !== undefined) out[k] = r;
    }
    if (type === 'Product') {
      out['@id'] = `${self}#product`;
      out.url = self;
      out.brand = { '@type': 'Brand', name: 'Traced' };
      delete out.offers;
      if (PRICE_SAR != null) {
        out.offers = {
          '@type': 'Offer', url: self, price: String(PRICE_SAR), priceCurrency: 'SAR',
          availability: 'https://schema.org/InStock', areaServed: { '@type': 'Country', name: 'Saudi Arabia', identifier: 'SA' },
          eligibleRegion: { '@type': 'Country', name: 'SA' }, seller: { '@id': ORG_ID },
        };
      }
    }
    if (type === 'BreadcrumbList' && Array.isArray(out.itemListElement)) {
      out.itemListElement.forEach((it, i) => { it.position = i + 1; });
    }
    return out;
  }
  if (isTracedLife(node)) return mapTracedLife(node, lang) || self;
  return node;
}

const LD = /<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>\s*/g;
const MARK_LD = 'data-traced-seo';

function patchPage(html, lang, rel) {
  const self = url(lang, rel);
  const other = LANGS.find((l) => l !== lang);
  // 1. canonical + hreflang (one marked block, replaces whatever was there)
  html = html.replace(/[ \t]*<link rel="canonical"[^>]*>\s*\n?/g, '')
    .replace(/[ \t]*<link rel="alternate" hreflang="[^"]*"[^>]*>\s*\n?/g, '')
    .replace(/<!-- traced-seo -->[\s\S]*?<!-- \/traced-seo -->\n?/g, '');
  const tags = [
    `<link rel="canonical" href="${self}">`,
    `<link rel="alternate" hreflang="${HREFLANG.ar}" href="${url('ar', rel)}">`,
    `<link rel="alternate" hreflang="${HREFLANG.en}" href="${url('en', rel)}">`,
    `<link rel="alternate" hreflang="x-default" href="${ORIGIN}/">`,
    // Traced mark as a crawlable square icon (Google results show it in a circle; sizes are multiples of 48 px).
    ...ICON_LINKS,
  ];
  if (!pagesBy[other].has(rel)) throw new Error(`no ${other} equivalent for /${COUNTRY}/${lang}/${rel}`);
  html = html.replace(/<head>\n?/, (m) => `${m}<!-- traced-seo -->\n${tags.join('\n')}\n<!-- /traced-seo -->\n`);
  // 2. og:url, site name, locale; no stock claim while the product page says "Coming soon" (re-add with the price)
  html = html.replace(/<meta property="og:url" content="[^"]*">/g, `<meta property="og:url" content="${self}">`)
    .replace(/<meta property="og:site_name" content="[^"]*">/g, `<meta property="og:site_name" content="${SITE_NAME[lang]}">`)
    .replace(/[ \t]*<meta property="og:locale(?::alternate)?" content="[^"]*">\n?/g, '')
    .replace(/[ \t]*<meta property="(?:og|product):availability" content="[^"]*">\n?/g, '')
    .replace(/(<meta property="og:url" content="[^"]*">)/, `$1\n<meta property="og:locale" content="${OG_LOCALE[lang]}">\n<meta property="og:locale:alternate" content="${OG_LOCALE[other]}">`);
  // 3. structured data
  const blocks = [];
  html = html.replace(LD, (m, body) => {
    let data;
    try { data = JSON.parse(body); } catch { return m; } // leave anything unparseable where it is
    if (data['@type'] === 'WebSite' || (data['@type'] === 'Organization' && !data.offers)) return '';
    blocks.push(rewriteNode(data, lang, self));
    return '';
  });
  const ld = [organization(lang), website(lang), ...blocks.filter(Boolean)]
    .map((d) => `<script type="application/ld+json" ${MARK_LD}>${JSON.stringify(d).replace(/</g, '\\u003c')}</script>`).join('\n');
  html = html.replace(/<\/head>/, `${ld}\n</head>`);
  // 4. body links to traced.life
  html = html.replace(/<a\b([^>]*?)\bhref="(https?:\/\/(?:www\.)?traced\.life[^"]*)"([^>]*)>([\s\S]*?)<\/a>/gi, (m, a, href, b, text) => {
    if (/\sdata-traced-us-site(?=[\s>])/.test(b)) return m; // owner-approved footer link to the US site (14 Dec 2026)
    const to = mapTracedLife(href.replace(/&amp;/g, '&'), lang);
    if (/traced\.life/i.test(text.replace(/<[^>]*>/g, ''))) return text; // quoted press text naming the US site: no link
    if (to) return `<a${a}href="${to.slice(ORIGIN.length)}"${b.replace(/\s*target="_blank"/, '').replace(/\s*rel="[^"]*"/, '')}>${text}</a>`;
    return text;
  });
  return html;
}

function sitemap() {
  const rels = [...pagesBy.ar].filter((r) => pagesBy.en.has(r));
  const alt = (rel) => [
    `    <xhtml:link rel="alternate" hreflang="${HREFLANG.ar}" href="${url('ar', rel)}"/>`,
    `    <xhtml:link rel="alternate" hreflang="${HREFLANG.en}" href="${url('en', rel)}"/>`,
    `    <xhtml:link rel="alternate" hreflang="x-default" href="${ORIGIN}/"/>`,
  ].join('\n');
  const entries = [`  <url>\n    <loc>${ORIGIN}/</loc>\n${alt('')}\n  </url>`];
  for (const rel of rels) for (const lang of LANGS) entries.push(`  <url>\n    <loc>${url(lang, rel)}</loc>\n${alt(rel)}\n  </url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${entries.join('\n')}\n</urlset>\n`;
}
const ROBOTS = `User-agent: *\nAllow: /\n\nSitemap: ${ORIGIN}/sitemap.xml\n`; // portal pages carry X-Robots-Tag noindex (vercel.json)

let changed = 0;
const stale = [];
function put(file, next) {
  const prev = existsSync(file) ? readFileSync(file, 'utf8') : null;
  if (prev === next) return;
  if (check) { stale.push(path.relative(ROOT, file)); return; }
  writeFileSync(file, next);
  changed++;
}
let pages = 0;
for (const lang of LANGS) {
  for (const rel of pagesBy[lang]) {
    const file = path.join(DIST, COUNTRY, lang, rel, 'index.html');
    put(file, patchPage(readFileSync(file, 'utf8'), lang, rel));
    pages++;
  }
}
put(path.join(DIST, 'sitemap.xml'), sitemap());
put(path.join(DIST, 'robots.txt'), ROBOTS);

if (check) {
  if (stale.length) { console.error(`SEO metadata out of date in ${stale.length} file(s), e.g. ${stale.slice(0, 3).join(', ')}. Run node scripts/patch-seo-2026-12.mjs`); process.exit(1); }
  console.log(`SEO metadata current on ${pages} public pages, sitemap and robots.txt.`);
} else {
  console.log(`SEO metadata: ${changed} file(s) updated (${pages} public pages, sitemap.xml, robots.txt).`);
}
