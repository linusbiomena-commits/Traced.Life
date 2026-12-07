import { api } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { pageUrl } from '../core/paths.js';
import { alertBox, errorMessage, loading, setBusy } from '../core/ui.js';
import { adminPage, card, input, ltr, select, table, when } from './admin-common.js';

// Phase 9 Milestone 4: home self-collection kits (LinusBio MENA, home_kit.manage). Assign a kit from inventory (scan or
// type the Kit ID), prepare it and record the dispatch to the customer (manual courier + tracking number; no courier
// integration). The customer then confirms receipt, DECLARES the collection and returns the kit; partner staff receive it.
export default async function render({ app }) {
  const list = h('div', {}, loading());
  const note = h('div', { 'aria-live': 'polite' });
  async function load() {
    try {
      const { items } = await api('GET', '/admin/home-kits');
      if (!items.length) return mount(list, alertBox('info', null, t('hk.none')));
      mount(list, table([t('admin.ids.orderId'), t('admin.ids.customerId'), t('admin.col.branch'), t('hk.status'), t('admin.ids.kit'), t('hk.outbound'), t('hk.return'), t('hk.actions')],
        items.map((x) => [
          h('a', { href: pageUrl('admin-registration', { id: x.registrationId }) }, ltr(x.orderId)), ltr(x.customerId), x.branchCode || t('admin.regd.noBranch'),
          t(`hk.s.${x.kit?.status || 'requested'}`), ltr(x.kit?.kitId),
          x.kit?.outbound ? [t(`hk.courier.${x.kit.outbound.courier}`), ' ', ltr(x.kit.outbound.trackingNumber)] : '–',
          x.kit?.return ? [t(`hk.courier.${x.kit.return.courier}`), ' ', ltr(x.kit.return.trackingNumber)] : '–',
          actions(x),
        ])));
    } catch (err) { mount(list, alertBox('error', errorMessage(err))); }
  }
  function actions(x) {
    const st = x.kit?.status || 'requested';
    const run = async (btn, path, body) => {
      setBusy(btn, true);
      try { await api('POST', `/admin/home-kits/${x.registrationId}/${path}`, body); mount(note, alertBox('success', t('hk.saved'))); await load(); }
      catch (err) { setBusy(btn, false); mount(note, alertBox('error', errorMessage(err))); }
    };
    if (st === 'requested') {
      const code = input({ dir: 'ltr', placeholder: t('hk.kitCode'), 'aria-label': t('hk.kitCode') });
      const b = h('button', { type: 'button', class: 'p-btn p-btn--ghost' }, t('hk.assign'));
      b.addEventListener('click', () => run(b, 'assign', { code: code.value.trim() }));
      return h('div', { class: 'p-actions' }, code, b);
    }
    if (st === 'kit_assigned') {
      const b = h('button', { type: 'button', class: 'p-btn p-btn--ghost' }, t('hk.prepare'));
      b.addEventListener('click', () => run(b, 'events', { status: 'kit_prepared' }));
      return b;
    }
    if (st === 'kit_prepared') {
      const courier = select(['dhl', 'aramex', 'smsa', 'other'].map((c) => [c, t(`hk.courier.${c}`)]), 'aramex', { 'aria-label': t('hk.courier') });
      const tn = input({ dir: 'ltr', placeholder: t('hk.tracking'), 'aria-label': t('hk.tracking') });
      const b = h('button', { type: 'button', class: 'p-btn p-btn--ghost' }, t('hk.dispatch'));
      b.addEventListener('click', () => run(b, 'events', { status: 'kit_dispatched', courier: courier.value, trackingNumber: tn.value.trim() }));
      return h('div', { class: 'p-actions' }, courier, tn, b);
    }
    // No action here: say what happens next (and since when), instead of a bare timestamp.
    return h('span', { class: 'p-small' }, t(`hk.next.${st}`), x.kit?.changedAt ? h('span', { class: 'p-muted' }, ` · ${t('hk.since', { at: when(x.kit.changedAt) })}`) : null);
  }
  mount(app, adminPage(t('hk.title'), t('hk.lead'), alertBox('info', null, t('hk.declaredNote')), note, card(null, list)));
  await load();
}
