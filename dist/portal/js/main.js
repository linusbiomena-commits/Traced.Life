import { boot } from './core/app.js';
import { takeHashToken } from './core/paths.js';

const PAGES = {
  'sign-in': () => import('./pages/sign-in.js'),
  'sign-up': () => import('./pages/sign-up.js'),
  'verify-email': () => import('./pages/verify-email.js'),
  'forgot-password': () => import('./pages/forgot-password.js'),
  'reset-password': () => import('./pages/reset-password.js'),
  dashboard: () => import('./pages/dashboard.js'),
  settings: () => import('./pages/settings.js'),
  register: () => import('./pages/register.js'),
  registrations: () => import('./pages/registrations.js'),
  registration: () => import('./pages/registration.js'),
  'qr-info': () => import('./pages/qr-info.js'),
  'staff-sign-in': () => import('./pages/staff-sign-in.js'),
  'staff-dashboard': () => import('./pages/staff-dashboard.js'),
  'staff-scan': () => import('./pages/staff-scan.js'),
  'staff-history': () => import('./pages/staff-history.js'),
  'staff-settings': () => import('./pages/staff-settings.js'),
  'staff-accept-invite': () => import('./pages/accept-invite.js'),
  'admin-accept-invite': () => import('./pages/accept-invite.js'),
  'admin-dashboard': () => import('./pages/admin-dashboard.js'),
  'admin-sign-in': () => import('./pages/admin-sign-in.js'),
  'admin-mfa': () => import('./pages/admin-mfa.js'),
  'admin-registrations': () => import('./pages/admin-registrations.js'),
  'admin-registration': () => import('./pages/admin-registration.js'),
  'admin-customer': () => import('./pages/admin-customer.js'),
  'admin-staff': () => import('./pages/admin-staff.js'),
  'admin-staff-member': () => import('./pages/admin-staff-member.js'),
  'admin-branches': () => import('./pages/admin-branches.js'),
  'admin-instructions': () => import('./pages/admin-instructions.js'),
  'admin-emails': () => import('./pages/admin-emails.js'),
  'admin-audit': () => import('./pages/admin-audit.js'),
  'admin-settings': () => import('./pages/admin-settings.js'),
  'admin-integrity': () => import('./pages/admin-integrity.js'),
  'admin-exports': () => import('./pages/admin-exports.js'),
  'admin-lab-reports': () => import('./pages/admin-lab-reports.js'),
  'admin-kits': () => import('./pages/admin-kits.js'),
  'admin-kit': () => import('./pages/admin-kit.js'),
  'admin-kit-scan': () => import('./pages/admin-kit-scan.js'),
  'admin-mena': () => import('./pages/admin-mena.js'),
  'admin-mena-receive': () => import('./pages/admin-mena-receive.js'),
  'admin-mena-pickups': () => import('./pages/admin-mena-pickups.js'),
  'admin-shipments': () => import('./pages/admin-shipments.js'),
  'admin-kit-labels': () => import('./pages/admin-kit-labels.js'),
  'staff-kits': () => import('./pages/staff-kits.js'),
  'staff-home-visits': () => import('./pages/staff-home-visits.js'),
  'admin-home-kits': () => import('./pages/admin-home-kits.js'),
  'admin-data-rights': () => import('./pages/admin-data-rights.js'),
  'data-rights': () => import('./pages/data-rights.js'),
  reports: () => import('./pages/reports.js'),
  'staff-reports': () => import('./pages/staff-reports.js'),
  'admin-report-review': () => import('./pages/admin-report-review.js'),
  'admin-report': () => import('./pages/admin-report.js'),
  'kit-info': () => import('./pages/kit-info.js'),
  'sample-info': () => import('./pages/sample-info.js'),
  'staff-samples': () => import('./pages/staff-samples.js'),
  'lab-dashboard': () => import('./pages/lab-dashboard.js'),
  'lab-sign-in': () => import('./pages/lab-sign-in.js'),
  'lab-scan': () => import('./pages/lab-scan.js'),
  'lab-history': () => import('./pages/lab-history.js'),
  'admin-samples': () => import('./pages/admin-samples.js'),
  'admin-sample': () => import('./pages/admin-sample.js'),
};

const page = document.documentElement.dataset.page;
const TOKEN_PAGES = new Set(['verify-email', 'reset-password', 'staff-accept-invite', 'admin-accept-invite']);

if (TOKEN_PAGES.has(page)) {
  takeHashToken(); // capture and hide emailed tokens immediately
  // Opening another emailed link while already on this page only changes the #hash.
  window.addEventListener('hashchange', () => {
    if (/token=/.test(location.hash)) location.reload();
  });
}
// The QR landing page must never keep (or send) the scanned token: drop the #fragment at once.
if ((page === 'qr-info' || page === 'sample-info' || page === 'kit-info') && location.hash) history.replaceState(null, '', location.pathname);
if (PAGES[page]) boot(page, PAGES[page]);
