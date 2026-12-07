import { h, mount, nextId } from '../core/dom.js';
import { formatAge, formatDateTime, lang, t } from '../core/i18n.js';
import { alertBox, errorMessage, pageHeading, setBusy } from '../core/ui.js';
import { statusBadge } from './common.js';

// Shared building blocks for the admin portal. Everything renders through h() (textContent only);
// the server decides what each account may see and do, the UI only mirrors it.

export { statusBadge };

export function adminPage(title, lead, ...children) {
  return h('div', { class: 'p-wide' },
    h('p', { class: 'p-badge p-badge--muted' }, t('admin.portal')),
    h('div', { class: 'p-mt-s' }, pageHeading(title, lead)),
    h('div', { class: 'p-stack p-mt-m' }, children));
}

export const card = (titleText, ...children) => {
  const id = nextId('sec');
  return h('section', { class: 'p-card', 'aria-labelledby': id }, titleText ? h('h2', { class: 'p-h2', id }, titleText) : null, h('div', { class: titleText ? 'p-mt-m' : '' }, children));
};

/** Data table inside a horizontally scrollable wrapper (keeps the page itself from scrolling sideways). */
export function table(headers, rows, { caption, numeric = [] } = {}) {
  if (!rows.length) return h('p', { class: 'p-muted' }, t('admin.empty'));
  return h('div', { class: 'p-table-wrap', tabindex: '0', role: 'region', 'aria-label': caption || t('admin.table') },
    h('table', { class: 'p-table' },
      caption ? h('caption', { class: 'visually-hidden' }, caption) : null,
      h('thead', {}, h('tr', {}, headers.map((x, i) => h('th', { scope: 'col', class: numeric.includes(i) ? 'p-num' : undefined }, x)))),
      h('tbody', {}, rows.map((r) => h('tr', {}, r.map((cell, i) => h('td', { class: numeric.includes(i) ? 'p-num' : undefined }, cell ?? '–')))))));
}

export function dl(pairs) {
  return h('dl', { class: 'p-dl' }, pairs.filter(Boolean).flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v === null || v === undefined || v === '' ? '–' : v)]));
}

export const ltr = (text) => (text ? h('span', { class: 'p-ltr', dir: 'ltr' }, text) : '–');
/** One of the five business identifiers (D10): the value, or a clear "not entered yet" placeholder. */
export const idOrPending = (text) => (text ? ltr(text) : h('span', { class: 'p-muted' }, t('ids.notEntered')));
export const when = (iso) => (iso ? formatDateTime(iso) : '–');
export const ageText = (age) => formatAge(age) || '–';
export const yesNo = (v) => t(v ? 'admin.yes' : 'admin.no');
// Every staff role, in the order shown in filters (same set the server accepts).
export const STAFF_ROLES = ['collection_staff', 'home_visit_coordinator', 'mena_inventory', 'lab_operator', 'report_reviewer',
  'physician_reviewer', 'partner_report_viewer', 'partner_report_downloader', 'admin', 'auditor', 'super_admin'];
/** First existing translation among `keys`; otherwise `fallback` (never a raw translation key). */
export const labelFrom = (keys, fallback) => {
  for (const k of keys) { const v = t(k); if (v !== k) return v; }
  return fallback;
};
export const roleLabel = (r) => (r ? labelFrom([`admin.role.${r}`], r) : '–');
/**
 * Branch filter options: active branches first; inactive branches only when they still hold records (history stays
 * searchable), grouped under a separate heading. Directory entries that were never used are left out.
 */
export function branchFilterOptions(list, selected = '') {
  const used = (b) => b.active || (b.registrations ?? 0) + (b.collected ?? 0) + (b.awaiting ?? 0) > 0 || b.id === selected;
  const opt = (b) => h('option', { value: b.id, selected: b.id === selected || undefined }, branchText(b));
  const active = list.filter((b) => b.active !== false);
  const inactive = list.filter((b) => b.active === false && (b.registrations !== undefined ? used(b) : b.id === selected));
  return [...active.map(opt), inactive.length ? h('optgroup', { label: t('admin.filter.inactiveBranches') }, inactive.map(opt)) : null].filter(Boolean);
}
/**
 * Client-side pages for a list that is already loaded: `draw(itemsOfPage)` renders one page; a Previous / Next bar
 * with "Page x of y (n items)" appears when there is more than one page. Returns the container element.
 */
export function pagedList(items, draw, { pageSize = 25 } = {}) {
  const body = h('div');
  const bar = h('nav', { class: 'p-pager', 'aria-label': t('rr.pagination') });
  const pages = Math.max(1, Math.ceil(items.length / pageSize));
  let page = 1;
  const show = () => {
    mount(body, draw(items.slice((page - 1) * pageSize, page * pageSize)));
    if (pages < 2) return mount(bar, null);
    const prev = h('button', { type: 'button', class: 'p-btn p-btn--ghost', disabled: page === 1 || undefined, onclick: () => { page -= 1; show(); } }, t('rr.prev'));
    const next = h('button', { type: 'button', class: 'p-btn p-btn--ghost', disabled: page === pages || undefined, onclick: () => { page += 1; show(); } }, t('rr.next'));
    mount(bar, [prev, h('span', { class: 'p-small p-muted' }, t('admin.pageOf', { page, pages, total: items.length })), next]);
  };
  show();
  return h('div', { class: 'p-stack' }, body, bar);
}
/** Home location of a Wareed home visit: open-in-maps link, how it was given, and directions. */
export function homeLocationView(loc) {
  if (!loc) return h('span', { class: 'p-muted' }, t('loc.none'));
  return h('span', {},
    h('a', { href: loc.openUrl, target: '_blank', rel: 'noopener noreferrer' }, t('loc.open')),
    ' · ', t(loc.source === 'device' ? 'loc.source.device' : 'loc.source.map_link'),
    loc.accuracyM ? ` (± ${loc.accuracyM} m)` : '',
    loc.directions ? [h('br'), h('span', { class: 'p-small' }, `${t('loc.directions')}: ${loc.directions}`)] : null);
}
export const branchText = (b) => (b ? (lang === 'ar' ? b.nameAr : b.nameEn) + (b.code ? ` (${b.code})` : '') : '–');
export const genderText = (g) => (g ? t(`reg.gender.${g}`) : '–');
export const relationshipText = (r) => t(`admin.relationship.${r}`);

/** Labelled control (input, select or textarea) that works with the rest of the portal styles. */
export function control(label, el, hint) {
  const id = el.id || nextId('c');
  el.id = id;
  const hintId = hint ? `${id}-hint` : null;
  if (hintId) el.setAttribute('aria-describedby', hintId);
  return h('div', { class: 'p-field' }, h('label', { class: 'p-label', for: id }, label), hint ? h('p', { class: 'p-hint', id: hintId }, hint) : null, el);
}
export const input = (attrs = {}) => h('input', { class: 'p-input', type: 'text', ...attrs });
export function select(options, value, attrs = {}) {
  const el = h('select', { class: 'p-select', ...attrs }, options.map(([v, label]) => h('option', { value: v, selected: v === value || undefined }, label)));
  return el;
}
export const textarea = (attrs = {}) => h('textarea', { class: 'p-textarea', ...attrs });
export function checkbox(label, checked = false, attrs = {}) {
  const box = h('input', { type: 'checkbox', checked: checked || undefined, ...attrs });
  return { box, wrap: h('label', { class: 'p-check' }, box, h('span', {}, label)) };
}

/**
 * An expandable administrative action with a mandatory reason. `fields` are extra controls;
 * `run(reason)` performs the request and returns what to show (or throws an ApiError).
 */
export function actionForm({ summary, intro, fields = [], submitLabel, reason = true, danger = false, run, confirmText }) {
  const status = h('div', { 'aria-live': 'polite' });
  const reasonEl = reason ? textarea({ maxlength: 500, rows: 3, required: true, 'aria-required': 'true' }) : null;
  const confirm = confirmText ? checkbox(confirmText) : null;
  const submit = h('button', { type: 'submit', class: `p-btn ${danger ? 'p-btn--danger' : 'p-btn--primary'}` }, submitLabel);
  const form = h('form', { novalidate: true, class: 'p-stack' },
    intro ? h('p', { class: 'p-muted p-small' }, intro) : null,
    fields,
    reasonEl ? control(t('admin.reason'), reasonEl, t('admin.reasonHint')) : null,
    confirm ? confirm.wrap : null,
    status,
    h('div', { class: 'p-actions' }, submit));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    mount(status);
    const text = reasonEl ? reasonEl.value.trim() : '';
    if (reasonEl && text.length < 5) {
      mount(status, alertBox('error', t('admin.reasonRequired')));
      reasonEl.focus();
      return;
    }
    if (confirm && !confirm.box.checked) {
      mount(status, alertBox('error', t('admin.confirmRequired')));
      return;
    }
    setBusy(submit, true);
    try {
      const message = await run(text);
      if (message !== false) mount(status, alertBox('success', message || t('admin.done')));
      if (reasonEl) reasonEl.value = '';
    } catch (err) {
      mount(status, alertBox('error', errorMessage(err)));
    } finally {
      setBusy(submit, false);
    }
  });
  return h('details', { class: 'p-details' }, h('summary', {}, summary), form);
}

/** Query-string helper for list endpoints (drops empty values). */
export function qs(params) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : '';
}

export function loadError(host, err) {
  mount(host, alertBox('error', errorMessage(err)));
}

export const auditActionLabel = (a) => labelFrom([`admin.audit.action.${a}`], a);
/** Status-history reasons written by the custody service as "custody: <action>" show the action's label. */
export const historyReason = (r) => {
  const m = /^custody: ([a-z_]+)$/.exec(r || '');
  return m ? labelFrom([`admin.audit.action.custody.${m[1]}`], r) : (r || '–');
};
