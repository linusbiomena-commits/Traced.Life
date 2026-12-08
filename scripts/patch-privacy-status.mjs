// Phase 9 (owner instruction, 30 Nov 2026): the public privacy-policy pages must not present outdated wording as
// the approved legal document. The copied pages (/traced/policies/privacy-policy/ and the Arabic one) immediately
// redirected to a LinusBio (US) corporate privacy-policy PDF on a third-party CDN, and their body holds an older
// LinusBio MENA policy. This patch:
//   1. removes that automatic redirect;
//   2. adds a clearly worded status notice under the heading: the TRACED MENA privacy notice is being finalised
//      (draft revision r1 of LBM-TRC-CON-001 is used only inside the restricted pilot) and the text below is an
//      earlier policy kept for reference, not the approved notice for the Traced test.
// It publishes NO new legal wording. Idempotent.
//
//   node scripts/patch-privacy-status.mjs          apply
//   node scripts/patch-privacy-status.mjs --check  exit 1 if a page is not patched

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MARKER = 'data-traced-privacy-status';
const PAGES = [
  { file: 'dist/sa/en/policies/privacy-policy/index.html', lang: 'en' },
  { file: 'dist/sa/ar/policies/privacy-policy/index.html', lang: 'ar' },
];
const TEXT = {
  en: {
    title: 'Privacy notice under review',
    body: 'The TRACED MENA privacy notice for the Traced™ test in Saudi Arabia is being finalised and has not been published yet. '
      + 'The text below is an earlier LinusBio MENA policy, kept for reference only. It is not the approved privacy notice for the Traced test. '
      + 'For any question about your information, contact info@tracedmena.life.',
  },
  ar: {
    title: 'إشعار الخصوصية قيد المراجعة',
    body: 'يجري حاليًا إعداد إشعار الخصوصية الخاص بفحص “ترايسد™” من ترايسد مينا في المملكة العربية السعودية، ولم يُنشر بعد. '
      + 'النص أدناه سياسة سابقة لشركة لينوس بيو مينا محفوظة للاطلاع فقط، وليست إشعار الخصوصية المعتمد لفحص “ترايسد”. '
      + 'لأي استفسار عن معلوماتك، تواصل معنا على info@tracedmena.life.',
  },
};
const REDIRECT = /<script>\s*window\.location\.replace\(\s*'https:\/\/cdn\.shopify\.com\/[^']*Privacy_Policy[^']*'\s*\);\s*<\/script>\s*/;
const H1_END = /(<h1 class="h1[^"]*">[\s\S]*?<\/h1>)/;

const notice = (lang) => {
  const t = TEXT[lang];
  return `\n\t\t<div ${MARKER} role="note" dir="${lang === 'ar' ? 'rtl' : 'ltr'}" class="w-full md:w-[80%] lg:w-[60%] mx-auto" `
    + 'style="border:1px solid #c9b77a;background:#fbf6e6;border-radius:16px;padding:16px 20px;line-height:1.6">'
    + `<p style="margin:0 0 6px;font-weight:600">${t.title}</p><p style="margin:0">${t.body}</p></div>`;
};

const check = process.argv.includes('--check');
let missing = 0;
for (const { file, lang } of PAGES) {
  const p = path.join(ROOT, file);
  let s = await readFile(p, 'utf8');
  // 8 Dec 2026: superseded once the approved Privacy Notice is published (scripts/publish-privacy-notice.mts).
  const done = (s.includes(MARKER) || s.includes('data-traced-privacy-notice=')) && !REDIRECT.test(s);
  if (check) {
    if (!done) { console.error(`not patched: ${file}`); missing++; }
    continue;
  }
  if (done) { console.log(`unchanged: ${file}`); continue; }
  if (s.includes('data-traced-privacy-notice=')) { console.log(`published notice, left alone: ${file}`); continue; }
  s = s.replace(REDIRECT, '');
  if (!s.includes(MARKER)) {
    if (!H1_END.test(s)) throw new Error(`no heading found in ${file}`);
    s = s.replace(H1_END, `$1${notice(lang)}`);
  }
  await writeFile(p, s);
  console.log(`patched: ${file}`);
}
if (check && missing) process.exit(1);
