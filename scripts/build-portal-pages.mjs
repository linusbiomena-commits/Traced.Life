// Generates the static HTML shells for the customer portal (English + Arabic) into dist/.
// The page content itself is rendered by /portal/js (same files for both languages).
//
//   node scripts/build-portal-pages.mjs          write the files
//   node scripts/build-portal-pages.mjs --check  exit 1 if any generated file is out of date

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ATTRIBUTION_PLAIN as ATTRIBUTION } from './attribution.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const VERSION = '20261213b-sa'; // bump to bust browser caches of portal CSS/JS
const COUNTRY = 'sa'; // site URLs are /<country>/<language>/ (owner decision 8 Dec 2026)

export const PAGES = [
  { id: 'dashboard', dir: 'account', title: { en: 'My account', ar: 'حسابي' } },
  { id: 'sign-in', dir: 'account/sign-in', title: { en: 'Sign in', ar: 'تسجيل الدخول' } },
  { id: 'sign-up', dir: 'account/sign-up', title: { en: 'Create account', ar: 'إنشاء حساب' } },
  { id: 'verify-email', dir: 'account/verify-email', title: { en: 'Verify your email', ar: 'تأكيد البريد الإلكتروني' } },
  { id: 'forgot-password', dir: 'account/forgot-password', title: { en: 'Reset your password', ar: 'إعادة تعيين كلمة المرور' } },
  { id: 'reset-password', dir: 'account/reset-password', title: { en: 'Choose a new password', ar: 'اختر كلمة مرور جديدة' } },
  { id: 'settings', dir: 'account/settings', title: { en: 'Account settings', ar: 'إعدادات الحساب' } },
  { id: 'register', dir: 'account/register', title: { en: 'New TRACED registration', ar: 'تسجيل جديد في TRACED' } },
  { id: 'registrations', dir: 'account/registrations', title: { en: 'My orders', ar: 'طلباتي' } },
  { id: 'registration', dir: 'account/registration', title: { en: 'Registration details', ar: 'تفاصيل التسجيل' } },
  { id: 'qr-info', dir: 'c', title: { en: 'TRACED collection QR code', ar: 'رمز QR لجمع عينة TRACED' } },
  // D16 (6 Dec 2026): the "Staff portal" is the Partner Portal; URLs (/staff/...) unchanged for bookmarks and QR workflows.
  { id: 'staff-dashboard', dir: 'staff', title: { en: 'Partner Portal', ar: 'بوابة الشركاء' } },
  { id: 'staff-sign-in', dir: 'staff/sign-in', title: { en: 'Partner Portal sign in', ar: 'تسجيل الدخول إلى بوابة الشركاء' } },
  { id: 'staff-scan', dir: 'staff/scan', title: { en: 'Scan QR code', ar: 'مسح رمز QR' } },
  { id: 'staff-history', dir: 'staff/history', title: { en: 'Collection history', ar: 'سجل جمع العينات' } },
  { id: 'staff-settings', dir: 'staff/settings', title: { en: 'Partner Portal settings', ar: 'إعدادات بوابة الشركاء' } },
  { id: 'staff-accept-invite', dir: 'staff/accept-invite', title: { en: 'Set up your account', ar: 'إعداد حسابك' } },
  { id: 'admin-accept-invite', dir: 'admin/accept-invite', title: { en: 'Set up your account', ar: 'إعداد حسابك' } },
  { id: 'admin-dashboard', dir: 'admin', title: { en: 'Admin dashboard', ar: 'لوحة الإدارة' } },
  { id: 'admin-sign-in', dir: 'admin/sign-in', title: { en: 'Admin sign in', ar: 'تسجيل دخول الإدارة' } },
  { id: 'admin-mfa', dir: 'admin/two-step', title: { en: 'Two-step verification', ar: 'التحقق بخطوتين' } },
  { id: 'admin-registrations', dir: 'admin/registrations', title: { en: 'Registrations', ar: 'التسجيلات' } },
  { id: 'admin-registration', dir: 'admin/registration', title: { en: 'Registration record', ar: 'سجل التسجيل' } },
  { id: 'admin-customer', dir: 'admin/customer', title: { en: 'Customer account', ar: 'حساب العميل' } },
  { id: 'admin-staff', dir: 'admin/staff', title: { en: 'Staff', ar: 'الموظفون' } },
  { id: 'admin-staff-member', dir: 'admin/staff-member', title: { en: 'Staff account', ar: 'حساب الموظف' } },
  { id: 'admin-branches', dir: 'admin/branches', title: { en: 'Collection branches', ar: 'فروع جمع العينات' } },
  { id: 'admin-instructions', dir: 'admin/instructions', title: { en: 'Collection instructions', ar: 'تعليمات جمع العينات' } },
  { id: 'admin-emails', dir: 'admin/emails', title: { en: 'Email delivery', ar: 'تسليم البريد الإلكتروني' } },
  { id: 'admin-audit', dir: 'admin/audit', title: { en: 'Audit log', ar: 'سجل التدقيق' } },
  { id: 'admin-settings', dir: 'admin/settings', title: { en: 'Admin settings', ar: 'إعدادات المسؤول' } },
  { id: 'admin-integrity', dir: 'admin/audit-integrity', title: { en: 'Audit integrity', ar: 'سلامة سجل التدقيق' } },
  { id: 'admin-exports', dir: 'admin/exports', title: { en: 'Personal-data export', ar: 'تصدير البيانات الشخصية' } },
  { id: 'sample-info', dir: 's', title: { en: 'TRACED sample label', ar: 'ملصق عينة TRACED' } },
  { id: 'staff-samples', dir: 'staff/samples', title: { en: 'Samples', ar: 'العينات' } },
  { id: 'lab-dashboard', dir: 'lab', title: { en: 'Laboratory portal', ar: 'بوابة المختبر' } },
  { id: 'lab-sign-in', dir: 'lab/sign-in', title: { en: 'Laboratory sign in', ar: 'تسجيل دخول المختبر' } },
  { id: 'lab-scan', dir: 'lab/scan', title: { en: 'Scan sample', ar: 'مسح العينة' } },
  { id: 'lab-history', dir: 'lab/history', title: { en: 'Laboratory history', ar: 'سجل المختبر' } },
  { id: 'admin-samples', dir: 'admin/samples', title: { en: 'Samples', ar: 'العينات' } },
  { id: 'admin-sample', dir: 'admin/sample', title: { en: 'Sample record', ar: 'سجل العينة' } },
  { id: 'admin-lab-reports', dir: 'admin/lab-reports', title: { en: 'Laboratory reports', ar: 'تقارير المختبر' } },
  { id: 'admin-kits', dir: 'admin/kits', title: { en: 'Kit inventory', ar: 'مخزون العدّة' } },
  { id: 'admin-kit', dir: 'admin/kit', title: { en: 'Kit record', ar: 'سجل العدّة' } },
  { id: 'admin-kit-scan', dir: 'admin/kit-scan', title: { en: 'Scan kit', ar: 'مسح العدّة' } },
  // Migration 0025: LinusBio MENA central inventory.
  { id: 'admin-mena', dir: 'admin/central-inventory', title: { en: 'Central inventory', ar: 'المخزون المركزي' } },
  { id: 'admin-mena-receive', dir: 'admin/central-inventory/receive', title: { en: 'Arrival at LinusBio MENA Central Inventory', ar: 'وصول العينات إلى المخزون المركزي في لينوس بيو مينا' } },
  // D16 (6 Dec 2026): physical pickup of ready samples at partner branches.
  { id: 'admin-mena-pickups', dir: 'admin/central-inventory/pickups', title: { en: 'Partner Pickups', ar: 'الاستلام من الشركاء' } },
  { id: 'admin-shipments', dir: 'admin/shipments', title: { en: 'International shipments', ar: 'الشحنات الدولية' } },
  { id: 'admin-kit-labels', dir: 'admin/kit-labels', title: { en: 'Kit labels', ar: 'ملصقات العُدد' } },
  { id: 'staff-kits', dir: 'staff/kits', title: { en: 'Kits', ar: 'العُدد' } },
  { id: 'kit-info', dir: 'k', title: { en: 'TRACED kit label', ar: 'ملصق عدّة TRACED' } },
  // Phase 9 Milestone 4
  { id: 'staff-home-visits', dir: 'staff/home-visits', title: { en: 'Home visits', ar: 'الزيارات المنزلية' } },
  { id: 'admin-home-kits', dir: 'admin/home-kits', title: { en: 'Home kits', ar: 'عدّات الجمع المنزلي' } },
  { id: 'admin-data-rights', dir: 'admin/data-rights', title: { en: 'Data-rights requests', ar: 'طلبات الحقوق المتعلقة بالبيانات' } },
  // Phase 9 Milestone 5
  { id: 'reports', dir: 'account/reports', title: { en: 'My Reports', ar: 'تقاريري' } },
  { id: 'staff-reports', dir: 'staff/reports', title: { en: 'Released reports', ar: 'التقارير الصادرة' } },
  { id: 'admin-report-review', dir: 'admin/report-review', title: { en: 'Report review', ar: 'مراجعة التقارير' } },
  { id: 'admin-report', dir: 'admin/report', title: { en: 'Report review record', ar: 'سجل مراجعة التقرير' } },
  { id: 'data-rights', dir: 'account/data-rights', title: { en: 'Withdraw consent or request your data', ar: 'سحب الموافقة أو طلب بياناتك' } },
];

const TEXT = {
  en: { skip: 'Skip to content', home: 'TRACED home', loading: 'Loading…', noscript: 'Please enable JavaScript to use your TRACED account.', nav: 'Account navigation', help: 'Need help?', privacy: 'Privacy policy', faqs: 'FAQs', attribution: ATTRIBUTION.en, disclaimer: 'Traced Saudi Arabia is operated by LinusBio MENA. Accounts are separate from traced.life (United States).', switchTo: 'العربية', switchLabel: 'التبديل إلى العربية' },
  ar: { skip: 'انتقل إلى المحتوى', home: 'الصفحة الرئيسية لـ TRACED', loading: 'جارٍ التحميل…', noscript: 'يرجى تفعيل JavaScript لاستخدام حسابك في TRACED.', nav: 'التنقل في الحساب', help: 'هل تحتاج إلى مساعدة؟', privacy: 'سياسة الخصوصية', faqs: 'الأسئلة الشائعة', attribution: ATTRIBUTION.ar, disclaimer: 'يتولى تشغيل Traced السعودية شركة LinusBio MENA. الحسابات منفصلة عن traced.life (الولايات المتحدة).', switchTo: 'English', switchLabel: 'Switch to English' },
};

// No third-party scripts, no inline script/style: everything is served from this origin.
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; object-src 'none'";

function page(p, lang, logo) {
  const x = TEXT[lang];
  // Site URLs: /<country>/<language>/ (owner decision 8 Dec 2026). Only Saudi Arabia today.
  const pre = `/${COUNTRY}/${lang}`;
  const other = `/${COUNTRY}/${lang === 'ar' ? 'en' : 'ar'}/${p.dir}/`;
  return `<!doctype html>
<html lang="${lang === 'ar' ? 'ar-SA' : 'en'}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}" data-page="${p.id}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex, nofollow">
<title>${p.title[lang]} | TRACED</title>
<link rel="icon" type="image/svg+xml" href="/media/6c06a77e8214c2f23ff8.svg">
<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48">
<link rel="icon" type="image/png" sizes="48x48" href="/favicon-48.png">
<link rel="icon" type="image/png" sizes="96x96" href="/favicon-96.png">
<link rel="icon" type="image/png" sizes="192x192" href="/favicon-192.png">
<link rel="canonical" href="https://www.tracedmena.life${pre}/${p.dir}/">
<link rel="alternate" hreflang="ar-SA" href="https://www.tracedmena.life/${COUNTRY}/ar/${p.dir}/">
<link rel="alternate" hreflang="en-SA" href="https://www.tracedmena.life/${COUNTRY}/en/${p.dir}/">
<link rel="alternate" hreflang="x-default" href="https://www.tracedmena.life/">
<link rel="stylesheet" href="/portal/css/portal.css?v=${VERSION}">
<script type="module" src="/portal/js/main.js?v=${VERSION}"></script>
</head>
<body>
<a class="skip-link" href="#main">${x.skip}</a>
<header class="p-header">
  <div class="p-header__bar">
    <a class="p-logo" href="${pre}/" aria-label="${x.home}">${logo}</a>
    <nav class="p-nav" id="account-nav" aria-label="${x.nav}">
      <a class="p-nav__home" href="${pre}/">${x.home}</a>
      <a href="${other}" lang="${lang === 'ar' ? 'en' : 'ar-SA'}" hreflang="${lang === 'ar' ? 'en-SA' : 'ar-SA'}" aria-label="${x.switchLabel}">${x.switchTo}</a>
    </nav>
  </div>
</header>
<main id="main" tabindex="-1">
  <div class="p-container">
    <div id="app"><p class="p-loading" role="status">${x.loading}</p></div>
    <noscript><p class="p-alert p-alert--error">${x.noscript}</p></noscript>
  </div>
</main>
<footer class="p-footer">
  <div class="p-footer__inner">
    <img src="/media/linusbio-mena-footer-logo-traced.png" alt="LinusBio MENA" width="114" height="30" loading="lazy">
    <div class="p-footer__links">
      <span>${x.help} <a href="mailto:info@tracedmena.life" dir="ltr">info@tracedmena.life</a></span>
      <a href="${pre}/pages/faqs/">${x.faqs}</a>
      <a href="${pre}/policies/privacy-policy/">${x.privacy}</a>
    </div>
    <p class="p-footer__attribution">${x.attribution.map((l) => `<span>${l}</span>`).join('')}</p>
    <p class="p-footer__disclaimer">${x.disclaimer}</p>
  </div>
</footer>
</body>
</html>
`.replace(/^\n/, '');

}

const check = process.argv.includes('--check');

// Vendored open-source scanner library (served from this site; CSP allows only 'self').
const VENDOR = [
  ['node_modules/@zxing/browser/umd/zxing-browser.min.js', 'dist/portal/vendor/zxing-browser.min.js'],
  ['node_modules/@zxing/browser/LICENSE', 'dist/portal/vendor/zxing-browser.LICENSE.txt'],
];
// Phase 9: approved TRACED MENA logo (PNG, original proportions and transparency).
const logo = '<img class="p-logo__img" src="/media/traced-mena-logo.png" alt="Traced MENA" width="138" height="36">';
let stale = 0;
for (const p of PAGES) {
  for (const lang of ['en', 'ar']) {
    const file = path.join(DIST, COUNTRY, lang, p.dir, 'index.html');
    const html = page(p, lang, logo);
    let current = null;
    try {
      current = await readFile(file, 'utf8');
    } catch {
      /* missing */
    }
    if (current === html) continue;
    stale++;
    if (check) console.error(`out of date: ${path.relative(ROOT, file)}`);
    else {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, html, 'utf8');
    }
  }
}
for (const [from, to] of VENDOR) {
  const src = await readFile(path.join(ROOT, from));
  let current = null;
  try {
    current = await readFile(path.join(ROOT, to));
  } catch {
    /* missing */
  }
  if (current && current.equals(src)) continue;
  stale++;
  if (check) console.error(`out of date: ${to}`);
  else {
    await mkdir(path.dirname(path.join(ROOT, to)), { recursive: true });
    await writeFile(path.join(ROOT, to), src);
  }
}
if (check && stale) process.exit(1);
console.log(check ? 'Portal pages are up to date.' : `Wrote ${stale} portal page(s) (${PAGES.length * 2} total).`);
