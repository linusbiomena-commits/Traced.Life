// Public website update (owner request, 1 Dec 2026) — LOCAL PREVIEW ONLY until the owner approves publication.
//   1. Regulatory statement: the Arabic product-status sentence about the US FDA is replaced with the owner's EXACT
//      wording; the English counterpart gets a DRAFT translation for review. Legal documents (Terms of Service) are
//      not edited piecemeal: they are replaced only by the owner's approved document.
//   2. Social links: Instagram, TikTok, Facebook and X with the owner's exact URLs. LinkedIn was removed on 1 Dec and
//      restored on 5 Dec 2026 (owner) pointing to the LinusBio (US) company page; since 13 Dec 2026 the LinusBio MENA page.
// Idempotent.   node scripts/patch-public-update-2026-12.mjs [--check]
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packagesSection } from './packages-content.mjs';
import { SOCIAL } from './social-links.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const check = process.argv.includes('--check');

// Owner's exact Arabic wording (kept verbatim, including its spacing).
export const AR_STATEMENT = 'الاختبار مصنف من قبل الجهات التنظيمية المختصة كإختبارعن التعرض البيئي و علاقته بالعافية';
// DRAFT English equivalent for the owner's review (not supplied by the owner).
export const EN_STATEMENT = 'The test is classified by the competent regulatory authorities as an environmental exposure test in relation to wellness.';
const REG = [
  ['ولم تُقيّم إدارة الغذاء والدواء الأمريكية (FDA) هذا الاختبار ولم تُوافق عليه.', `${AR_STATEMENT}.`],
  // EN_STATEMENT is a DRAFT translation awaiting the owner's approval: not applied (the published English sentence stays).
];
const LEGAL_DOCS = /policies[\\/](terms-of-service|privacy-policy|refund-policy)/;

// Social URLs live in scripts/social-links.mjs (13 Dec 2026).

const LABEL = {
  ar: { instagram: 'قم بزيارة صفحتنا على إنستغرام', tiktok: 'قم بزيارة صفحتنا على تيك توك', facebook: 'قم بزيارة صفحتنا على فيسبوك', x: 'قم بزيارة صفحتنا على منصة X', linkedin: 'قم بزيارة صفحة LinusBio MENA على LinkedIn' },
  en: { instagram: 'Visit our Instagram page', tiktok: 'Visit our TikTok page', facebook: 'Visit our Facebook page', x: 'Visit our X page', linkedin: 'Visit LinusBio MENA on LinkedIn' },
};
const ICON_CLASS = 'size-24 text-dark-primary-70 group-hover:text-dark-primary transition-colors ease-in-out duration-250';
const PATHS = {
  instagram: '<path fill="currentColor" fill-rule="evenodd" d="M8.73 8.73a4.63 4.63 0 1 1 6.54 6.54 4.63 4.63 0 0 1-6.54-6.54m2.12 6.04a3 3 0 1 0 2.3-5.54 3 3 0 0 0-2.3 5.54" clip-rule="evenodd"/><path fill="currentColor" d="M17.65 8.06a1.1 1.1 0 1 0-1.54-1.54 1.1 1.1 0 0 0 1.54 1.54"/><path fill="currentColor" fill-rule="evenodd" d="M8.29 3.05A64 64 0 0 1 12 3c2.45 0 2.75.01 3.71.05.96.05 1.61.2 2.19.42q.9.35 1.59 1.04t1.04 1.6c.22.57.37 1.22.42 2.18S21 9.56 21 12s-.01 2.75-.05 3.71a7 7 0 0 1-.42 2.19q-.35.9-1.04 1.59t-1.6 1.04a7 7 0 0 1-2.18.42c-.96.04-1.27.05-3.71.05a64 64 0 0 1-3.71-.05 7 7 0 0 1-2.19-.42 4.4 4.4 0 0 1-1.59-1.04 4.4 4.4 0 0 1-1.04-1.6 7 7 0 0 1-.42-2.18C3.01 14.75 3 14.44 3 12c0-2.45.01-2.75.05-3.71.05-.96.2-1.61.42-2.19q.35-.9 1.04-1.59t1.6-1.04a7 7 0 0 1 2.18-.42m7.35 1.62c-.95-.04-1.24-.05-3.64-.05s-2.69.01-3.64.05c-.87.04-1.35.2-1.67.31q-.59.23-1.03.68c-.32.31-.51.61-.68 1.03-.12.32-.27.8-.3 1.67-.05.95-.06 1.24-.06 3.64s.01 2.69.05 3.64c.04.87.2 1.35.31 1.67q.23.59.68 1.03.44.45 1.03.68c.32.12.8.27 1.67.3.95.05 1.24.06 3.64.06s2.69-.01 3.64-.05a5 5 0 0 0 1.67-.31q.59-.23 1.03-.68.45-.44.68-1.03c.12-.32.27-.8.3-1.67.05-.95.06-1.24.06-3.64s-.01-2.69-.05-3.64a5 5 0 0 0-.31-1.67 3 3 0 0 0-.68-1.03 3 3 0 0 0-1.03-.68c-.32-.12-.8-.27-1.67-.3" clip-rule="evenodd"/>',
  tiktok: '<path fill="currentColor" d="M16.6 5.82A4.28 4.28 0 0 1 15.54 3h-3.09v12.4a2.59 2.59 0 1 1-2.59-2.59c.27 0 .53.04.78.12V9.77a5.69 5.69 0 1 0 4.9 5.63V9.01a7.35 7.35 0 0 0 4.3 1.38V7.3a4.28 4.28 0 0 1-3.24-1.48Z"/>',
  facebook: '<path fill="currentColor" d="M22 12.06C22 6.5 17.52 2 12 2S2 6.5 2 12.06c0 5.02 3.66 9.19 8.44 9.94v-7.03H7.9v-2.91h2.54V9.84c0-2.52 1.49-3.91 3.77-3.91 1.1 0 2.24.2 2.24.2V8.6H15.2c-1.24 0-1.63.78-1.63 1.57v1.89h2.78l-.45 2.9h-2.33V22C18.34 21.25 22 17.08 22 12.06"/>',
  linkedin: '<path fill="currentColor" d="M21 4.32v15.36A1.3 1.3 0 0 1 19.68 21H4.32A1.3 1.3 0 0 1 3 19.68V4.32A1.3 1.3 0 0 1 4.32 3h15.36A1.3 1.3 0 0 1 21 4.32M8.3 9.88H5.64v8.47h2.64zm.23-2.9a1.5 1.5 0 0 0-1.51-1.54h-.05a1.54 1.54 0 0 0 0 3.07A1.5 1.5 0 0 0 8.53 7zm9.82 6.23c0-2.55-1.62-3.54-3.23-3.54a3 3 0 0 0-2.68 1.37h-.07V9.88H9.88v8.47h2.65v-4.5a1.76 1.76 0 0 1 1.59-1.9h.1c.84 0 1.46.53 1.46 1.87v4.53h2.65z"/>',
  x: '<path fill="currentColor" d="M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.32L5.47 21H2.4l7.17-8.2L2 3h6.33l4.37 5.78L17.75 3Zm-1.08 16.17h1.7L7.4 4.74H5.58l11.09 14.43Z"/>',
};
const anchor = (key, lang) => `
									<a
										href="${SOCIAL[key].replace(/&/g, '&amp;')}"
										target="_blank"
										rel="noopener noreferrer"
										aria-label="${LABEL[lang][key]}"
										class="group no-underline size-32 shrink-0 rounded-[8px] flex items-center justify-center transition-colors duration-250 ease-in-out hover:bg-background-4-50/15"
									>
<svg aria-hidden="true" class="${ICON_CLASS}" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">${PATHS[key]}</svg>
									</a>
`;
const SOCIAL_OPEN = '<div class="size-fit flex items-center justify-end gap-12 max-md:self-end">';
const MARK = '<!-- traced-social-2026-12 -->';
export const NEW_EMAIL = 'info@tracedmena.life';
const OLD_EMAIL = /LinusBio@karama\.tech/gi;

function socialBlock(html, lang) {
  const i = html.indexOf(SOCIAL_OPEN);
  if (i < 0) return html;
  const start = i + SOCIAL_OPEN.length;
  const end = html.indexOf('</div>', start);
  const inner = html.slice(start, end);
  if (!/instagram\.com|facebook\.com|linkedin\.com|tiktok\.com|x\.com/.test(inner) && !inner.includes(MARK)) return html;
  const block = `\n${MARK}${['instagram', 'tiktok', 'facebook', 'x', 'linkedin'].map((k) => anchor(k, lang)).join('')}\t\t\t\t\t`;
  return html.slice(0, start) + block + html.slice(end);
}

// 3. Science page, "Our science" glass slide over the animated background: the headline and the supporting line in
//    white with a subtle shadow for contrast on lighter frames. Only this slide (marked by the Icahn sentence).
const SCI_STYLE = 'color:#fff;text-shadow:0 1px 14px rgba(0,0,0,.35)';
function scienceSlide(html) {
  if (!currentFile.split(path.sep).join('/').includes('/pages/science/')) return html;
  const k = html.indexOf('Icahn School of Medicine at Mount Sinai');
  if (k < 0) return html;
  const H = '<p class="block h3 md:h2 max-w-803">';
  const B = '<p class="body1 text-dark-primary w-full max-w-302">';
  const h = html.lastIndexOf(H, k);
  const b = html.indexOf(B, k);
  if (h < 0 || b < 0 || k - h > 400 || b - k > 1200) return html; // already patched or unexpected layout
  const hTag = `<p class="block h3 md:h2 max-w-803" data-traced-light style="${SCI_STYLE}">`;
  const bTag = `<p class="body1 text-dark-primary w-full max-w-302" data-traced-light style="${SCI_STYLE}">`;
  return html.slice(0, h) + hTag + html.slice(h + H.length, b) + bTag + html.slice(b + B.length);
}
let currentFile = '';

// 4. Store (product page): three service packages + comparison, before the content explorer. The call-to-action fills
//    the existing enquiry form (email to LinusBio MENA); no payment, subscription or registration is connected.
const PKG_MARK = '<!-- traced-packages-2026-12';
const PKG_ANCHOR = '<div id="shopify-section-template--19983400108106__common_content_explorer_tdLAmy"';
const PKG_CSS = '<link rel="stylesheet" href="/traced-packages.css?v=20261207b">';
const FORM_OPEN = '<form id="traced-enquiry-form" class="traced-enquiry" novalidate>';
function packages(html, lang) {
  if (!currentFile.split(path.sep).join('/').includes('/products/test/')) return html;
  const END = '<!-- /traced-packages-2026-12 -->\n';
  const a = html.indexOf(PKG_MARK);
  if (a >= 0) {
    // Re-render an existing section so content edits in packages-content.mjs flow through (still idempotent).
    const start = html.lastIndexOf('\n', a);
    const b = html.indexOf(END, a);
    if (b >= 0) html = html.slice(0, start) + packagesSection(lang) + html.slice(b + END.length);
  } else {
    const i = html.indexOf(PKG_ANCHOR);
    if (i < 0) return html;
    html = html.slice(0, i) + packagesSection(lang) + html.slice(i);
  }
  html = html.replace(/<link rel="stylesheet" href="\/traced-packages\.css\?v=[^"]*">/, PKG_CSS);
  if (!html.includes(PKG_CSS)) html = html.replace('</head>', `${PKG_CSS}
</head>`);
  if (!html.includes('name="package"')) html = html.replace(FORM_OPEN, `${FORM_OPEN}<input type="hidden" name="package" value="">`);
  return html;
}

// 6. Store navigation (owner, 1 Dec 2026): the "Shop" / "المتجر" menu item opens the Store page's packages section
//    (it pointed to the home page). Only anchors whose visible text is exactly that word and whose target is the home page.
const STORE_TARGET = { en: '/sa/en/products/test/#traced-packages', ar: '/sa/ar/products/test/#traced-packages' };
function storeNav(html, lang) {
  // Fix (3 Dec 2026): the tags allowed between the anchor's opening tag and the word may NOT be another <a> or </a>.
  // The earlier pattern allowed any tags, so it started at the header LOGO anchor (href="/traced/"), crossed its </a>,
  // the <nav>/<ul>/<li> and the next <a>, reached "Shop" and rewrote the LOGO's href to the Store (all 55 pages).
  const re = /(<a\b[^>]*?\bhref=")(\/sa\/(?:en|ar)\/(?:products\/test\/)?)("[^>]*>\s*(?:<(?!\/?a\b)[^>]+>\s*)*(?:Shop|المتجر)\s*<)/g;
  return html.replace(re, (_, pre, _href, post) => `${pre}${STORE_TARGET[lang]}${post}`);
}

// 7. Header logo (fix, 3 Dec 2026): the anchor that wraps the TRACED MENA logo image always returns to the home page of
//    the page's language (/traced/ or /ar/traced/), exactly as before the Store-navigation change. Repairs the pages the
//    old storeNav pattern rewrote and keeps them correct on every re-run (idempotent).
const HOME = { en: '/sa/en/', ar: '/sa/ar/' };
function homeLogo(html, lang) {
  const re = /(<a\b[^>]*?\bhref=")([^"]*)("[^>]*>(?:(?!<\/a>)[\s\S]){0,400}?<img\b[^>]*\bsrc="\/media\/traced-mena-logo\.png")/g;
  return html.replace(re, (_, pre, _href, post) => `${pre}${HOME[lang]}${post}`);
}

// 8. Reliable Shop anchor (fix, 3 Dec 2026): /…/products/test/#traced-packages must open AT the packages, also on phones
//    (the native fragment scroll arrived 1.5–3 s late or not at all on this long page). The code in
//    scripts/public-snippets/anchor-scroll.js is INLINED right after the enquiry script: a deferred external file had to
//    wait for the slow third-party deferred scripts in <head> (sealsubscriptions, ~3 s), so it ran too late. It scrolls as
//    soon as the parser reaches it and keeps the target in place while images above it load, until load or the visitor
//    scrolls. Re-runs replace the inline copy (and the first version's external tag), so the pages always match the file.
const ANCHOR_SNIPPET = readFileSync(path.join(ROOT, 'scripts/public-snippets/anchor-scroll.js'), 'utf8').trim();
const ANCHOR_TAG = `<script data-traced-anchor-scroll>${ANCHOR_SNIPPET}</script>`;
function anchorScroll(html) {
  if (!html.includes('id="traced-packages"')) return html;
  html = html.replace(/\n?<script src="\/traced-anchor-scroll\.js[^"]*" defer><\/script>/, '');
  if (html.includes('<script data-traced-anchor-scroll>')) {
    return html.replace(/<script data-traced-anchor-scroll>[\s\S]*?<\/script>/, () => ANCHOR_TAG);
  }
  return html.replace(/(<script src="\/traced-enquiry\.js[^"]*" defer><\/script>)/, (m) => `${m}\n${ANCHOR_TAG}`);
}

// 10. No public pricing (owner, 7 Dec 2026): the Store page copied from the US store still carried the US product's
//     USD price (USD 299, subscription USD 239) in its Open Graph tags, its two schema.org Product blocks and the
//     inline store/analytics data. The og:price tags and every schema.org "offers" are removed; the inline values become
//     null / "" (scripts stay valid). Store page only; the page text itself never showed this price.
function noStorePrice(html) {
  if (!currentFile.split(path.sep).join('/').includes('/products/test/')) return html;
  html = html.replace(/<meta property="(?:og|product):price:(?:amount|currency)" content="[^"]*">\s*/g, '');
  html = html.replace(/(<script type="application\/ld\+json">)([\s\S]*?)(<\/script>)/g, (m, open, body, close) => {
    let data; try { data = JSON.parse(body); } catch { return m; }
    let removed = false;
    const strip = (v) => { if (Array.isArray(v)) v.forEach(strip); else if (v && typeof v === 'object') { if ('offers' in v) { delete v.offers; removed = true; } Object.values(v).forEach(strip); } };
    strip(data);
    return removed ? `${open}\n${JSON.stringify(data, null, 2)}\n${close}` : m;
  });
  html = html.replace(/((?:\\?")(?:[a-z_]*price[a-z_]*|amount|value)(?:\\?")\s*:\s*)(?:29900|23900|299\.0|239\.0)(?![\d.])/g, '$1null');
  html = html.replace(/("price"\s*:\s*)"(?:299|239)\.00"/g, '$1""');
  html = html.replace(/((?:Price|Value|CompareAtPrice): )"\$?\d+\.\d\d"/g, '$1""');
  return html;
}

// 10. Review origin (owner, 13 Dec 2026): the product page keeps the US customer reviews (static snapshot, no Okendo
//     connection), with a visible note so they are not read as reviews from customers in Saudi Arabia.
const REVIEWS_NOTE = {
  en: 'These reviews were written by Traced customers in the United States on traced.life. They are not reviews from customers in Saudi Arabia.',
  ar: 'كتب هذه المراجعات عملاء Traced في الولايات المتحدة على موقع traced.life، وليست مراجعات من عملاء في المملكة العربية السعودية.',
};
const REVIEWS_STYLE = 'margin:0 auto 16px;max-width:960px;padding:0 16px;font-size:14px;line-height:1.5;color:#615e50;text-align:center';
function reviewsOrigin(html, lang) {
  if (!currentFile.split(path.sep).join('/').includes('/products/test/')) return html;
  html = html.replace(/<p data-traced-reviews-origin[^>]*>[^<]*<\/p>\n?/g, '');
  return html.replace(/<div\s+data-oke-widget\b/, (m) => `<p data-traced-reviews-origin lang="${lang === 'ar' ? 'ar-SA' : 'en'}" style="${REVIEWS_STYLE}">${REVIEWS_NOTE[lang]}</p>\n${m}`);
}

function walk(dir, out = []) {
  for (const n of readdirSync(dir)) {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) { if (!['portal', 'media', 'account', 'staff', 'admin', 'lab'].includes(n)) walk(p, out); }
    else if (n === 'index.html') out.push(p);
  }
  return out;
}

const files = walk(path.join(ROOT, 'dist'));
let changed = 0; let stale = 0;
for (const f of files) {
  const rel = path.relative(ROOT, f);
  if (!/dist[\\/]sa[\\/](en|ar)[\\/]/.test(rel)) continue;
  const lang = /dist[\\/]sa[\\/]ar[\\/]/.test(rel) ? 'ar' : 'en';
  const before = readFileSync(f, 'utf8');
  let s = before;
  // The footer/FAQ phrasing is replaced everywhere; the Terms of Service body uses different phrasing and is untouched.
  for (const [from, to] of REG) s = s.split(from).join(to);
  s = socialBlock(s, lang);
  // 9. Contact email (owner, 5 Dec 2026): every LinusBio@karama.tech address becomes info@tracedmena.life.
  s = s.replace(OLD_EMAIL, NEW_EMAIL);
  s = s.replace(/traced-enquiry\.js\?v=\d+/g, 'traced-enquiry.js?v=20261205'); // enquiry form now mails NEW_EMAIL
  currentFile = rel;
  s = scienceSlide(s);
  s = packages(s, lang);
  s = reviewsOrigin(s, lang);
  s = noStorePrice(s);
  s = storeNav(s, lang);
  s = homeLogo(s, lang);
  s = anchorScroll(s);
  if (s !== before) {
    if (check) { stale++; console.error(`out of date: ${rel}`); } else { writeFileSync(f, s); changed++; }
  }
}
// 5. What We Test hero (and the grain texture): the scrape rewrote the SVG fragment references inside the theme CSS
//    data URIs, filter='url(%23b)' → filter='url("https://traced.life/cdn/shop/t/6/assets/%23b")'. The nested double
//    quotes end the data URI early, so the browser drops the whole `.oval-mask` mask declaration (computed mask: none);
//    the light overlay then hides the blurred slide image and the white element pills. Restore the original references.
const BROKEN_FRAG = /url\("https:\/\/traced\.life\/cdn\/shop\/t\/6\/assets\/(%23[a-z])"\)/g;
for (const n of ['757a41e511ee27ea5474.css', '757a41e511ee27ea5474.rtl.css']) {
  const f = path.join(ROOT, 'dist', 'media', n);
  const before = readFileSync(f, 'utf8');
  const s = before.replace(BROKEN_FRAG, 'url($1)');
  if (s !== before) {
    if (check) { stale++; console.error(`out of date: dist/media/${n}`); } else { writeFileSync(f, s); changed++; }
  }
}
if (check && stale) process.exit(1);
console.log(check ? 'Public update 2026-12 is applied.' : `Patched ${changed} page(s).`);
