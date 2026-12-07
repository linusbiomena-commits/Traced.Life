import { api } from '../core/api.js';
import { h, mount, nextId } from '../core/dom.js';
import { formatDate, formatDateTime, t } from '../core/i18n.js';
import { pageUrl } from '../core/paths.js';
import { alertBox, errorMessage, focusTitle, loading, setBusy } from '../core/ui.js';
import { can } from '../core/app.js';
import { adminPage } from './admin-common.js';
import { ltr } from './kit-common.js';

// Migration 0025: international shipments (LinusBio MENA → laboratory). Courier details are entered MANUALLY: no courier
// integration, no booking, no charges, no automatic tracking. Each kit keeps its own records; the dispatch is all-or-nothing.
export default async function render({ app, session }) {
  const canShip = can(session, 'mena.ship'); // view-only roles see the lists without the shipping controls
  let knownTracking = new Set(); let dupAcknowledged = '';
  const readyBox = h('div', {}, loading());
  const shipList = h('div', {}, loading());
  const note = h('div', { 'aria-live': 'polite' });
  const selected = new Set();

  const lab = h('select', { class: 'p-input', id: 'sh-lab', required: true }, h('option', { value: '' }, t('m4.labChoose')));
  const courier = h('input', { class: 'p-input', id: 'sh-courier', maxlength: 120, autocomplete: 'off' });
  const awb = h('input', { class: 'p-input p-ltr', id: 'sh-awb', maxlength: 120, autocomplete: 'off', dir: 'ltr' });
  const date = h('input', { class: 'p-input', id: 'sh-date', type: 'date', value: new Date().toISOString().slice(0, 10) });
  const eta = h('input', { class: 'p-input', id: 'sh-eta', type: 'date' });
  const notes = h('input', { class: 'p-input', id: 'sh-notes', maxlength: 1000, autocomplete: 'off' });
  const prepare = h('button', { type: 'button', class: 'p-btn p-btn--dark' }, t('mena.prepare'));
  const fld = (el, key) => h('div', { class: 'p-field' }, h('label', { class: 'p-label', for: el.id }, t(key)), el);

  prepare.addEventListener('click', async () => {
    if (!selected.size) return mount(note, alertBox('error', t('mena.selectKits')));
    if (!lab.value || courier.value.trim().length < 2 || awb.value.trim().length < 2 || !date.value) return mount(note, alertBox('error', t('mena.courierRequired')));
    const tracking = awb.value.trim().toUpperCase();
    if (knownTracking.has(tracking) && dupAcknowledged !== tracking) { // warn once; a second click confirms on purpose
      dupAcknowledged = tracking;
      return mount(note, alertBox('warning', t('mena.duplicateTracking', { awb: awb.value.trim() })));
    }
    setBusy(prepare, true);
    try {
      const { shipment } = await api('POST', '/admin/mena/shipments', {
        laboratoryId: lab.value, courier: courier.value.trim(), trackingNumber: awb.value.trim(), shipmentDate: date.value,
        ...(eta.value ? { expectedDelivery: eta.value } : {}), ...(notes.value.trim() ? { notes: notes.value.trim() } : {}), sampleIds: [...selected],
      });
      selected.clear();
      mount(note, alertBox('success', t('mena.prepared', { n: shipment.items.length })));
      await Promise.all([loadReady(), loadShipments()]);
    } catch (err) { mount(note, alertBox('error', errorMessage(err))); }
    finally { setBusy(prepare, false); }
  });

  async function loadReady() {
    try {
      const { items } = await api('GET', '/admin/mena/ready');
      prepare.disabled = !items.length;
      mount(readyBox, items.length ? h('div', { class: 'p-table-wrap' }, h('table', { class: 'p-table' },
        h('thead', {}, h('tr', {}, ['', t('kit.kitId'), t('dash.customerId'), t('orders.orderId'), t('staffkit.partnerRef'), t('mena.origin'), t('mena.readySince')].map((x) => h('th', { scope: 'col' }, x)))),
        h('tbody', {}, items.map((x) => {
          const id = nextId('rk');
          const box = canShip ? h('input', { type: 'checkbox', id, 'aria-label': x.kitId }) : h('span');
          if (canShip) box.addEventListener('change', () => (box.checked ? selected.add(x.sampleId) : selected.delete(x.sampleId)));
          return h('tr', {}, h('td', {}, box), h('td', {}, ltr(x.kitId)), h('td', {}, ltr(x.customerId)), h('td', {}, ltr(x.orderId)), h('td', {}, ltr(x.partnerId)),
            h('td', {}, `${x.originPartner || '–'} · ${x.originBranch}${x.fixedLaboratory ? ` · ${t('mena.fixedLab', { lab: x.fixedLaboratory })}` : ''}`), h('td', {}, formatDateTime(x.readySince)));
        })))) : alertBox('info', null, t('mena.noneReady')));
    } catch (err) { mount(readyBox, alertBox('error', errorMessage(err))); }
  }

  function shipmentRow(s) {
    const msg = h('div', { 'aria-live': 'polite' });
    const dispatch = s.status === 'prepared' && canShip ? h('button', { type: 'button', class: 'p-btn p-btn--dark' }, t('mena.dispatchToLab')) : null;
    const cancel = s.status === 'prepared' && canShip ? h('button', { type: 'button', class: 'p-btn p-btn--ghost' }, t('mena.cancelShipment')) : null;
    const detail = h('div');
    // In-page confirmation panels (no browser dialogs).
    const panel = h('div');
    dispatch?.addEventListener('click', () => {
      const yes = h('button', { type: 'button', class: 'p-btn p-btn--dark' }, t('mena.dispatchConfirmBtn'));
      const no = h('button', { type: 'button', class: 'p-btn p-btn--ghost', onclick: () => mount(panel, null) }, t('mena.keepPrepared'));
      yes.addEventListener('click', async () => {
        setBusy(yes, true);
        try { await api('POST', `/admin/mena/shipments/${s.id}/dispatch`, {}); await Promise.all([loadReady(), loadShipments()]); }
        catch (err) { setBusy(yes, false); mount(msg, alertBox('error', errorMessage(err))); }
      });
      mount(panel, h('div', { class: 'p-card p-stack', role: 'group', 'aria-label': t('mena.dispatchToLab') }, alertBox('warning', null, t('mena.confirmDispatch', { n: s.kits, lab: s.laboratory.code })), h('div', { class: 'p-actions' }, yes, no)));
      yes.focus();
    });
    cancel?.addEventListener('click', () => {
      const rid = nextId('cr');
      const reason = h('textarea', { class: 'p-input', id: rid, rows: 2, maxlength: 500 });
      const yes = h('button', { type: 'button', class: 'p-btn p-btn--danger' }, t('mena.cancelShipment'));
      const no = h('button', { type: 'button', class: 'p-btn p-btn--ghost', onclick: () => mount(panel, null) }, t('mena.keepPrepared'));
      yes.addEventListener('click', async () => {
        if (reason.value.trim().length < 5) return mount(msg, alertBox('error', t('mena.cancelReasonShort')));
        setBusy(yes, true);
        try { await api('POST', `/admin/mena/shipments/${s.id}/cancel`, { reason: reason.value.trim() }); await Promise.all([loadReady(), loadShipments()]); }
        catch (err) { setBusy(yes, false); mount(msg, alertBox('error', errorMessage(err))); }
      });
      mount(panel, h('div', { class: 'p-card p-stack' }, h('div', { class: 'p-field' }, h('label', { class: 'p-label', for: rid }, t('mena.cancelReason')), reason), h('div', { class: 'p-actions' }, yes, no)));
      reason.focus();
    });
    const more = h('button', { type: 'button', class: 'p-linkbtn' }, t('mena.showKits'));
    more.addEventListener('click', async () => {
      try {
        const { shipment } = await api('GET', `/admin/mena/shipments/${s.id}`);
        mount(detail, h('ul', { class: 'p-list' }, shipment.items.map((i) => h('li', {}, ltr(i.kitId), ' · ', ltr(i.orderId), ' · ', ltr(i.customerId), ' · ', ltr(i.partnerId || '–'), ' · ', t(`admin.sampleStatus.${i.status}`)))));
      } catch (err) { mount(detail, alertBox('error', errorMessage(err))); }
    });
    return h('li', { class: 'p-item p-stack', 'data-shipment': s.status },
      h('div', { class: 'p-row p-row--between' },
        h('p', { class: 'p-item__title' }, `${s.courier} · `, ltr(s.trackingNumber), ` → ${s.laboratory.code}`),
        h('span', { class: `p-badge${s.status === 'cancelled' ? ' p-badge--muted' : ''}` }, t(`mena.shipStatus.${s.status}`))),
      h('p', { class: 'p-item__meta' }, h('span', {}, t('mena.kitsCount', { n: s.kits })), h('span', {}, `${t('mena.shipmentDate')}: ${formatDate(s.shipmentDate)}`),
        s.expectedDelivery ? h('span', {}, `${t('mena.expectedDelivery')}: ${formatDate(s.expectedDelivery)}`) : null,
        s.dispatchedAt ? h('span', {}, `${t('mena.dispatchedAt')}: ${formatDateTime(s.dispatchedAt)} · ${s.dispatchedBy || ''}`) : h('span', {}, `${t('mena.preparedAt')}: ${formatDateTime(s.preparedAt)} · ${s.preparedBy || ''}`)),
      s.notes ? h('p', { class: 'p-small p-muted' }, s.notes) : null,
      h('div', { class: 'p-actions' }, dispatch, cancel, more), panel, msg, detail);
  }
  async function loadShipments() {
    try {
      const { items } = await api('GET', '/admin/mena/shipments');
      knownTracking = new Set(items.filter((x) => x.status !== 'cancelled').map((x) => String(x.trackingNumber || '').trim().toUpperCase()));
      mount(shipList, items.length ? h('ul', { class: 'p-list' }, items.map(shipmentRow)) : alertBox('info', null, t('mena.noShipments')));
    } catch (err) { mount(shipList, alertBox('error', errorMessage(err))); }
  }

  api('GET', '/admin/mena/laboratories').then(({ items }) => items.forEach((l) => lab.append(h('option', { value: l.id }, `${l.code} · ${l.name} (${l.country})`)))).catch(() => {});
  mount(app, adminPage(t('mena.shipmentsTitle'), t('mena.shipmentsLead'),
    h('p', {}, h('a', { href: pageUrl('admin-mena') }, t('mena.back'))),
    h('section', { class: 'p-card p-stack', 'aria-labelledby': 'ready-title' }, h('h2', { class: 'p-h2', id: 'ready-title' }, t('mena.readyTitle')), readyBox,
      canShip ? [h('h3', { class: 'p-h3' }, t('mena.courierTitle')), h('p', { class: 'p-small p-muted' }, t('mena.manualNote')),
        h('div', { class: 'p-filter-grid' }, fld(lab, 'm4.destinationLab'), fld(courier, 'mena.courier'), fld(awb, 'mena.awb'), fld(date, 'mena.shipmentDate'), fld(eta, 'mena.expectedDelivery'), fld(notes, 'mena.notes')),
        note, h('div', { class: 'p-actions' }, prepare)] : h('p', { class: 'p-small p-muted' }, t('mena.viewOnly'))),
    h('section', { class: 'p-card p-stack', 'aria-labelledby': 'ship-title' }, h('h2', { class: 'p-h2', id: 'ship-title' }, t('mena.shipmentsList')), shipList)));
  focusTitle();
  await Promise.all([loadReady(), loadShipments()]);
}
