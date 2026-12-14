// Phase 9 Stage A (owner request, 29 Nov 2026): TRACED MENA branding on the existing public TRACED pages.
//  1. Header and footer logo: the inline "Traced" SVG wordmark becomes the approved TRACED MENA logo
//     (/media/traced-mena-logo.png, original proportions and transparency).
//  2. Footer attribution: LinusBio MENA copyright + "Developed by KaRama IT" + "Powered by KaRama Venture
//     Studio" (EN / AR wording as supplied by the owner), replacing the copied site's "Traced Ltd." line and
//     the template author's credit.
//  3. Landing pages: each language has its own canonical/og URL and og:locale, no external sitemap, and the three
//     sample-collection option cards (owner's Arabic wording; English translation on the English landing).
//     Bilingual site (owner request, 5 Dec 2026): the 29 Nov "Arabic-only landing" (English landing replaced by a
//     redirect stub, language switch off) is reversed: /traced/ is a full English page again and both landings carry
//     the language switch. A leftover stub is restored from the pre-Phase-9 English landing in git.
// Policy, terms and other footer links are untouched. Idempotent.
//
//   node scripts/patch-traced-brand.mjs          apply
//   node scripts/patch-traced-brand.mjs --check  exit 1 if any page is not patched

import { execFileSync } from 'node:child_process';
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

import { ATTRIBUTION } from './attribution.mjs';
const FOOTER_BLOCK_START = '<div class="order-2 lg:order-1 body3 leading-[150%] text-[#737375]">';

// Owner-supplied card wording (Arabic landing page). Owner, 5 Dec 2026: the third option is collection at the
// partners' branches (was "at a Wareed branch"); the Wareed logo slot and the separate partner-branch card were removed.
// Owner, 6 Dec 2026: cards 1 and 2 also refer to partners instead of Wareed.
const CARDS_AR = [
  { title: 'جمع العينة ذاتياً في المنزل', body: 'اجمع عينة الشعر بنفسك في المنزل، ثم سلّمها في أحد فروع شركائنا المحددة أو أرسلها عبر DHL أو أرامكس.', note: 'قريباً: الدفع الإلكتروني لتكاليف الشحن.', icon: '<rect x="6" y="9" width="20" height="17" rx="2"/><path d="M6 14h20M13 9V6h6v3"/>' },
  { title: 'جمع العينة من المنزل بواسطة فريق شركائنا', body: 'سيتواصل معك فريق شركائنا لترتيب جمع العينة من منزلك واستلام قيمة الفحص.', note: '', icon: '<path d="M5 15 16 6l11 9"/><path d="M8 13v13h16V13"/><path d="M14 26v-7h4v7"/>' },
  { title: 'جمع العينة في أحد فروع شركائنا', body: 'تفضل بزيارة أحد فروع شركائنا القريبة منك لجمع عينة الشعر ودفع قيمة الفحص.', note: '', icon: '<path d="M5 12h22l-2-6H7z"/><path d="M7 12v14h18V12"/><path d="M13 26v-7h6v7"/>' },
];
// English translation of the Arabic card wording (English landing page; for the owner's review).
const CARDS_EN = [
  { ...CARDS_AR[0], title: 'Collect your sample at home yourself', body: 'Collect your hair sample yourself at home, then drop it off at a designated partner branch or send it by DHL or Aramex.', note: 'Coming soon: online payment for shipping costs.' },
  { ...CARDS_AR[1], title: 'Home collection by our partner team', body: 'Our partner team will contact you to arrange collecting the sample from your home and to receive the test payment.', note: '' },
  { ...CARDS_AR[2], title: 'Collection at a partner branch', body: 'Visit one of our partner branches near you to have your hair sample collected and pay for the test.', note: '' },
];
const CARDS_HEADING = { ar: 'طرق جمع العينة', en: 'Sample collection options' };
const cardsSection = (lang) => `<div id="traced-collection-options" class="shopify-section" ${CARDS_MARKER}><section class="w-full relative text-dark-secondary bg-light" aria-labelledby="traced-collection-options-title">
<style>#traced-collection-options .tco-grid{display:grid;gap:16px;grid-template-columns:1fr}@media(min-width:768px){#traced-collection-options .tco-grid{grid-template-columns:repeat(3,1fr);gap:24px}}#traced-collection-options .tco-card{height:100%}#traced-collection-options .tco-icon{width:40px;height:40px}#traced-collection-options .tco-note{opacity:.75}</style>
<div class="w-full max-md:px-18 md:container pt-40 md:pt-80 pb-40 md:pb-80">
<h2 id="traced-collection-options-title" class="pill pill-dark">${CARDS_HEADING[lang]}</h2>
<div class="tco-grid" style="margin-top:24px">
${(lang === 'ar' ? CARDS_AR : CARDS_EN).map((c) => `<div class="tco-card flex flex-col gap-8 bg-linear-to-r from-white/80 to-white/60 rounded-[24px] md:rounded-[32px] py-24 px-28">
<svg class="tco-icon" aria-hidden="true" focusable="false" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${c.icon}</svg>
<h3 class="h3 max-md:text-[20px]">${c.title}</h3>
<p class="body2">${c.body}</p>${c.note ? `\n<p class="body2 tco-note">${c.note}</p>` : ''}
</div>`).join('\n')}
</div>
</div>
</section></div>`;
const CARDS_END = '</section></div>';

// Last commit whose English landing was still a full page (the next one, 19ca030, replaced it with a redirect stub).
const EN_LANDING_SOURCE = '19ca030^:dist/traced/index.html';

async function* htmlFiles(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (['account', 'c', 's', 'k', 'staff', 'admin', 'lab'].includes(entry.name)) continue;
      yield* htmlFiles(full);
    } else if (entry.name === 'index.html') yield full;
  }
}

export function patchPage(html, arabic) {
  let out = html.replace(LOGO_SVG, (_m, cls) => logoImg(cls.includes('md:w-168'))).replace(LOGO_IMG, (_m, lazy) => logoImg(Boolean(lazy)));
  // max-width (owner, 14 Dec 2026): the longer operator statement must wrap before the centred LinusBio MENA logo (xl).
  const lines = ATTRIBUTION[arabic ? 'ar' : 'en'].map((l) => `<span class="block tracking-[0.01em]" style="max-width:30rem">${l}</span>`).join('\n');
  const marked = out.indexOf(`${ATTR_MARKER}>`);
  if (marked >= 0) {
    // Re-render the attribution lines so wording changes flow through (idempotent).
    const from = marked + ATTR_MARKER.length + 1;
    const end = out.indexOf('</div>', from);
    out = `${out.slice(0, from)}\n${lines}\n${out.slice(end)}`;
  } else {
    const start = out.indexOf(FOOTER_BLOCK_START);
    if (start < 0) throw new Error('footer copyright block not found');
    const end = out.indexOf('</div>', start);
    if (!/Traced Ltd\./.test(out.slice(start, end))) throw new Error('unexpected footer copyright block');
    out = `${out.slice(0, start)}<div class="order-2 lg:order-1 body3 leading-[150%] text-[#737375]" ${ATTR_MARKER}>\n${lines}\n${out.slice(end)}`;
  }
  return out;
}

export function patchLanding(html, lang) {
  const url = `${ORIGIN}/sa/${lang}/`;
  let out = html
    .replace('<link rel="canonical" href="/sa/en/">', `<link rel="canonical" href="${url}">`)
    .replace(/<meta property="og:url" content="[^"]*">/, `<meta property="og:url" content="${url}">`)
    .replace(/<link rel="sitemap"[^>]*>\n?/, '')
    // Bilingual site: the language switch is on for both landings again.
    .replace(new RegExp(`\\n\\t\\t${NO_SWITCH}|${NO_SWITCH}\\n?`), '');
  if (!/<meta property="og:locale"/.test(out)) out = out.replace(/(<meta property="og:site_name"[^>]*>)/, `$1\n<meta property="og:locale" content="${lang === 'ar' ? 'ar_SA' : 'en_US'}">`);
  const existing = out.indexOf('<div id="traced-collection-options"');
  if (existing >= 0) {
    // Re-render the section so wording, partner logo and placeholder changes flow through (still idempotent).
    const end = out.indexOf(CARDS_END, existing);
    if (end < 0) throw new Error(`collection options section is malformed on the ${lang} landing page`);
    out = `${out.slice(0, existing)}${cardsSection(lang)}${out.slice(end + CARDS_END.length)}`;
  } else {
    const anchor = out.indexOf('<div id="shopify-section-template--19983399977034__how-it-works"');
    if (anchor < 0) throw new Error(`how-it-works section not found on the ${lang} landing page`);
    out = `${out.slice(0, anchor)}${cardsSection(lang)}${out.slice(anchor)}`;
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

// Bilingual site: a leftover redirect stub on the English landing is replaced by the full English page from git; the
// branding and landing patches below then bring it up to date. The site root still opens the Arabic landing.
const enLanding = path.join(DIST, 'sa', 'en', 'index.html');
const enHtml = await readFile(enLanding, 'utf8');
if (enHtml.includes(STUB_MARKER)) {
  await write(enLanding, execFileSync('git', ['show', EN_LANDING_SOURCE], { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }), enHtml);
}
// The site root (dist/index.html) is the country and language selector since 8 Dec 2026 (scripts/site-selector.mjs).

let total = 0;
for (const base of [path.join(DIST, 'sa', 'en'), path.join(DIST, 'sa', 'ar')]) {
  for await (const file of htmlFiles(base)) {
    total++;
    const html = await readFile(file, 'utf8');
    const arabic = path.relative(DIST, file).startsWith(path.join('sa', 'ar') + path.sep);
    let next;
    try {
      next = patchPage(html, arabic);
      if (file === enLanding) next = patchLanding(next, 'en');
      if (arabic && path.relative(DIST, file) === path.join('sa', 'ar', 'index.html')) next = patchLanding(next, 'ar');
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
console.log(check ? `TRACED MENA branding present on all ${total} public TRACED pages (English and Arabic landings).` : `Branding applied to ${pending.length} file(s) (${total} public TRACED pages checked).`);
