// Terms and Conditions (owner, 5 Dec 2026): the public Terms pages (/traced/policies/terms-of-service/ and the Arabic
// one) redirected to an old LinusBio (US) Terms PDF on a third-party CDN, and their body held an older LinusBio MENA text.
// This patch replaces them with the owner-supplied "Traced Website Terms and Conditions AR-EN v1.0" document
// (scripts/terms-content.mjs), as a readable page like the privacy policy:
//   1. removes the automatic redirect;
//   2. sets the page title and heading to "Terms and Conditions" / "الشروط والأحكام";
//   3. renders the document (English on the English page, Arabic on the Arabic page) in place of the old body.
// Re-runs re-render from terms-content.mjs, so content edits flow through. Idempotent.
//
//   node scripts/patch-terms-2026-12.mjs          apply
//   node scripts/patch-terms-2026-12.mjs --check  exit 1 if a page is out of date
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TERMS } from './terms-content.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const check = process.argv.includes('--check');
const PAGES = [
  { file: 'dist/traced/policies/terms-of-service/index.html', lang: 'en' },
  { file: 'dist/ar/traced/policies/terms-of-service/index.html', lang: 'ar' },
];
const MARK = 'data-traced-terms="LBM-TRC-TC-001 v1.0"';
const REDIRECT = /<script>\s*window\.location\.replace\(\s*'https:\/\/cdn\.shopify\.com\/[^']*Terms_of_Service[^']*'\s*\);\s*<\/script>\s*/;
const TITLE = /<title>[\s\S]*?<\/title>/;
const H1 = /(<h1 class="h1 w-full md:w-\[80%\] lg:w-\[60%\] mx-auto">)[\s\S]*?(<\/h1>)/;
const ARTICLE_OPEN = '<div class="article w-full md:w-[80%] lg:w-[60%] mx-auto"';
const ARTICLE_END = '\n\t\t</div>\n\t</div>\n</section>';

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// Email and phone become links; numbers and Latin codes keep their reading order inside Arabic text.
const rich = (s) => esc(s)
  .replace(/info@tracedmena\.life/g, '<a href="mailto:info@tracedmena.life" dir="ltr">info@tracedmena.life</a>')
  .replace(/\+966554322699/g, '<a href="tel:+966554322699" dir="ltr">+966554322699</a>')
  .replace(/www\.tracedmena\.life/g, '<a href="https://www.tracedmena.life/" dir="ltr">www.tracedmena.life</a>');

function body(lang) {
  const t = TERMS;
  const out = [];
  out.push(`<p>${rich(t.intro[lang])}</p>`);
  out.push('<style>.traced-terms-meta{width:100%;border-collapse:collapse;margin:8px 0 24px}'
    + '.traced-terms-meta th{text-align:start;vertical-align:top;padding-block:8px;padding-inline:0 16px;width:30%;font-weight:600}'
    + '.traced-terms-meta td{padding-block:8px;border-bottom:1px solid rgba(0,0,0,.08)}'
    + '@media (max-width:640px){.traced-terms-meta tr,.traced-terms-meta th,.traced-terms-meta td{display:block;width:auto}'
    + '.traced-terms-meta th{padding-block:12px 0}.traced-terms-meta td{padding-block:2px 12px}}</style>');
  out.push('<table class="traced-terms-meta">'
    + t.meta.map((m) => `<tr><th scope="row">${esc(m[lang][0])}</th><td>${rich(m[lang][1])}</td></tr>`).join('')
    + '</table>');
  const [nt, nb] = t.notice[lang];
  out.push('<div role="note" style="border:1px solid #c9b77a;background:#fbf6e6;border-radius:16px;padding:16px 20px;margin:0 0 24px">'
    + `<p style="margin:0 0 6px;font-weight:600">${esc(nt)}</p><p style="margin:0">${rich(nb)}</p></div>`);
  let list = false;
  for (const b of t.blocks) {
    if (b.t === 'li' && !list) { out.push('<ul style="list-style:none;padding-inline-start:16px">'); list = true; }
    if (b.t !== 'li' && list) { out.push('</ul>'); list = false; }
    if (b.t === 'h2') out.push(`<h2 style="margin-top:32px">${esc(b[lang])}</h2>`);
    else if (b.t === 'li') out.push(`<li>${rich(b[lang])}</li>`);
    else out.push(`<p>${rich(b[lang])}</p>`);
  }
  if (list) out.push('</ul>');
  return out.join('\n');
}

function patch(html, lang) {
  html = html.replace(REDIRECT, '');
  html = html.replace(TITLE, `<title>\n\t\t\t${TERMS.title[lang]}\n &mdash; Traced</title>`);
  html = html.replace(H1, `$1\n\t\t\t${TERMS.title[lang]}\n\t\t$2`);
  const a = html.indexOf(ARTICLE_OPEN);
  if (a < 0) throw new Error('article not found');
  const b = html.indexOf(ARTICLE_END, a);
  if (b < 0) throw new Error('article end not found');
  const open = `${ARTICLE_OPEN} ${MARK} dir="${lang === 'ar' ? 'rtl' : 'ltr'}">`;
  return `${html.slice(0, a)}${open}\n${body(lang)}${html.slice(b)}`;
}

let stale = 0; let changed = 0;
for (const { file, lang } of PAGES) {
  const p = path.join(ROOT, file);
  const before = readFileSync(p, 'utf8');
  const after = patch(before, lang);
  if (after === before) continue;
  if (check) { stale++; console.error(`out of date: ${file}`); } else { writeFileSync(p, after); changed++; }
}
if (check && stale) process.exit(1);
console.log(check ? 'Terms and Conditions pages are up to date.' : `Patched ${changed} Terms page(s).`);
