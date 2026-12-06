import { h } from './dom.js';
import { t } from './i18n.js';

// Operational portal shell (admin, laboratory, Partner Portal): sidebar on wide screens, icon rail on tablets, drawer
// on phones. Navigation items come from the caller (already filtered by permission; the server checks every request).
// Colours come from design tokens in portal.css only, so an approved palette can be applied centrally later.

const SVG_NS = 'http://www.w3.org/2000/svg';
// Simple 24×24 stroke icons (original, generic shapes).
const ICONS = {
  dashboard: 'M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z',
  registrations: 'M7 3h10l3 3v15H4V3h3M8 9h8M8 13h8M8 17h5',
  samples: 'M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3M7.5 15h9',
  review: 'M4 4h11l5 5v11H4zM15 4v5h5M8 14l2.5 2.5L16 11',
  labReports: 'M6 3h9l4 4v14H6zM9 12h7M9 16h7M9 8h3',
  kits: 'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10',
  inventory: 'M3 10l9-6 9 6v10H3zM8 20v-6h8v6',
  shipments: 'M2 7h12v9H2zM14 10h4l4 3v3h-8zM6 19a2 2 0 1 0 0-.01M18 19a2 2 0 1 0 0-.01',
  homeKits: 'M4 11l8-7 8 7v9H4zM10 20v-5h4v5',
  dataRights: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4',
  staff: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M2 21c0-4 3-6 7-6s7 2 7 6M17 11a3 3 0 1 0 0-6M22 20c0-3-2-5-5-5',
  branches: 'M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11M12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5',
  instructions: 'M5 4h14v16H5zM9 8h6M9 12h6M9 16h4',
  emails: 'M3 5h18v14H3zM3 6l9 7 9-7',
  audit: 'M5 3h14v18H5zM9 7h6M9 11h6M9 15h3M15 17l2 2 3-4',
  integrity: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM12 8v5M12 16v.01',
  exports: 'M12 3v12M7 10l5 5 5-5M4 19h16',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1',
  scan: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M4 12h16',
  history: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 3',
  visits: 'M4 11l8-7 8 7v9H4zM9 14h6',
  reports: 'M6 3h9l4 4v14H6zM9 12h7M9 16h5',
};
const ICON_FOR = {
  'admin-dashboard': 'dashboard', 'admin-registrations': 'registrations', 'admin-samples': 'samples', 'admin-report-review': 'review',
  'admin-lab-reports': 'labReports', 'admin-kits': 'kits', 'admin-mena': 'inventory', 'admin-shipments': 'shipments', 'admin-home-kits': 'homeKits',
  'admin-data-rights': 'dataRights', 'admin-staff': 'staff', 'admin-branches': 'branches', 'admin-instructions': 'instructions', 'admin-emails': 'emails',
  'admin-audit': 'audit', 'admin-integrity': 'integrity', 'admin-exports': 'exports', 'admin-settings': 'settings',
  'lab-dashboard': 'dashboard', 'lab-scan': 'scan', 'lab-history': 'history',
  'staff-dashboard': 'dashboard', 'staff-scan': 'scan', 'staff-samples': 'samples', 'staff-kits': 'kits', 'staff-home-visits': 'visits',
  'staff-history': 'history', 'staff-reports': 'reports', 'staff-settings': 'settings',
};

function icon(id) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', 'p-side__icon');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', ICONS[ICON_FOR[id]] || ICONS.dashboard);
  svg.append(path);
  return svg;
}

let teardown = null;

/**
 * Mounts the operational shell. `items`: [{ id, label, href, current }]. `label`: accessible name of the navigation.
 * `portal`: 'admin' | 'lab' | 'staff' (shown as the sidebar heading).
 */
export function mountShell({ items, label, portal }) {
  teardown?.();
  document.body.classList.add('p-ops');
  const bar = document.querySelector('.p-header__bar');
  const list = h('ul', { class: 'p-side__list', role: 'list' }, items.map((i) => h('li', {},
    h('a', { class: 'p-side__link', href: i.href, 'aria-current': i.current ? 'page' : undefined, title: i.label, 'data-page': i.id },
      icon(i.id), h('span', { class: 'p-side__label' }, i.label)))));
  const close = h('button', { type: 'button', class: 'p-side__close', 'aria-label': t('shell.closeMenu') }, '×');
  const aside = h('aside', { class: 'p-side', id: 'ops-sidebar', 'aria-label': label },
    h('div', { class: 'p-side__head' }, h('span', { class: 'p-side__portal' }, t(`shell.portal.${portal}`)), close),
    h('nav', { 'aria-label': label }, list));
  const backdrop = h('div', { class: 'p-side__backdrop', hidden: true });
  const toggle = h('button', { type: 'button', class: 'p-menu-toggle', 'aria-controls': 'ops-sidebar', 'aria-expanded': 'false', 'aria-label': t('shell.openMenu') },
    h('span', { class: 'p-menu-toggle__bars', 'aria-hidden': 'true' }));
  document.getElementById('ops-sidebar')?.remove();
  document.querySelector('.p-menu-toggle')?.remove();
  document.querySelector('.p-side__backdrop')?.remove();
  document.querySelector('.p-header').after(aside, backdrop);
  bar?.prepend(toggle);

  const mobile = window.matchMedia('(max-width: 767.98px)');
  const setOpen = (open, { focus = true } = {}) => {
    document.body.classList.toggle('p-side-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    backdrop.hidden = !open;
    if (mobile.matches) {
      aside.toggleAttribute('inert', !open);
      if (open && focus) list.querySelector('a')?.focus();
      if (!open && focus) toggle.focus();
    } else {
      aside.removeAttribute('inert');
    }
  };
  const onKey = (e) => {
    if (!document.body.classList.contains('p-side-open')) return;
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); return; }
    if (e.key === 'Tab' && mobile.matches) { // keep focus inside the open drawer
      const f = [...aside.querySelectorAll('a, button')];
      const first = f[0]; const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  };
  const onMedia = () => setOpen(false, { focus: false });
  toggle.addEventListener('click', () => setOpen(!document.body.classList.contains('p-side-open')));
  close.addEventListener('click', () => setOpen(false));
  backdrop.addEventListener('click', () => setOpen(false));
  document.addEventListener('keydown', onKey);
  mobile.addEventListener('change', onMedia);
  setOpen(false, { focus: false });
  // The sidebar starts below the sticky header, whose height depends on the screen and language.
  const header = document.querySelector('.p-header');
  const syncHeader = () => document.documentElement.style.setProperty('--ui-header-h', `${Math.ceil(header.getBoundingClientRect().height)}px`);
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(syncHeader) : null;
  ro?.observe(header);
  syncHeader();
  teardown = () => { document.removeEventListener('keydown', onKey); mobile.removeEventListener('change', onMedia); ro?.disconnect(); };
}

/** Removes the shell (customer pages, sign-in pages). */
export function unmountShell() {
  teardown?.();
  teardown = null;
  document.body.classList.remove('p-ops', 'p-side-open');
  for (const sel of ['#ops-sidebar', '.p-menu-toggle', '.p-side__backdrop']) document.querySelector(sel)?.remove();
}
