// Portal URLs for both languages. Site URLs are /<country>/<language>/... (owner decision 8 Dec 2026):
// /sa/en/ and /sa/ar/ today; future markets follow the same pattern (/ae/en/, /ae/ar/).

export const PAGES = {
  dashboard: 'account/',
  'sign-in': 'account/sign-in/',
  'sign-up': 'account/sign-up/',
  'verify-email': 'account/verify-email/',
  'forgot-password': 'account/forgot-password/',
  'reset-password': 'account/reset-password/',
  settings: 'account/settings/',
  register: 'account/register/',
  registrations: 'account/registrations/',
  registration: 'account/registration/',
  'qr-info': 'c/',
  'staff-dashboard': 'staff/',
  'staff-sign-in': 'staff/sign-in/',
  'staff-scan': 'staff/scan/',
  'staff-history': 'staff/history/',
  'staff-settings': 'staff/settings/',
  'staff-accept-invite': 'staff/accept-invite/',
  'admin-accept-invite': 'admin/accept-invite/',
  'admin-dashboard': 'admin/',
  'admin-sign-in': 'admin/sign-in/',
  'admin-mfa': 'admin/two-step/',
  'admin-registrations': 'admin/registrations/',
  'admin-registration': 'admin/registration/',
  'admin-customer': 'admin/customer/',
  'admin-staff': 'admin/staff/',
  'admin-staff-member': 'admin/staff-member/',
  'admin-branches': 'admin/branches/',
  'admin-instructions': 'admin/instructions/',
  'admin-emails': 'admin/emails/',
  'admin-audit': 'admin/audit/',
  'admin-settings': 'admin/settings/',
  'admin-integrity': 'admin/audit-integrity/',
  'admin-exports': 'admin/exports/',
  'admin-lab-reports': 'admin/lab-reports/',
  'admin-kits': 'admin/kits/',
  'admin-kit': 'admin/kit/',
  'admin-kit-scan': 'admin/kit-scan/',
  'admin-mena': 'admin/central-inventory/',
  'admin-mena-receive': 'admin/central-inventory/receive/',
  'admin-mena-pickups': 'admin/central-inventory/pickups/',
  'admin-shipments': 'admin/shipments/',
  'admin-kit-labels': 'admin/kit-labels/',
  'staff-kits': 'staff/kits/',
  'staff-home-visits': 'staff/home-visits/',
  'admin-home-kits': 'admin/home-kits/',
  'admin-data-rights': 'admin/data-rights/',
  'data-rights': 'account/data-rights/',
  // Phase 9 Milestone 5
  reports: 'account/reports/',
  'staff-reports': 'staff/reports/',
  'admin-report-review': 'admin/report-review/',
  'admin-report': 'admin/report/',
  'kit-info': 'k/',
  'sample-info': 's/',
  'staff-samples': 'staff/samples/',
  'lab-dashboard': 'lab/',
  'lab-sign-in': 'lab/sign-in/',
  'lab-scan': 'lab/scan/',
  'lab-history': 'lab/history/',
  'admin-samples': 'admin/samples/',
  'admin-sample': 'admin/sample/',
};

const SITE_RE = /^\/([a-z]{2})\/(en|ar)(?=\/|$)/;
export const COUNTRY = 'sa';
/** The country of the current page (defaults to Saudi Arabia). */
export const countryOf = (path = location.pathname) => SITE_RE.exec(path)?.[1] ?? COUNTRY;
export const isArabicPath = (path = location.pathname) => SITE_RE.exec(path)?.[2] === 'ar';
/** Site root for a language, e.g. /sa/ar/. */
export const siteRoot = (lang, path = location.pathname) => `/${countryOf(path)}/${lang === 'ar' ? 'ar' : 'en'}/`;

export function pageUrl(page, params, lang) {
  const ar = lang ? lang === 'ar' : isArabicPath();
  const query = params ? `?${new URLSearchParams(params).toString()}` : '';
  return `${siteRoot(ar ? 'ar' : 'en')}${PAGES[page]}${query}`;
}

/** The same page in the other language. */
export function counterpartPath(path = location.pathname) {
  const m = SITE_RE.exec(path);
  if (!m) return siteRoot(isArabicPath(path) ? 'en' : 'ar', path);
  return `/${m[1]}/${m[2] === 'ar' ? 'en' : 'ar'}${path.slice(m[0].length)}`;
}

const NEXT_RE = /^\/[a-z]{2}\/(?:en|ar)\/(?:account|staff|admin|lab)\/(?:[a-z-]+\/)?(?:\?id=[0-9a-f-]{36})?$/;

/** Only same-site portal paths are accepted as a post-sign-in destination (no open redirects). */
export function safeNext(value) {
  return typeof value === 'string' && NEXT_RE.test(value) ? value : null;
}

export function go(url) {
  location.assign(url);
}

let capturedToken;

/**
 * Reads #token=... once and removes it from the address bar (and history). main.js calls this
 * before anything else runs, so the token never lingers in the URL while the page loads.
 */
export function takeHashToken() {
  if (capturedToken !== undefined) return capturedToken;
  const match = /(?:^#|&)token=([A-Za-z0-9_-]{20,128})/.exec(location.hash);
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  capturedToken = match ? match[1] : null;
  return capturedToken;
}
