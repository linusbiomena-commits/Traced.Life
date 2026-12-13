// Owner, 13 Dec 2026 (after LinusBio US flagged its tracking): nothing from the US store may remain on tracedmena.life.
// remove-legacy-store.mjs (8 Dec) already removed every tracker that ran: Google Analytics/Ads, Microsoft Clarity,
// Awin, GoAffPro, Seal Subscriptions, Klaviyo, ReelUp and Shopify analytics (Trekkie, Monorail, web pixels). What it
// left were inert traces of the copy, removed here:
//   - Shopify's analytics page state  <script id="__st">var __st={"a":<US shop id>,"pageurl":"traced.life/…"}</script>
//   - the theme's app-block markers (empty Clarity, Klaviyo and ReelUp blocks; the Okendo block keeps its styling)
//   - the review snapshot's product links to traced.life (now this site's product page)
//   - the US site's Google Search Console verification tag (it lets the US account verify tracedmena.life) and the
//     PayPal metadata tag carrying the US shop id; an empty ReelUp header block
//   - the reviews widget's "Write a Review" button (it opened the US store's Okendo account)
//   - the contact form's consent links to LinusBio (US) Terms / Privacy PDFs: the sentence already names LinusBio
//     MENA's documents, so they now open this site's own Privacy Policy and Terms of Service pages
// LinusBio MENA's own Search Console tag, when the owner supplies it, goes in OWN_SEARCH_CONSOLE (one tag per page).
// Idempotent.   node scripts/remove-store-remnants-2026-12.mjs [--check]
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const check = process.argv.includes('--check');
export const OWN_SEARCH_CONSOLE = null; // e.g. 'abc123…' from Search Console → Settings → Ownership → HTML tag
const PORTAL = /^sa[\\/](?:en|ar)[\\/](?:account|staff|admin|lab|c|s|k)(?:[\\/]|$)|^portal(?:[\\/]|$)|^media(?:[\\/]|$)/;

// Must not appear anywhere on a public page (checked after the rewrite).
export const FORBIDDEN = [
  /<script id="__st">/, /\bvar __st\s*=/, /70566805578/, /shopify:\/\/apps\//i, /myshopify/i,
  /clarity\.ms|microsoft-clarity|clarity_js/i, /klaviyo/i, /reelup/i, /goaffpro/i, /\bawin\b|awin1\.com|dwin1\.com/i, /seal-?subscriptions|sealapps/i,
  /G-LGE5Q9M6YR/, /AW-18309390806/, /googletagmanager|google-analytics\.com|gtag\(/i, /trekkie|monorail/i,
  /\/\/(?:www\.)?traced\.life\/products/, /in-context-paypal-metadata|data-shop-id/,
  /href="https:\/\/okendo\.reviews/, /linusbio-host\.s3[^"]*(?:Terms|Privacy)/,
];

function pages(dir, rel = '') {
  const out = [];
  for (const e of readdirSync(dir)) {
    const p = path.join(dir, e);
    const r = rel ? path.join(rel, e) : e;
    if (statSync(p).isDirectory()) { if (!PORTAL.test(r)) out.push(...pages(p, r)); } else if (e.endsWith('.html')) out.push(r);
  }
  return out;
}

function clean(html, rel) {
  const lang = /^sa[\\/]ar[\\/]/.test(rel) ? 'ar' : 'en';
  return html
    .replace(/<script id="__st">[\s\S]*?<\/script>\n?/g, '')
    .replace(/<!-- BEGIN app block: shopify:\/\/apps\/[^>]*?-->\s*<!-- END app block -->/g, '')
    .replace(/<!-- (?:BEGIN|END) app (?:block|snippet)[^>]*?-->/g, '')
    .replace(/(["'])\/\/(?:www\.)?traced\.life\/products\/test\1/g, `$1/sa/${lang}/products/test/$1`)
    .replace(/[ \t]*<meta id="in-context-paypal-metadata"[^>]*>\n?/g, '')
    .replace(/<div id="shopify-block-[^"]*reelup[^"]*" class="shopify-block shopify-app-block">\s*<\/div>\n?/g, '')
    .replace(/[ \t]*<meta name="google-site-verification" content="[^"]*">\n?/g, '')
    .replace(/<a href="https:\/\/okendo\.reviews\/[^"]*"[^>]*class="oke-w-writeReview oke-button">[\s\S]*?<\/a>/g, '')
    .replace(/<a href="https:\/\/linusbio-host\.s3\.[^"]*Privacy[^"]*"[^>]*>/g, `<a href="/sa/${lang}/policies/privacy-policy/">`)
    .replace(/<a href="https:\/\/linusbio-host\.s3\.[^"]*Terms[^"]*"[^>]*>/g, `<a href="/sa/${lang}/policies/terms-of-service/">`)
    .replace(/<head>\n?/, (m) => (OWN_SEARCH_CONSOLE && /^sa[\\/](?:ar|en)[\\/]index\.html$|^index\.html$/.test(rel)
      ? `${m}<meta name="google-site-verification" content="${OWN_SEARCH_CONSOLE}">\n` : m));
}

const stale = [];
const left = [];
let changed = 0;
const list = pages(DIST);
for (const rel of list) {
  const file = path.join(DIST, rel);
  const before = readFileSync(file, 'utf8');
  const after = clean(before, rel);
  for (const re of FORBIDDEN) if (re.test(after)) left.push(`${rel}: ${re}`);
  if (after === before) continue;
  if (check) stale.push(rel); else { writeFileSync(file, after); changed++; }
}
// Analytics allow-list (owner, 13 Dec 2026): across EVERY file in dist (pages, portal, scripts, media), the only Google
// tag identifiers allowed are LinusBio MENA's, and the only file allowed to load Google Tag Manager / Analytics is the
// consent-gated loader dist/traced-consent.js. Any other ID (US or unknown) or loader anywhere fails the build.
export const APPROVED_TAG_IDS = new Set(['G-WX8FDHWF1B', 'GTM-PGWWG4K9']);
export const TAG_LOADER_FILES = new Set(['traced-consent.js']);
const TAG_ID = /\b(?:G-[A-Z0-9]{8,12}|GTM-[A-Z0-9]{6,9}|AW-[0-9]{8,12}|UA-[0-9]{4,10}-[0-9]{1,4})\b/g;
const TAG_LOADER = /googletagmanager\.com|google-analytics\.com|googleadservices\.com|doubleclick\.net|clarity\.ms|connect\.facebook\.net|fbq\(|analytics\.tiktok\.com|snap\.licdn\.com/i;
function allFiles(dir, rel = '') {
  const out = [];
  for (const e of readdirSync(dir)) {
    const p = path.join(dir, e);
    const r = rel ? `${rel}/${e}` : e;
    if (statSync(p).isDirectory()) out.push(...allFiles(p, r)); else if (/\.(?:html|js|mjs|json|css|xml|txt)$/.test(e)) out.push(r);
  }
  return out;
}
for (const rel of allFiles(DIST)) {
  const s = readFileSync(path.join(DIST, rel), 'utf8');
  for (const id of s.match(TAG_ID) || []) if (!APPROVED_TAG_IDS.has(id)) left.push(`dist/${rel}: unapproved tag ID ${id}`);
  if (TAG_LOADER.test(s) && !TAG_LOADER_FILES.has(rel)) left.push(`dist/${rel}: analytics/advertising loader outside traced-consent.js`);
}
if (left.length) { console.error(`US store traces still present:\n  ${left.slice(0, 10).join('\n  ')}`); process.exit(1); }
if (check) {
  if (stale.length) { console.error(`${stale.length} page(s) still carry US store remnants, e.g. ${stale[0]}. Run node scripts/remove-store-remnants-2026-12.mjs`); process.exit(1); }
  console.log(`No US store remnants on ${list.length} public pages.`);
} else console.log(`US store remnants: ${changed} of ${list.length} public pages cleaned.`);
