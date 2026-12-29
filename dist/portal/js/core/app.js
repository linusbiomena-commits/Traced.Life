import { api, loadSession } from './api.js';
import { h, mount } from './dom.js';
import { lang, t } from './i18n.js';
import { installKitIdCopyPaste } from './kit-id.js';
import { counterpartPath, go, pageUrl, safeNext, siteRoot, takeHashToken } from './paths.js';
import { mountShell, unmountShell } from './shell.js';
import { alertBox, errorMessage, loading } from './ui.js';

// Page access rules: guest pages bounce signed-in users to their account; protected pages send
// signed-out users to sign-in (returning afterwards); "verified" pages also need a confirmed email.
const ACCESS = {
  'sign-in': 'guest',
  'sign-up': 'guest',
  'forgot-password': 'guest',
  'reset-password': 'any',
  'verify-email': 'any',
  settings: 'auth',
  dashboard: 'verified',
  register: 'verified',
  registrations: 'verified',
  registration: 'verified',
  'qr-info': 'any',
  // Staff portal (Phase 4): staff pages need an account with collection permissions.
  'staff-sign-in': 'staff-guest',
  'staff-dashboard': 'staff',
  'staff-scan': 'staff',
  'staff-history': 'staff',
  'staff-settings': 'staff',
  'staff-accept-invite': 'any',
  'admin-accept-invite': 'any',
  // Admin portal (Phase 5): privileged accounts that have passed MFA; navigation by permission.
  'admin-sign-in': 'admin-guest',
  'admin-mfa': 'admin-mfa',
  'admin-dashboard': 'admin',
  'admin-registrations': 'admin',
  'admin-registration': 'admin',
  'admin-customer': 'admin',
  'admin-staff': 'admin',
  'admin-staff-member': 'admin',
  'admin-branches': 'admin',
  'admin-instructions': 'admin',
  'admin-emails': 'admin',
  'admin-audit': 'admin',
  'admin-settings': 'admin',
  // Phase 6: physical samples (staff), laboratory portal, admin custody pages.
  'sample-info': 'any',
  'staff-samples': 'staff',
  'lab-sign-in': 'lab-guest',
  'lab-dashboard': 'lab',
  'lab-scan': 'lab',
  'lab-history': 'lab',
  'admin-samples': 'admin',
  'admin-sample': 'admin',
  // Phase 7: audit integrity and personal-data export.
  'admin-integrity': 'admin',
  'admin-exports': 'admin',
  // Phase 9 Package 1: laboratory PDF report status (no file access).
  'admin-lab-reports': 'admin',
  // Phase 9 Package 2B: kit inventory (admins), kit receipt (partner staff), public kit label landing.
  'admin-kits': 'admin',
  'admin-kit': 'admin',
  'admin-kit-scan': 'admin',
  'admin-kit-labels': 'admin',
  // Migration 0025: LinusBio MENA central inventory, receipt and international shipments.
  'admin-mena': 'admin',
  'admin-mena-receive': 'admin',
  'admin-mena-pickups': 'admin',
  'admin-shipments': 'admin',
  'staff-kits': 'staff',
  'kit-info': 'any',
  // Phase 9 Milestone 4
  'staff-home-visits': 'staff',
  'admin-home-kits': 'admin',
  'admin-data-rights': 'admin',
  'admin-report-review': 'admin',
  'admin-report': 'admin',
  'data-rights': 'verified',
  // Phase 9 Milestone 5
  reports: 'verified',
  'staff-reports': 'staff',
};

// Admin navigation: each item appears only for a permission the account holds. The server checks
// every request again; hiding a link is never the control.
export const ADMIN_NAV = [
  ['admin-dashboard', 'admin.nav.dashboard', ['stats.read']],
  ['admin-registrations', 'admin.nav.registrations', ['registration.read_full']],
  ['admin-samples', 'admin.nav.samples', ['registration.read_full']],
  ['admin-report-review', 'admin.nav.reportReview', ['report.review', 'report.physician_review']],
  ['admin-lab-reports', 'admin.nav.labReports', ['report.view_status']],
  ['admin-kits', 'admin.nav.kits', ['kit.manage']],
  ['admin-mena', 'admin.nav.mena', ['mena.view']],
  ['admin-shipments', 'admin.nav.shipments', ['mena.view']],
  ['admin-home-kits', 'admin.nav.homeKits', ['home_kit.manage']],
  ['admin-data-rights', 'admin.nav.dataRights', ['data_rights.manage']],
  ['admin-staff', 'admin.nav.staff', ['staff.manage', 'admin.manage']],
  ['admin-branches', 'admin.nav.branches', ['branch.manage']],
  ['admin-instructions', 'admin.nav.instructions', ['instructions.draft']],
  ['admin-emails', 'admin.nav.emails', ['email.manage']],
  ['admin-audit', 'admin.nav.audit', ['audit.read']],
  ['admin-integrity', 'admin.nav.integrity', ['audit.read']],
  ['admin-exports', 'admin.nav.exports', ['report.export_pii']],
  ['admin-settings', 'admin.nav.settings', []],
];
// Pages beyond the menu items need the permission of the area they belong to.
const ADMIN_PAGE_PERMS = {
  ...Object.fromEntries(ADMIN_NAV.map(([id, , perms]) => [id, perms])),
  'admin-registration': ['registration.read_full'],
  'admin-customer': ['registration.read_full'],
  'admin-staff-member': ['staff.manage', 'admin.manage'],
  'admin-sample': ['registration.read_full'],
  'admin-kit': ['kit.manage'],
  'admin-kit-scan': ['kit.manage'],
  'admin-kit-labels': ['kit.manage'],
  'admin-mena-receive': ['mena.view'],
  'admin-mena-pickups': ['mena.view'],
  'admin-report': ['report.review', 'report.physician_review'],
};
const ADMIN_PERMS = ['stats.read', 'registration.read_full', 'staff.manage', 'admin.manage', 'branch.manage', 'instructions.draft', 'email.manage', 'audit.read', 'report.review', 'report.physician_review', 'mena.view'];
const ADMIN_PAGES = new Set(Object.keys(ACCESS).filter((p) => p.startsWith('admin-') && p !== 'admin-accept-invite'));

/** UI routing only: an account with any administrative permission. */
export const isAdmin = (session) => Boolean(session?.permissions?.some((p) => ADMIN_PERMS.includes(p)));
export const can = (session, ...perms) => perms.length === 0 || perms.some((p) => session?.permissions?.includes(p));
const needsMfa = (session) => Boolean(session?.mfa?.required && !session.mfa.verified);
// Security hardening: where two-step is optional (restricted pilot), an account that has not enrolled may open the
// two-step page on purpose (Settings → "Set up two-step verification", ?enrol=1) to enrol.
const wantsEnrol = (session) => Boolean(session?.mfa && !session.mfa.enrolled && new URLSearchParams(location.search).get('enrol') === '1');

/** First admin page this account may open. */
export function adminHome(session) {
  const first = ADMIN_NAV.find(([, , perms]) => can(session, ...perms));
  return pageUrl(first ? first[0] : 'admin-settings');
}

const STAFF_PAGES = new Set(['staff-sign-in', 'staff-dashboard', 'staff-scan', 'staff-samples', 'staff-kits', 'staff-history', 'staff-settings', 'staff-accept-invite', 'staff-home-visits', 'staff-reports']);
const LAB_PAGES = new Set(['lab-sign-in', 'lab-dashboard', 'lab-scan', 'lab-history']);

/** UI routing only; every staff API call is authorised again on the server. */
export const isStaff = (session) => Boolean(session?.permissions?.includes('collection.scan') || session?.permissions?.includes('report.partner_view'));
const isCustomer = (session) => Boolean(session?.roles?.includes('customer'));
/** Laboratory operators (admins also hold the lab permission but use the admin portal). */
export const isLab = (session) => Boolean(session?.permissions?.includes('custody.record_lab'));

/**
 * The one place that decides where a signed-in account belongs (UI routing only; the server
 * authorises every request). `next` is honoured only when it is a safe portal path inside that
 * account's own area, so a crafted link can't send anyone elsewhere. Returns null when the role
 * has no portal yet.
 */
export function homeFor(session, next) {
  const safe = safeNext(next);
  const area = safe ? /^\/[a-z]{2}\/(?:en|ar)\/(account|staff|admin|lab)\//.exec(safe)?.[1] : null;
  const keep = (a) => (area === a ? safe : null);
  if (isAdmin(session)) return needsMfa(session) ? pageUrl('admin-mfa', keep('admin') ? { next: safe } : undefined) : keep('admin') || adminHome(session);
  if (isStaff(session)) {
    // Security hardening: every Partner Portal role needs two-step verification (the server enforces it too).
    if (needsMfa(session)) return pageUrl('admin-mfa', keep('staff') ? { next: safe } : undefined);
    return keep('staff') || pageUrl(session.permissions.includes('collection.scan') ? 'staff-dashboard' : 'staff-reports');
  }
  if (isLab(session)) return needsMfa(session) ? pageUrl('admin-mfa', keep('lab') ? { next: safe } : undefined) : keep('lab') || pageUrl('lab-dashboard');
  if (isCustomer(session)) return session.emailVerified ? keep('account') || pageUrl('dashboard') : pageUrl('verify-email');
  return null;
}

function noPortal(page, session) {
  renderHeader(page, session);
  mount(document.getElementById('app'), h('div', { class: 'p-narrow' }, h('h1', { class: 'p-h1' }, t('role.noPortal.title')),
    h('div', { class: 'p-card' }, alertBox('info', null, t('role.noPortal.body')))));
}

const LANG_KEY = 'linusbiomena-language'; // shared with the public site's language switch

function preferredLanguage() {
  try {
    return localStorage.getItem(LANG_KEY);
  } catch {
    return null;
  }
}

export function rememberLanguage(value) {
  try {
    localStorage.setItem(LANG_KEY, value);
  } catch {
    /* storage unavailable: preference simply isn't remembered */
  }
}

export async function signOut() {
  const current = document.documentElement.dataset.page;
  const staffPage = STAFF_PAGES.has(current);
  const adminPage = ADMIN_PAGES.has(current);
  const labPage = LAB_PAGES.has(current);
  try {
    await api('POST', '/auth/sign-out', {});
  } catch (err) {
    // Only "no session" (401) means already signed out. Any other failure (network, 403, 5xx) leaves the
    // server session alive, so never pretend: stay on the page and show the error (fix 28 Nov 2026).
    if (err?.status !== 401) {
      const app = document.getElementById('app');
      if (app) app.prepend(alertBox('error', t('error.signOutFailed'), errorMessage(err)));
      window.scrollTo(0, 0);
      return;
    }
  }
  go(pageUrl(adminPage ? 'admin-sign-in' : labPage ? 'lab-sign-in' : staffPage ? 'staff-sign-in' : 'sign-in', { signedOut: '1' }));
}

function renderHeader(page, session) {
  const nav = document.getElementById('account-nav');
  if (!nav) return;
  const items = [h('a', { class: 'p-nav__home', href: siteRoot(lang) }, t('nav.home'))];
  // Operational portals: menu items go to the sidebar / icon rail / drawer; the header keeps sign-out and language.
  const ops = [];
  let opsLabel = null; let portal = null;
  if (ADMIN_PAGES.has(page) && isAdmin(session) && !needsMfa(session)) {
    opsLabel = t('admin.nav.main'); portal = 'admin';
    for (const [id, key, perms] of ADMIN_NAV) {
      if (can(session, ...perms)) ops.push({ id, label: t(key), href: pageUrl(id), current: page === id || page.startsWith(`${id}-`) || (id === 'admin-registrations' && ['admin-registration', 'admin-customer'].includes(page)) || (id === 'admin-report-review' && page === 'admin-report') || (id === 'admin-samples' && page === 'admin-sample') || (id === 'admin-staff' && page === 'admin-staff-member') });
    }
  } else if (LAB_PAGES.has(page) && isLab(session) && !needsMfa(session)) {
    opsLabel = t('lab.nav.main'); portal = 'lab';
    for (const [id, key] of [['lab-dashboard', 'lab.nav.dashboard'], ['lab-scan', 'lab.nav.scan'], ['lab-history', 'lab.nav.history']]) {
      ops.push({ id, label: t(key), href: pageUrl(id), current: page === id });
    }
  } else if (STAFF_PAGES.has(page) && isStaff(session)) {
    opsLabel = t('staff.nav.main'); portal = 'staff';
    // Milestone 4: items by permission (home-visit coordinators do not collect; collectors see their assigned visits).
    for (const [id, key, perms] of [['staff-dashboard', 'staff.nav.dashboard', ['collection.scan']], ['staff-scan', 'staff.nav.scan', ['collection.scan']], ['staff-samples', 'staff.nav.samples', ['custody.record_branch']],
      ['staff-kits', 'staff.nav.kits', ['kit.receive']], ['staff-home-visits', 'staff.nav.homeVisits', ['home_visit.manage', 'collection.collect']], ['staff-history', 'staff.nav.history', ['collection.collect']], ['staff-reports', 'staff.nav.reports', ['report.partner_view']], ['staff-settings', 'staff.nav.settings', []]]) {
      if (!can(session, ...perms)) continue;
      ops.push({ id, label: t(key), href: pageUrl(id), current: page === id });
    }
  }
  if (portal) {
    nav.setAttribute('aria-label', t('shell.accountNav'));
    items.length = 0;
    mountShell({ items: ops, label: opsLabel, portal });
    items.push(h('button', { type: 'button', class: 'p-link', onclick: signOut }, t('nav.signOut')));
  } else {
    unmountShell();
  }
  if (portal) {
    /* operational portal: sidebar mounted above */
  } else if (session) {
    items.push(h('a', { href: pageUrl('dashboard'), 'aria-current': page === 'dashboard' ? 'page' : undefined }, t('nav.dashboard')));
    items.push(h('button', { type: 'button', class: 'p-link', onclick: signOut }, t('nav.signOut')));
  } else if (page !== 'sign-in' && !['admin-sign-in', 'staff-sign-in', 'lab-sign-in', 'admin-mfa'].includes(page)) {
    // Audit SEC-06: staff-side sign-in pages do not offer the customer sign-in in the header.
    items.push(h('a', { href: pageUrl('sign-in') }, t('nav.signIn')));
  }
  const switcher = h('a', { href: counterpartPath(), lang: lang === 'ar' ? 'en' : 'ar-SA', hreflang: lang === 'ar' ? 'en' : 'ar-SA', 'aria-label': t('nav.languageLabel') }, t('nav.language'));
  switcher.addEventListener('click', (e) => {
    e.preventDefault();
    rememberLanguage(lang === 'ar' ? 'en' : 'ar');
    go(counterpartPath() + location.search);
  });
  items.push(switcher);
  mount(nav, items);
}

export async function boot(page, loadPage) {
  // Follow the language the visitor chose on the public site.
  const pref = preferredLanguage();
  if ((pref === 'ar' && lang === 'en') || (pref === 'en' && lang === 'ar')) {
    const token = ['verify-email', 'reset-password', 'staff-accept-invite', 'admin-accept-invite'].includes(page) ? takeHashToken() : null;
    location.replace(counterpartPath() + location.search + (token ? `#token=${token}` : location.hash));
    return;
  }

  const app = document.getElementById('app');
  mount(app, loading());
  installKitIdCopyPaste();

  let session;
  try {
    session = await loadSession();
  } catch (err) {
    mount(app, alertBox('error', errorMessage(err)));
    return;
  }

  const rule = ACCESS[page] || 'auth';
  const here = location.pathname + location.search;
  const nextParam = safeNext(new URLSearchParams(location.search).get('next'));
  // Sign-in pages: a signed-in account goes to its own portal.
  if ((rule === 'guest' || rule === 'staff-guest' || rule === 'admin-guest' || rule === 'lab-guest') && session) {
    const home = homeFor(session, nextParam);
    if (home) return go(home);
  }
  if (rule === 'admin-mfa' && session && !isAdmin(session) && (isLab(session) || isStaff(session))) {
    // Laboratory operators and Partner Portal staff share the two-step verification page.
    if (!needsMfa(session) && !wantsEnrol(session)) return go(homeFor(session, nextParam));
    renderHeader(page, session);
    const mod = await loadPage();
    return mod.default({ app, session, page });
  }
  if (rule === 'lab') {
    if (!session) return go(pageUrl('lab-sign-in', { next: here }));
    if (!isLab(session)) {
      renderHeader(page, session);
      mount(app, h('div', { class: 'p-narrow' }, h('h1', { class: 'p-h1' }, t('lab.forbidden.title')),
        h('div', { class: 'p-card' }, alertBox('info', null, t('lab.forbidden.body')))));
      return;
    }
    if (needsMfa(session)) return go(pageUrl('admin-mfa', { next: here }));
  }
  if (rule === 'admin' || rule === 'admin-mfa') {
    if (!session) return go(pageUrl('admin-sign-in', rule === 'admin' ? { next: here } : undefined));
    if (!isAdmin(session)) {
      renderHeader(page, session);
      mount(app, h('div', { class: 'p-narrow' }, h('h1', { class: 'p-h1' }, t('admin.forbidden.title')),
        h('div', { class: 'p-card' }, alertBox('info', null, t('admin.forbidden.body')))));
      return;
    }
    if (rule === 'admin' && needsMfa(session)) return go(pageUrl('admin-mfa', { next: here }));
    if (rule === 'admin' && !can(session, ...(ADMIN_PAGE_PERMS[page] || []))) {
      renderHeader(page, session);
      mount(app, h('div', { class: 'p-narrow' }, h('h1', { class: 'p-h1' }, t('admin.forbidden.title')),
        h('div', { class: 'p-card' }, alertBox('info', null, t('admin.forbidden.page')))));
      return;
    }
    if (rule === 'admin-mfa' && !needsMfa(session) && !wantsEnrol(session)) return go(nextParam || adminHome(session));
  }
  // Customer-only pages: staff and admin accounts go to their own portal; other roles get a notice.
  if ((rule === 'auth' || rule === 'verified') && session && !isCustomer(session)) {
    const home = homeFor(session);
    return home ? go(home) : noPortal(page, session);
  }
  if (rule === 'staff' && !session) return go(pageUrl('staff-sign-in', { next: here }));
  if (rule === 'staff' && session && isStaff(session) && needsMfa(session)) return go(pageUrl('admin-mfa', { next: here }));
  if (rule === 'staff' && !isStaff(session)) {
    renderHeader(page, session);
    mount(app, h('div', { class: 'p-narrow' }, h('h1', { class: 'p-h1' }, t('staff.forbidden.title')),
      h('div', { class: 'p-card' }, alertBox('info', null, t('staff.forbidden.body')))));
    return;
  }
  if ((rule === 'guest' || rule === 'staff-guest' || rule === 'admin-guest' || rule === 'lab-guest') && session) {
    // Signed in, but the role has no portal (homeFor returned null): sign-in page with a notice.
    session.noPortal = true;
  }
  if ((rule === 'auth' || rule === 'verified') && !session) return go(pageUrl('sign-in', { next: here }));
  if (rule === 'verified' && !session.emailVerified) return go(pageUrl('verify-email'));

  renderHeader(page, session);
  try {
    const mod = await loadPage();
    await mod.default({ app, session, page });
  } catch (err) {
    mount(app, alertBox('error', errorMessage(err)));
  }
}
