// Phase 9 Stage A (owner request, 29 Nov 2026): TRACED MENA branding on the existing public TRACED pages.
//  1. Header and footer logo: the inline "Traced" SVG wordmark becomes the approved TRACED MENA logo
//     (/media/traced-mena-logo.png, original proportions and transparency).
//  2. Footer attribution: LinusBio MENA copyright + "Developed by KaRama IT" + "Powered by KaRama Venture
//     Studio" (EN / AR wording as supplied by the owner), replacing the copied site's "Traced Ltd." line and
//     the template author's credit.
//  3. Arabic-only landing page: /traced/ (English) becomes a redirect stub to /ar/traced/ (also redirected in
//     vercel.json); the Arabic landing gets its own canonical/og URL, Arabic og:locale, no external sitemap,
//     no language switcher, and the three sample-collection option cards (owner's wording).
// Policy, terms and other footer links are untouched. Idempotent.
//
//   node scripts/patch-traced-brand.mjs          apply
//   node scripts/patch-traced-brand.mjs --check  exit 1 if any page is not patched

import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const ORIGIN = 'https://www.tracedmena.life';
export const LOGO = '/media/traced-mena-logo.png';
export const STUB_MARKER = 'data-traced-redirect-stub';
const ATTR_MARKER = 'data-traced-attribution';
const CARDS_MARKER = 'data-traced-collection-options';
const NO_SWITCH = '<meta name="traced-language-switch" content="off">';

const LOGO_SVG = /<svg aria-hidden="true"\s+class="(w-126 h-24[^"]*)"\s+xmlns="http:\/\/www\.w3\.org\/2000\/svg" fill="none" viewBox="0 0 126 25">[\s\S]*?<\/svg>/g;
const logoImg = (footer) => footer
  ? `<img src="${LOGO}" alt="Traced MENA" width="184" height="48" style="display:block;height:clamp(40px,3.6vw,48px);width:auto" loading="lazy" decoding="async">`
  : `<img src="${LOGO}" alt="Traced MENA" width="138" height="36" style="display:block;height:36px;width:auto" decoding="async">`;
// Pages patched by an earlier run of this script: bring their logo size up to date.
const LOGO_IMG = /<img src="\/media\/traced-mena-logo\.png" alt="Traced MENA" width="\d+" height="\d+" style="[^"]*"( loading="lazy")? decoding="async">/g;

const ATTRIBUTION = {
  en: ['© 2026 LinusBio MENA. All rights reserved.', 'Developed by KaRama IT.', 'Powered by KaRama Venture Studio.'],
  ar: ['© 2026 لينوس بيو مينا. جميع الحقوق محفوظة.', 'تطوير شركة كراما لتقنية المعلومات.', 'بدعم من كراما فنتشر ستوديو.'],
};
const FOOTER_BLOCK_START = '<div class="order-2 lg:order-1 body3 leading-[150%] text-[#737375]">';

// Owner-supplied card wording (Arabic landing page only).
const CARDS = [
  { title: 'جمع العينة ذاتياً في المنزل', body: 'اجمع عينة الشعر بنفسك في المنزل، ثم سلّمها في أحد فروع وريد المحددة أو أرسلها عبر DHL أو أرامكس.', note: 'قريباً: الدفع الإلكتروني لتكاليف الشحن.', icon: '<rect x="6" y="9" width="20" height="17" rx="2"/><path d="M6 14h20M13 9V6h6v3"/>' },
  { title: 'جمع العينة من المنزل بواسطة فريق وريد', body: 'سيتواصل معك فريق وريد لترتيب جمع العينة من منزلك واستلام قيمة الفحص.', note: '', icon: '<path d="M5 15 16 6l11 9"/><path d="M8 13v13h16V13"/><path d="M14 26v-7h4v7"/>' },
  { title: 'جمع العينة في أحد فروع وريد', body: 'تفضل بزيارة أحد فروع وريد القريبة منك لجمع عينة الشعر ودفع قيمة الفحص.', note: '', icon: '<path d="M5 12h22l-2-6H7z"/><path d="M7 12v14h18V12"/><path d="M13 26v-7h6v7"/>' },
];
const cardsSection = () => `<div id="traced-collection-options" class="shopify-section" ${CARDS_MARKER}><section class="w-full relative text-dark-secondary bg-light" aria-labelledby="traced-collection-options-title">
<style>#traced-collection-options .tco-grid{display:grid;gap:16px;grid-template-columns:1fr}@media(min-width:768px){#traced-collection-options .tco-grid{grid-template-columns:repeat(3,1fr);gap:24px}}#traced-collection-options .tco-card{height:100%}#traced-collection-options .tco-icon{width:40px;height:40px}#traced-collection-options .tco-note{opacity:.75}</style>
<div class="w-full max-md:px-18 md:container pt-40 md:pt-80 pb-40 md:pb-80">
<h2 id="traced-collection-options-title" class="pill pill-dark">طرق جمع العينة</h2>
<div class="tco-grid" style="margin-top:24px">
${CARDS.map((c) => `<div class="tco-card flex flex-col gap-8 bg-linear-to-r from-white/80 to-white/60 rounded-[24px] md:rounded-[32px] py-24 px-28">
<svg class="tco-icon" aria-hidden="true" focusable="false" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${c.icon}</svg>
<h3 class="h3 max-md:text-[20px]">${c.title}</h3>
<p class="body2">${c.body}</p>${c.note ? `\n<p class="body2 tco-note">${c.note}</p>` : ''}
</div>`).join('\n')}
</div>
</div>
</section></div>`;

const STUB = `<!doctype html>
<html lang="ar" dir="rtl" ${STUB_MARKER}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Traced MENA</title>
<meta name="robots" content="noindex">
<link rel="canonical" href="${ORIGIN}/ar/traced/">
<meta http-equiv="refresh" content="0; url=/ar/traced/">
<script>location.replace("/ar/traced/" + location.search + location.hash);</script>
</head>
<body><a href="/ar/traced/">Traced MENA</a></body>
</html>
`;

async function* htmlFiles(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (['account', 'c', 's', 'k', 'staff', 'admin', 'lab', 'pilot-access'].includes(entry.name)) continue;
      yield* htmlFiles(full);
    } else if (entry.name === 'index.html') yield full;
  }
}

export function patchPage(html, arabic) {
  let out = html.replace(LOGO_SVG, (_m, cls) => logoImg(cls.includes('md:w-168'))).replace(LOGO_IMG, (_m, lazy) => logoImg(Boolean(lazy)));
  if (!out.includes(ATTR_MARKER)) {
    const start = out.indexOf(FOOTER_BLOCK_START);
    if (start < 0) throw new Error('footer copyright block not found');
    const end = out.indexOf('</div>', start);
    if (!/Traced Ltd\./.test(out.slice(start, end))) throw new Error('unexpected footer copyright block');
    const lines = ATTRIBUTION[arabic ? 'ar' : 'en'].map((l) => `<span class="block tracking-[0.01em]">${l}</span>`).join('\n');
    out = `${out.slice(0, start)}<div class="order-2 lg:order-1 body3 leading-[150%] text-[#737375]" ${ATTR_MARKER}>\n${lines}\n${out.slice(end)}`;
  }
  return out;
}

export function patchArabicLanding(html) {
  let out = html
    .replace('<link rel="canonical" href="/traced/">', `<link rel="canonical" href="${ORIGIN}/ar/traced/">`)
    .replace(/<meta property="og:url" content="[^"]*">/, `<meta property="og:url" content="${ORIGIN}/ar/traced/">`)
    .replace(/<link rel="sitemap"[^>]*>\n?/, '');
  if (!/<meta property="og:locale"/.test(out)) out = out.replace(/(<meta property="og:site_name"[^>]*>)/, `$1\n<meta property="og:locale" content="ar_SA">`);
  if (!out.includes(NO_SWITCH)) out = out.replace('<meta charset="utf-8">', `<meta charset="utf-8">\n\t\t${NO_SWITCH}`);
  if (!out.includes(CARDS_MARKER)) {
    const anchor = out.indexOf('<div id="shopify-section-template--19983399977034__how-it-works"');
    if (anchor < 0) throw new Error('how-it-works section not found on the Arabic landing page');
    out = `${out.slice(0, anchor)}${cardsSection()}${out.slice(anchor)}`;
  }
  return out;
}

const check = process.argv.includes('--check');
const pending = [];
const write = async (file, next, prev) => {
  if (next === prev) return;
  pending.push(path.relative(ROOT, file));
  if (!check) await writeFile(file, next, 'utf8');
};

// Arabic-only landing: the English landing becomes a redirect stub; the site root points to Arabic.
const enLanding = path.join(DIST, 'traced', 'index.html');
const enHtml = await readFile(enLanding, 'utf8');
await write(enLanding, enHtml.includes(STUB_MARKER) ? enHtml : STUB, enHtml);
const rootFile = path.join(DIST, 'index.html');
const rootHtml = await readFile(rootFile, 'utf8');
await write(rootFile, rootHtml.split('/traced/').join('/ar/traced/').split('/ar/ar/traced/').join('/ar/traced/'), rootHtml);

let total = 0;
for (const base of [path.join(DIST, 'traced'), path.join(DIST, 'ar', 'traced')]) {
  for await (const file of htmlFiles(base)) {
    if (file === enLanding) continue;
    total++;
    const html = await readFile(file, 'utf8');
    const arabic = path.relative(DIST, file).startsWith(`ar${path.sep}`);
    let next;
    try {
      next = patchPage(html, arabic);
      if (arabic && path.relative(DIST, file) === path.join('ar', 'traced', 'index.html')) next = patchArabicLanding(next);
    } catch (err) {
      throw new Error(`${path.relative(ROOT, file)}: ${err.message}`);
    }
    await write(file, next, html);
  }
}
if (check && pending.length) {
  for (const f of pending) console.error(`not patched: ${f}`);
  process.exit(1);
}
console.log(check ? `TRACED MENA branding present on all ${total} public TRACED pages; English landing redirects to Arabic.` : `Branding applied to ${pending.length} file(s) (${total} public TRACED pages checked).`);
