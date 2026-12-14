#!/usr/bin/env node
// Privacy Policy section 15 "Cookies and website analytics" (EN/AR), APPROVED by LinusBio MENA Legal (relayed by the
// owner, 13 Dec 2026; approval register A21). Source: docs/website/PRIVACY-COOKIE-DISCLOSURE-DRAFT.md (git blob 288d6a0);
// reviewer notes removed, bracketed values as written ("2 months", "Google Ireland Limited / Google LLC").
//
// NOT PUBLISHED until analytics go-live: it describes the consent banner and Google Analytics, which are off on
// www.tracedmena.life (LIVE_HOSTS = [] in dist/traced-consent.js). Go-live, in ONE release with LIVE_HOSTS:
//   set PUBLISH = true and EFFECTIVE (e.g. { en: '20 December 2026', ar: '20 ديسمبر 2026م' }), run this script,
//   then npm run check:portal and npm test.
// Modes:
//   (none)            apply if PUBLISH, otherwise do nothing
//   --check           PUBLISH: section present and current; not PUBLISH: section absent from the public pages
//   --preview         apply regardless (Vercel PREVIEW worktrees only; effective date shown as "on publication")
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const PUBLISH = true;
export const EFFECTIVE = { en: '14 December 2026', ar: '14 ديسمبر 2026م' };

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const check = process.argv.includes('--check');
const preview = process.argv.includes('--preview');
const PAGES = { en: 'dist/sa/en/policies/privacy-policy/index.html', ar: 'dist/sa/ar/policies/privacy-policy/index.html' };
export const SECTION = {
  "en": "<h2 id=\"cookies\" style=\"scroll-margin-top:120px\">15. Cookies and website analytics</h2>\n<p>15.1 What cookies are. Cookies and similar technologies (such as browser local storage) are small pieces of information saved on your device by a website.</p>\n<p>15.2 Essential cookies and storage (always active). Our public website uses only what is strictly necessary to work and stay secure: for example, remembering your language and your cookie choice in your browser's local storage, and, in the customer account area, the security and session cookies needed to sign you in. These do not track you for analytics or advertising and cannot be switched off.</p>\n<p>15.3 Optional analytics cookies (only with your consent). If you choose \"Accept All\", LinusBio MENA uses Google Analytics 4, loaded through Google Tag Manager, to understand how our public website pages are used (for example, which pages are visited, how visitors arrive and the type of device and browser) so that we can improve the website. Until you consent, these tools are not loaded at all and no information is sent to Google.</p>\n<p>15.4 What analytics does not include. Analytics runs only on our public information pages. It never runs in the customer portal, sign-up, sign-in or registration pages, order tracking, reports, or any partner, staff, laboratory, physician or administration area. We do not send to Google or any other analytics provider your name, email address, mobile number, location, health or sample information, Kit ID, order or tracking number, report information, account identifiers or anything you type into a form. Page addresses are sent without parameters. We do not use Google Signals, advertising features, remarketing or personalised advertising, and we do not create audiences from health information or portal activity.</p>\n<p>15.5 Cookies set with your consent.</p>\n<table><thead><tr><th>Cookie</th><th>Provider</th><th>Purpose</th><th>Duration</th></tr></thead><tbody><tr><td><code dir=\"ltr\">_ga</code></td><td>Google Analytics (LinusBio MENA property)</td><td>Distinguishes browsers for statistics</td><td>up to 6 months</td></tr><tr><td><code dir=\"ltr\">_ga_WX8FDHWF1B</code></td><td>Google Analytics (LinusBio MENA property)</td><td>Keeps the session state for statistics</td><td>up to 6 months</td></tr></tbody></table>\n<p>Analytics reports are kept by Google for 2 months under our account settings, after which the detailed event data is deleted.</p>\n<p>15.6 Who processes the information. Google (Google Ireland Limited / Google LLC) processes analytics information on our behalf as a service provider under its data processing terms. Google may process this information on servers outside the Kingdom of Saudi Arabia, including in the United States and Europe. We rely on your consent and on the safeguards in Google's terms for this transfer, in line with the Personal Data Protection Law and its regulations on transfers outside the Kingdom.</p>\n<p>15.7 Your choice and how to change it. In the cookie banner you can choose \"Accept All\" or \"Reject Non-Essential\"; \"Manage Preferences\" opens this section. Closing the banner continues with essential cookies only. Your choice is kept for up to 6 months, or until we change this section in a way that needs your consent again. You can change or withdraw your consent at any time using \"Cookie Settings\" at the bottom of every page; when you withdraw, we stop analytics, delete our analytics cookies from your browser and reload the page without them. Withdrawing does not affect analytics collected before you withdrew. You can also delete cookies in your browser settings.</p>\n<p>15.8 Your rights. Your rights described in section 9 apply to analytics information. Because we do not link analytics to your name or account, we may not be able to identify your analytics data unless you give us the analytics identifier from your browser. Contact us at <a href=\"mailto:info@tracedmena.life\">info@tracedmena.life</a>.</p>",
  "ar": "<h2 id=\"cookies\" style=\"scroll-margin-top:120px\">15. ملفات تعريف الارتباط وتحليلات الموقع الإلكتروني</h2>\n<p>15.1 ما هي ملفات تعريف الارتباط. ملفات تعريف الارتباط والتقنيات المشابهة (مثل التخزين المحلي في المتصفح) هي معلومات صغيرة يحفظها الموقع الإلكتروني على جهازك.</p>\n<p>15.2 ملفات تعريف الارتباط والتخزين الأساسية (مفعّلة دائمًا). يستخدم موقعنا العام فقط ما هو ضروري لعمله وأمانه، مثل حفظ لغتك واختيارك بشأن ملفات تعريف الارتباط في التخزين المحلي لمتصفحك، وفي منطقة حساب العميل ملفات تعريف الارتباط الخاصة بالأمان والجلسة اللازمة لتسجيل دخولك. لا تُستخدم هذه الملفات لتتبعك لأغراض التحليل أو الإعلان، ولا يمكن إيقافها.</p>\n<p>15.3 ملفات تعريف الارتباط التحليلية الاختيارية (بموافقتك فقط). إذا اخترت \"قبول الكل\"، تستخدم LinusBio MENA خدمة Google Analytics 4، التي يتم تحميلها من خلال Google Tag Manager، لفهم كيفية استخدام صفحات موقعنا العامة (مثل الصفحات التي تتم زيارتها، وكيفية وصول الزوار، ونوع الجهاز والمتصفح) بهدف تحسين الموقع. وقبل موافقتك لا يتم تحميل هذه الأدوات إطلاقًا ولا تُرسل أي معلومات إلى Google.</p>\n<p>15.4 ما لا تشمله التحليلات. تعمل التحليلات على صفحات المعلومات العامة فقط، ولا تعمل أبدًا في بوابة العملاء أو صفحات إنشاء الحساب أو تسجيل الدخول أو التسجيل أو تتبع الطلبات أو التقارير أو أي منطقة خاصة بالشركاء أو الموظفين أو المختبر أو الأطباء أو الإدارة. ولا نرسل إلى Google أو أي مزود تحليلات آخر اسمك أو بريدك الإلكتروني أو رقم جوالك أو موقعك أو معلوماتك الصحية أو معلومات العينة أو معرّف المجموعة (Kit ID) أو رقم الطلب أو التتبع أو معلومات التقرير أو معرّفات الحساب أو أي بيانات تدخلها في النماذج. وتُرسل عناوين الصفحات دون أي معاملات. ولا نستخدم Google Signals أو ميزات الإعلان أو إعادة الاستهداف أو الإعلانات المخصصة، ولا ننشئ فئات جمهور بناءً على المعلومات الصحية أو النشاط في البوابة.</p>\n<p>15.5 ملفات تعريف الارتباط التي تُحفظ بموافقتك.</p>\n<table><thead><tr><th>الملف</th><th>المزود</th><th>الغرض</th><th>المدة</th></tr></thead><tbody><tr><td><code dir=\"ltr\">_ga</code></td><td>Google Analytics (حساب LinusBio MENA)</td><td>التمييز بين المتصفحات لأغراض الإحصاء</td><td>حتى 6 أشهر</td></tr><tr><td><code dir=\"ltr\">_ga_WX8FDHWF1B</code></td><td>Google Analytics (حساب LinusBio MENA)</td><td>حفظ حالة الجلسة لأغراض الإحصاء</td><td>حتى 6 أشهر</td></tr></tbody></table>\n<p>تحتفظ Google بتقارير التحليلات لمدة شهرين وفق إعدادات حسابنا، ثم تُحذف بيانات الأحداث التفصيلية.</p>\n<p>15.6 من يعالج المعلومات. تعالج Google (Google Ireland Limited / Google LLC) معلومات التحليلات نيابةً عنا بصفتها مقدّم خدمة وفق شروط معالجة البيانات الخاصة بها. وقد تعالج Google هذه المعلومات على خوادم خارج المملكة العربية السعودية، بما في ذلك الولايات المتحدة وأوروبا. ونعتمد في هذا النقل على موافقتك وعلى الضمانات الواردة في شروط Google، بما يتوافق مع نظام حماية البيانات الشخصية ولوائحه المتعلقة بالنقل خارج المملكة.</p>\n<p>15.7 اختيارك وكيفية تغييره. يمكنك في نافذة ملفات تعريف الارتباط اختيار \"قبول الكل\" أو \"رفض ملفات تعريف الارتباط غير الأساسية\"، ويفتح زر \"إدارة التفضيلات\" هذا القسم. وعند إغلاق النافذة تتابع الاستخدام بملفات تعريف الارتباط الأساسية فقط. ويُحفظ اختيارك لمدة تصل إلى 6 أشهر، أو حتى نغيّر هذا القسم بطريقة تتطلب موافقتك من جديد. ويمكنك تغيير موافقتك أو سحبها في أي وقت من خلال \"إعدادات ملفات تعريف الارتباط\" أسفل كل صفحة؛ وعند السحب نوقف التحليلات ونحذف ملفات تعريف الارتباط التحليلية من متصفحك ونعيد تحميل الصفحة بدونها. ولا يؤثر السحب على التحليلات التي جُمعت قبل ذلك. كما يمكنك حذف ملفات تعريف الارتباط من إعدادات متصفحك.</p>\n<p>15.8 حقوقك. تنطبق حقوقك الموضحة في القسم 9 على معلومات التحليلات. ولأننا لا نربط التحليلات باسمك أو حسابك، قد لا نتمكن من تحديد بياناتك التحليلية ما لم تزودنا بمعرّف التحليلات الموجود في متصفحك. للتواصل: <a href=\"mailto:info@tracedmena.life\">info@tracedmena.life</a>.</p>"
};
const V10 = {
  en: 'This is version 1.0 of this notice, effective 1 December 2026.',
  ar: 'هذا هو الإصدار 1.0 من هذا الإشعار، ويسري اعتباراً من 1 ديسمبر 2026م.',
};
const v11 = (lang, date) => lang === 'en'
  ? `This is version 1.1 of this notice, effective ${date}. Version 1.1 adds section 15 (cookies and website analytics); version 1.0 was effective 1 December 2026.`
  : `هذا هو الإصدار 1.1 من هذا الإشعار، ويسري اعتباراً من ${date}. ويضيف الإصدار 1.1 القسم 15 (ملفات تعريف الارتباط وتحليلات الموقع الإلكتروني)، وكان الإصدار 1.0 سارياً اعتباراً من 1 ديسمبر 2026م.`;
const START = '<!-- traced-privacy-cookies -->';
const END = '<!-- /traced-privacy-cookies -->';

// Exported for scripts/publish-privacy-notice.mts --check (the base notice without section 15).
export function strip(html, lang) {
  const a = html.indexOf(START);
  if (a >= 0) html = html.slice(0, html[a - 1] === '\n' ? a - 1 : a) + html.slice(html.indexOf(END) + END.length + 1);
  return html.replace(/<p>(This is version 1\.1 of this notice|هذا هو الإصدار 1\.1 من هذا الإشعار)[^<]*<\/p>/, `<p>${V10[lang]} ${lang === 'en' ? 'If we change it in a way that affects you, we will tell you before the change applies. Previous versions are kept on file.' : 'وإذا عدّلناه بما يؤثر عليك، فسنُبلغك قبل سريان التعديل. ونحتفظ بالإصدارات السابقة.'}</p>`);
}
function apply(html, lang, date) {
  html = strip(html, lang);
  if (!html.includes(V10[lang])) throw new Error(`${PAGES[lang]}: section 14 version sentence not found`);
  html = html.replace(V10[lang], v11(lang, date));
  const h14 = html.indexOf(lang === 'en' ? '<h2>14. Changes to this notice</h2>' : '14. التعديلات على هذا الإشعار</h2>');
  const end = html.indexOf('</p>', h14) + 4;
  return `${html.slice(0, end)}\n${START}\n${SECTION[lang]}\n${END}\n${html.slice(end)}`;
}

// Run only as a script, not when imported.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (PUBLISH && !EFFECTIVE) throw new Error('Set EFFECTIVE (EN and AR dates) before publishing.');
  let bad = 0; let changed = 0;
  for (const lang of ['en', 'ar']) {
    const f = path.join(ROOT, PAGES[lang]);
    const before = readFileSync(f, 'utf8');
    if (check) {
      const present = before.includes(START) && before.includes(SECTION[lang]);
      if (PUBLISH ? !(present && before === apply(before, lang, EFFECTIVE[lang])) : before.includes(START) || before.includes('id="cookies"')) { bad++; console.error(`privacy policy cookies section ${PUBLISH ? 'missing or stale' : 'published before go-live'}: ${PAGES[lang]}`); }
      continue;
    }
    if (!PUBLISH && !preview) continue;
    const date = preview ? (lang === 'en' ? 'publication' : 'تاريخ النشر') : EFFECTIVE[lang];
    const after = apply(before, lang, date);
    if (after !== before) { writeFileSync(f, after); changed++; }
  }
  if (check) { if (bad) process.exit(1); console.log(PUBLISH ? 'Privacy Policy section 15 published and current.' : 'Privacy Policy section 15 approved and held back until analytics go-live.'); }
  else console.log(!PUBLISH && !preview ? 'Privacy Policy section 15: not published (PUBLISH = false).' : `Privacy Policy section 15: ${changed} page(s) updated${preview ? ' (PREVIEW ONLY)' : ''}.`);
}
