import { api } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { pageUrl } from '../core/paths.js';
import { alertBox, errorMessage, loading } from '../core/ui.js';
import { adminPage, control, input, ltr, qs, select, table, when } from './admin-common.js';

// LinusBio MENA report review dashboard (report reviewers and physicians). Initials only here; identity is shown on
// the record page, where every opening is audited. The server decides the scope: a physician sees only the reports
// referred to them (or to any physician) and the ones they decided.
const STATES = ['awaiting_qa', 'quarantined', 'under_review', 'correction_required', 'awaiting_physician', 'physician_returned', 'awaiting_personalisation', 'ready_for_release', 'released', 'revoked'];
const PAGE_SIZE = 25;

export default async function render({ app, session }) {
  const perms = session?.permissions ?? [];
  const physicianOnly = perms.includes('report.physician_review') && !perms.includes('report.review');
  // Tabs are shortcuts for common filter combinations.
  const TABS = physicianOnly
    ? [['assigned', { state: 'awaiting_physician' }], ['decided', { state: 'physician_returned' }], ['all', {}]]
    : [['all', {}], ['mine', { mine: 'true' }], ['awaiting_qa', { state: 'awaiting_qa' }], ['awaiting_physician', { state: 'awaiting_physician' }],
      ['physician_returned', { state: 'physician_returned' }], ['blocked', { blocked: 'true' }], ['ready_for_release', { state: 'ready_for_release' }], ['released', { state: 'released' }]];
  let tab = TABS[0][0];
  let page = 1;

  const state = select([['', t('admin.filter.any')], ...STATES.map((s) => [s, t(`rr.state.${s}`)])], '');
  const search = input({ dir: 'ltr', autocomplete: 'off', maxlength: 80, placeholder: t('rr.searchPlaceholder') });
  const physician = select([['', t('admin.filter.any')]], '');
  const from = input({ type: 'date', dir: 'ltr' });
  const to = input({ type: 'date', dir: 'ltr' });
  const sort = select([['updated_desc', t('rr.sort.updated_desc')], ['uploaded_asc', t('rr.sort.uploaded_asc')], ['uploaded_desc', t('rr.sort.uploaded_desc')]], 'updated_desc');
  const counts = h('div', { class: 'p-grid p-grid--stats' });
  const banner = h('div', { 'aria-live': 'polite' });
  const tabBar = h('div', { class: 'p-tabs', role: 'tablist', 'aria-label': t('rr.tabs') });
  const list = h('div', { role: 'tabpanel' }, loading());
  const pager = h('nav', { class: 'p-pager', 'aria-label': t('rr.pagination') });

  if (!physicianOnly) {
    api('GET', '/admin/report-review/staff/physicians').then((res) => {
      for (const p of res.items) physician.append(h('option', { value: p.id }, p.name ? `${p.name} (${p.email})` : p.email));
    }).catch(() => { /* the filter stays at "any" */ });
  }

  function drawTabs() {
    mount(tabBar, TABS.map(([key]) => {
      const b = h('button', { type: 'button', role: 'tab', class: `p-tab${key === tab ? ' is-active' : ''}`, 'aria-selected': key === tab ? 'true' : 'false' }, t(`rr.tab.${key}`));
      b.addEventListener('click', () => { tab = key; page = 1; state.value = ''; drawTabs(); run(); });
      return b;
    }));
  }

  const stat = (label, value, tone) => h('div', { class: `p-card p-stat${tone ? ` p-stat--${tone}` : ''}` }, h('p', { class: 'p-stat__value' }, String(value ?? 0)), h('p', { class: 'p-muted p-small' }, label));

  async function run() {
    mount(list, loading());
    const preset = TABS.find(([k]) => k === tab)?.[1] ?? {};
    const params = { ...preset, ...(state.value ? { state: state.value } : {}), q: search.value.trim(), physicianId: physician.value, from: from.value, to: to.value, sort: sort.value, page, pageSize: PAGE_SIZE };
    try {
      const res = await api('GET', `/admin/report-review${qs(params)}`);
      const c = res.counts;
      mount(counts, physicianOnly
        ? [stat(t('rr.card.assigned'), c.awaiting_physician), stat(t('rr.card.decided'), c.physician_returned)]
        : [stat(t('rr.state.awaiting_qa'), c.awaiting_qa), stat(t('rr.state.under_review'), c.under_review), stat(t('rr.state.awaiting_physician'), c.awaiting_physician),
          stat(t('rr.state.physician_returned'), c.physician_returned), stat(t('rr.card.blocked'), c.blocked, c.blocked ? 'warn' : null),
          stat(t('rr.state.ready_for_release'), c.ready_for_release), stat(t('rr.card.mine'), c.mine), stat(t('rr.state.released'), c.released)]);
      mount(banner, res.notificationFailures > 0 ? alertBox('warning', t('rr.notifyFailedTitle'), t('rr.notifyFailedBody', { count: res.notificationFailures })) : null);
      mount(list, res.items.length ? table(
        ['', t('rr.col.uploaded'), t('rr.col.order'), t('rr.col.kit'), t('rr.col.initials'), t('report.version'), t('rr.col.state'), t('rr.col.physicianDecision'), t('rr.col.assignedPhysician'), t('rr.col.owner')],
        res.items.map((r) => [
          // First, so it is never cut off at the edge of a wide table.
          h('a', { href: pageUrl('admin-report', { id: r.reportFileId }) }, t('rr.open')),
          when(r.uploadedAt), ltr(r.orderId), ltr(r.kitId), r.patientInitials, String(r.version),
          h('span', { class: `p-badge${r.blocked ? ' p-badge--warning' : ''}` }, t(`rr.state.${r.state}`)),
          r.physicianDecision ? t(`rr.decision.${r.physicianDecision}`) : (r.physicianRequired ? t('rr.decision.pending') : '–'),
          r.assignedPhysician ? ltr(r.assignedPhysician) : (r.state === 'awaiting_physician' ? t('rr.anyPhysician') : '–'),
          r.owner ? ltr(r.owner) : '–',
        ]), { caption: t('rr.title') }) : h('div', { class: 'p-card' }, h('p', { class: 'p-muted' }, t('rr.emptyFiltered'))));
      const pages = Math.max(1, Math.ceil(res.total / res.pageSize));
      const prev = h('button', { type: 'button', class: 'p-btn p-btn--ghost', disabled: page <= 1 || undefined }, t('rr.prev'));
      const next = h('button', { type: 'button', class: 'p-btn p-btn--ghost', disabled: page >= pages || undefined }, t('rr.next'));
      prev.addEventListener('click', () => { page -= 1; run(); });
      next.addEventListener('click', () => { page += 1; run(); });
      mount(pager, res.total > res.pageSize ? [prev, h('span', { class: 'p-small p-muted' }, t('rr.pageOf', { page, pages, total: res.total })), next] : null);
    } catch (err) {
      mount(list, alertBox('error', errorMessage(err)));
    }
  }
  const filters = h('form', { class: 'p-filter-grid', novalidate: true }, control(t('rr.search'), search), control(t('rr.col.state'), state),
    physicianOnly ? null : control(t('rr.col.assignedPhysician'), physician), control(t('rr.from'), from), control(t('rr.to'), to), control(t('rr.sortLabel'), sort),
    h('div', { class: 'p-actions' }, h('button', { type: 'submit', class: 'p-btn p-btn--ghost' }, t('admin.filter.apply'))));
  filters.addEventListener('submit', (e) => { e.preventDefault(); page = 1; run(); });
  drawTabs();
  mount(app, adminPage(t('rr.title'), physicianOnly ? t('rr.leadPhysician') : t('rr.lead'), alertBox('info', null, t('rr.pilotNote')), counts, banner,
    h('div', { class: 'p-card' }, filters), tabBar, list, pager));
  await run();
}
