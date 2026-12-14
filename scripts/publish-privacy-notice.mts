// Owner instruction (8 Dec 2026): the public Privacy Policy pages show the Privacy Notice (Part A) of the customer consent
// pack LBM-TRC-CON-001, revision v1.1 (owner's choice: the PDF v1.0 notice with the two approved changes, i.e. exactly
// what customers see at registration). The text comes VERBATIM from server/src/content/consent-pack/lbm-trc-con-001-v1.1.ts;
// this script adds no wording of its own (one owner-approved e-mail substitution, below). It replaces the old LinusBio MENA policy body and the "under review" notice.
// Each page shows its own language. Idempotent.
//
//   npx tsx scripts/publish-privacy-notice.mts          apply
//   npx tsx scripts/publish-privacy-notice.mts --check  exit 1 if a page does not hold the current text

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRIVACY_NOTICE, type Block } from '../server/src/content/consent-pack/lbm-trc-con-001-v1.1.ts';
// Section 15 (cookies and analytics, approval A21) is added on top by patch-privacy-cookies-2026-12.mjs; the check
// compares the notice without it. After an apply here, re-run that script (its own --check catches a missing section).
import { strip as stripCookies } from './patch-privacy-cookies-2026-12.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MARKER = 'data-traced-privacy-notice="LBM-TRC-CON-001 v1.1"';
const PAGES: { file: string; lang: 'en' | 'ar' }[] = [
  { file: 'dist/sa/en/policies/privacy-policy/index.html', lang: 'en' },
  { file: 'dist/sa/ar/policies/privacy-policy/index.html', lang: 'ar' },
];

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Owner decision (8 Dec 2026): the public page follows the site-wide contact rule of 5 Dec 2026, so the Data Protection
// Officer's LinusBio@KaRama.Tech becomes info@tracedmena.life here (the signed consent pack keeps its approved text).
// E-mail addresses then become links.
const text = (s: string) => esc(s).replace(/LinusBio@karama\.tech/gi, 'info@tracedmena.life').replace(/\b[a-z0-9._-]+@[a-z0-9.-]+\.[a-z]{2,}\b/gi, (m) => `<a href="mailto:${m}">${m}</a>`);

function block(b: Block, lang: 'en' | 'ar'): string {
  if (b.kind === 'heading') return `<h2>${text(b.text[lang])}</h2>`;
  if (b.kind === 'para') {
    const num = lang === 'ar' ? b.numAr ?? b.num : b.num;
    return `<p>${num ? `<strong>${esc(num)}</strong> ` : ''}${text(b.text[lang])}</p>`;
  }
  if (b.kind === 'list') {
    return `<ul>${b.items.map((i) => `<li>${esc(lang === 'ar' ? i.labelAr : i.label)} ${text(i.text[lang])}</li>`).join('')}</ul>`;
  }
  return `<div class="traced-privacy-table"><table><thead><tr>${b.head.map((h) => `<th scope="col">${text(h[lang])}</th>`).join('')}</tr></thead>`
    + `<tbody>${b.rows.map((r) => `<tr>${r.map((c) => `<td>${text(c[lang])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

const STYLE = '<style>.traced-privacy-notice h2{font-size:1.35rem;line-height:1.3;margin:2rem 0 .75rem}'
  + '.traced-privacy-notice p,.traced-privacy-notice li{margin:0 0 .9rem;line-height:1.7}'
  + '.traced-privacy-notice ul{padding-inline-start:1.25rem;list-style:disc}'
  + '.traced-privacy-table{overflow-x:auto;margin:0 0 1.25rem}'
  + '.traced-privacy-table table{border-collapse:collapse;width:100%;font-size:.95rem}'
  + '.traced-privacy-table th,.traced-privacy-table td{border:1px solid rgba(65,63,50,.2);padding:.6rem .75rem;vertical-align:top;text-align:start}'
  + '.traced-privacy-table th{background:rgba(65,63,50,.06)}</style>';

const article = (lang: 'en' | 'ar') =>
  `<div ${MARKER} class="article traced-privacy-notice w-full md:w-[80%] lg:w-[60%] mx-auto" dir="${lang === 'ar' ? 'rtl' : 'ltr'}" lang="${lang === 'ar' ? 'ar-SA' : 'en'}">`
  + `${STYLE}<h2>${esc(PRIVACY_NOTICE.title[lang])}</h2>${PRIVACY_NOTICE.blocks.map((b) => block(b, lang)).join('\n')}</div>`;

// Old body: the optional "under review" note, then the article div (it holds no nested div), up to </section>.
const OLD = /(?:<div data-traced-privacy-status[^>]*>[\s\S]*?<\/p><\/div>\s*)?<div (?:data-traced-privacy-notice="[^"]*" )?class="article[^"]*"[^>]*>[\s\S]*?<\/div>(?=\s*<\/div>\s*<\/section>)/;

const check = process.argv.includes('--check');
let bad = 0;
for (const { file, lang } of PAGES) {
  const p = path.join(ROOT, file);
  const s = await readFile(p, 'utf8');
  const next = article(lang);
  if (check) {
    if (!stripCookies(s, lang).includes(next) || s.includes('data-traced-privacy-status')) { console.error(`not current: ${file}`); bad++; }
    continue;
  }
  if (s.includes(next) && !s.includes('data-traced-privacy-status')) { console.log(`unchanged: ${file}`); continue; }
  if (!OLD.test(s)) throw new Error(`policy body not found in ${file}`);
  await writeFile(p, s.replace(OLD, () => next));
  console.log(`updated: ${file}`);
}
if (check && bad) process.exit(1);
