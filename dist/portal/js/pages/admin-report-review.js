import { api } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { pageUrl } from '../core/paths.js';
import { alertBox, errorMessage, loading } from '../core/ui.js';
import { adminPage, control, input, ltr, qs, select, table, when } from './admin-common.js';

// Phase 9 Milestone 5: LinusBio MENA report review queue (report reviewers and physicians). Initials only here;
// identity is shown on the record page, where every opening is audited.
const STATES = ['awaiting_qa', 'quarantined', 'under_review', 'correction_required', 'awaiting_physician', 'awaiting_personalisation', 'ready_for_release', 'released', 'revoked'];

export default async function render({ app, session }) {
  const perms = session?.permissions ?? [];
  const physicianOnly = perms.includes('report.physician_review') && !perms.includes('report.review');
  const state = select([['', t('admin.filter.any')], ...STATES.map((s) => [s, t(`rr.state.${s}`)])], physicianOnly ? 'awaiting_physician' : '');
  const orderId = input({ dir: 'ltr', autocomplete: 'off', placeholder: 'TRC-SA-MM/YY-00000' });
  const counts = h('div', { class: 'p-grid p-grid--stats' });
  const list = h('div', {}, loading());

  async function run() {
    mount(list, loading());
    try {
      const res = await api('GET', `/admin/report-review${qs({ state: state.value, orderId: orderId.value.trim() })}`);
      mount(counts, ['awaiting_qa', 'under_review', 'awaiting_physician', 'awaiting_personalisation', 'ready_for_release', 'released'].map((s) =>
        h('div', { class: 'p-card p-stat' }, h('p', { class: 'p-stat__value' }, String(res.counts[s] ?? 0)), h('p', { class: 'p-muted p-small' }, t(`rr.state.${s}`)))));
      mount(list, table(
        [t('rr.col.uploaded'), t('rr.col.order'), t('rr.col.kit'), t('rr.col.initials'), t('report.version'), t('rr.col.state'), t('rr.col.physician'), t('report.labTestId'), ''],
        res.items.map((r) => [
          when(r.uploadedAt), ltr(r.orderId), ltr(r.kitId), r.patientInitials, String(r.version), t(`rr.state.${r.state}`),
          r.physicianRequired === null ? '–' : t(r.physicianRequired ? 'admin.yes' : 'admin.no'), ltr(r.labTestId),
          h('a', { href: pageUrl('admin-report', { id: r.reportFileId }) }, t('rr.open')),
        ]), { caption: t('rr.title') }));
    } catch (err) {
      mount(list, alertBox('error', errorMessage(err)));
    }
  }
  const filters = h('form', { class: 'p-filter-grid', novalidate: true }, control(t('rr.col.state'), state), control(t('rr.col.order'), orderId),
    h('div', { class: 'p-actions' }, h('button', { type: 'submit', class: 'p-btn p-btn--ghost' }, t('admin.filter.apply'))));
  filters.addEventListener('submit', (e) => { e.preventDefault(); run(); });
  mount(app, adminPage(t('rr.title'), t('rr.lead'), alertBox('info', null, t('rr.pilotNote')), counts, h('div', { class: 'p-card' }, filters), list));
  await run();
}
