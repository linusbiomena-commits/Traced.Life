import { api } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { alertBox, errorMessage, loading, setBusy } from '../core/ui.js';
import { adminPage, card, dl, ltr, select, table, textarea, when } from './admin-common.js';

// Phase 9 Milestone 4: Part D queue (data_rights.manage). Withdrawals already took effect when submitted; access, copy,
// correction and destruction requests are reviewed here (reply within 30 days). Opening a request shows its encrypted
// details and is audited. Nothing is deleted automatically (retention rules apply).
export default async function render({ app }) {
  const list = h('div', {}, loading());
  const detail = h('div');
  const openOnly = select([['1', t('dr.openOnly')], ['0', t('dr.all')]], '1', { 'aria-label': t('dr.filter') });
  openOnly.addEventListener('change', load);
  const reqText = (arr) => arr.map((r) => t(`dr.req.${r}`)).join(' · ');
  async function load() {
    try {
      const { items } = await api('GET', `/admin/data-rights?open=${openOnly.value}`);
      if (!items.length) return mount(list, alertBox('info', null, t('dr.none')));
      mount(list, table([t('dr.reference'), t('admin.ids.orderId'), t('dr.requests'), t('dr.submitted'), t('dr.due'), t('admin.col.status'), ''],
        items.map((x) => {
          const b = h('button', { type: 'button', class: 'p-linkbtn' }, t('dr.open'));
          b.addEventListener('click', () => show(x.id));
          return [ltr(x.reference), ltr(x.orderId), reqText(x.requests), when(x.submittedAt), when(x.dueBy), t(`dr.s.${x.status}`), b];
        })));
    } catch (err) { mount(list, alertBox('error', errorMessage(err))); }
  }
  async function show(id) {
    try {
      const { request: r } = await api('GET', `/admin/data-rights/${id}`);
      const status = select(['in_review', 'completed', 'rejected'].map((s) => [s, t(`dr.s.${s}`)]), 'in_review', { 'aria-label': t('admin.col.status') });
      const note = textarea({ rows: 2, maxlength: 1000, 'aria-label': t('dr.resolutionNote') });
      const save = h('button', { type: 'button', class: 'p-btn p-btn--dark' }, t('dr.record'));
      const msg = h('div', { 'aria-live': 'polite' });
      save.addEventListener('click', async () => {
        setBusy(save, true);
        try { await api('POST', `/admin/data-rights/${id}/events`, { status: status.value, note: note.value.trim() }); await show(id); await load(); }
        catch (err) { setBusy(save, false); mount(msg, alertBox('error', errorMessage(err))); }
      });
      const closed = ['completed', 'rejected'].includes(r.status);
      mount(detail, card(`${r.reference}`, dl([
        [t('dr.requests'), reqText(r.requests)], [t('admin.ids.orderId'), ltr(r.orderId)], [t('admin.ids.customerId'), ltr(r.customer.customerId)],
        [t('field.email'), ltr(r.customer.email)], [t('dr.role'), t(`dr.roleVal.${r.requesterRole}`)], [t('dr.signature'), r.customer.signatureName],
        [t('dr.details'), r.details || '–'], [t('dr.submitted'), when(r.submittedAt)], [t('dr.due'), when(r.dueBy)],
      ]), table([t('admin.col.time'), t('admin.col.status'), t('dr.note'), t('admin.col.role')], r.history.map((e) => [when(e.at), t(`dr.s.${e.status}`), e.note || '–', e.byRole || '–'])),
      closed ? null : h('div', { class: 'p-review-section' }, h('div', { class: 'p-actions' }, status, note, save), msg)));
      detail.scrollIntoView({ block: 'start' });
    } catch (err) { mount(detail, alertBox('error', errorMessage(err))); }
  }
  mount(app, adminPage(t('dr.adminTitle'), t('dr.adminLead'), alertBox('info', null, t('dr.placeholderNote')), h('div', { class: 'p-actions' }, openOnly), card(null, list), detail));
  await load();
}
