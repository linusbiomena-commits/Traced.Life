import { can } from '../core/app.js';
import { api } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { formatDateTime, t } from '../core/i18n.js';
import { pageUrl } from '../core/paths.js';
import { alertBox, errorMessage, focusTitle, setBusy } from '../core/ui.js';
import { adminPage } from './admin-common.js';
import { KIT_SCANNER_LABELS, kitCodeFrom, ltr } from './kit-common.js';
import { newKey, sampleBadge, sampleScanner, stepsList } from './sample-common.js';

// Migration 0025 / D16: arrival at LinusBio MENA Central Inventory (after the MENA pickup at the partner branch, or a
// historical partner dispatch) and inspection. Scan the permanent Kit QR (camera, USB scanner or typed Kit ID);
// the scan itself changes nothing. Actions follow the current status and the employee's permission (server-checked):
// receive (package condition, discrepancies) → accept for shipment / hold (reason) / reject (reason). Logistics data only.
const REASONS = ['damaged_packaging', 'missing_sample', 'unreadable_label', 'identification_mismatch', 'insufficient_sample', 'other'];

export default async function render({ app, session }) {
  const result = h('div');
  let code = null;
  const show = async (c, message) => {
    const res = await api('POST', '/admin/mena/scan', { code: c });
    code = c;
    if (!res.sample) {
      return mount(result, alertBox('warning', t('mena.notASample', { kit: res.kit.kitId }), t(`kit.status.${res.kit.status}`)));
    }
    view(res.sample, message);
  };
  const scanner = sampleScanner(async (c) => {
    try { await show(c); } catch (err) { mount(scanner.status, alertBox('error', errorMessage(err))); }
  }, kitCodeFrom, KIT_SCANNER_LABELS);

  function actionForm(s, action) {
    const status = h('div', { 'aria-live': 'polite' });
    const cond = action === 'receive_at_mena' ? h('select', { class: 'p-input', required: true },
      h('option', { value: '' }, t('mena.chooseCondition')), h('option', { value: 'intact' }, t('mena.condition.intact')), h('option', { value: 'damaged' }, t('mena.condition.damaged'))) : null;
    const reason = action === 'reject_at_mena' ? h('select', { class: 'p-input', required: true }, h('option', { value: '' }, t('mena.chooseReason')),
      REASONS.map((r) => h('option', { value: r }, t(`sample.reason.${r}`)))) : null;
    const remarks = h('input', { class: 'p-input', maxlength: 1000, autocomplete: 'off' });
    const btn = h('button', { type: 'submit', class: action === 'reject_at_mena' ? 'p-btn p-btn--ghost' : 'p-btn p-btn--dark' }, t(`mena.action.${action}`));
    const form = h('form', { novalidate: true, class: 'p-stack p-details', 'data-action': action },
      h('h3', { class: 'p-h3' }, t(`mena.action.${action}`)),
      cond ? h('div', { class: 'p-field' }, h('label', { class: 'p-label' }, t('mena.packageCondition'), cond)) : null,
      reason ? h('div', { class: 'p-field' }, h('label', { class: 'p-label' }, t('mena.rejectReason'), reason)) : null,
      action === 'accept_for_shipment' && s.status !== 'on_hold_at_mena' ? null : h('div', { class: 'p-field' }, h('label', { class: 'p-label' },
        t(action === 'accept_for_shipment' ? 'mena.holdResolution' : action === 'receive_at_mena' ? 'mena.discrepancies' : action === 'hold_at_mena' ? 'mena.holdReason' : 'mena.notes'), remarks)),
      status, h('div', { class: 'p-actions' }, btn));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (cond && !cond.value) return mount(status, alertBox('error', t('error.CONDITION_REQUIRED')));
      if (reason && !reason.value) return mount(status, alertBox('error', t('error.REJECTION_REASON_REQUIRED')));
      if (action === 'hold_at_mena' && !remarks.value.trim()) return mount(status, alertBox('error', t('error.HOLD_REASON_REQUIRED')));
      if (action === 'accept_for_shipment' && s.status === 'on_hold_at_mena' && !remarks.value.trim()) return mount(status, alertBox('error', t('error.HOLD_RESOLUTION_REQUIRED')));
      setBusy(btn, true);
      try {
        const res = await api('POST', '/admin/mena/samples/action', {
          code, action, expectedStatus: s.status, idempotencyKey: newKey(),
          ...(cond ? { condition: cond.value } : {}), ...(reason ? { reasonCategory: reason.value } : {}), ...(remarks.value.trim() ? { remarks: remarks.value.trim() } : {}),
        });
        view(res.sample, t('mena.done', { status: t(`admin.sampleStatus.${res.status}`) }));
      } catch (err) { setBusy(btn, false); mount(status, alertBox('error', errorMessage(err))); }
    });
    return form;
  }

  function view(s, message) {
    const d = s.menaDispatch; const r = s.menaReceipt; const i = s.internationalDispatch; const rd = s.readyForPickup; const pu = s.menaPickup;
    mount(result, h('section', { class: 'p-card p-stack', 'aria-labelledby': 'mena-kit' },
      message ? alertBox('success', message) : null,
      h('div', { class: 'p-row p-row--between' }, h('h2', { class: 'p-h2 p-ltr', id: 'mena-kit', dir: 'ltr' }, s.kitId || '–'), sampleBadge(s.status)),
      h('dl', { class: 'p-dl p-dl--strong', 'data-identifiers': '' },
        h('dt', {}, t('m4.kitId')), h('dd', {}, ltr(s.identifiers.kitId)),
        h('dt', {}, t('dash.customerId')), h('dd', {}, ltr(s.identifiers.customerId)),
        h('dt', {}, t('orders.orderId')), h('dd', {}, ltr(s.identifiers.orderId)),
        h('dt', {}, t('staffkit.partnerRef')), h('dd', {}, ltr(s.identifiers.partnerId)),
        h('dt', {}, t('mena.origin')), h('dd', {}, `${s.originPartner?.code || '–'} · ${s.branch?.code || ''}`),
        h('dt', {}, t('staff.collectedAt')), h('dd', {}, formatDateTime(s.collectedAt)),
        rd ? [h('dt', {}, t('pickup.readyAt')), h('dd', {}, [formatDateTime(rd.at), rd.packageCondition ? t(`mena.condition.${rd.packageCondition}`) : null, rd.notes].filter(Boolean).join(' · '))] : null,
        pu ? [h('dt', {}, t('pickup.pickedUpAt')), h('dd', {}, [formatDateTime(pu.at), pu.packageCondition ? t(`mena.condition.${pu.packageCondition}`) : null, pu.discrepancies,
          pu.partnerAcknowledgedAt ? t('partner.ack.doneAt', { at: formatDateTime(pu.partnerAcknowledgedAt) }) : t('pickup.ackPending')].filter(Boolean).join(' · '))] : null,
        d ? [h('dt', {}, t('partner.historicalDispatch')), h('dd', {}, `${formatDateTime(d.at)} · ${t(`mena.condition.${d.packageCondition || 'intact'}`)}${d.courier ? ` · ${d.courier}` : ''}${d.trackingNumber ? ` · ${d.trackingNumber}` : ''}`)] : null,
        r ? [h('dt', {}, t('mena.receivedAt')), h('dd', {}, `${formatDateTime(r.at)} · ${t(`mena.condition.${r.condition || 'intact'}`)}${r.notes ? ` · ${r.notes}` : ''}`)] : null,
        s.menaHold ? [h('dt', {}, t(s.status === 'on_hold_at_mena' ? 'mena.holdReason' : 'mena.earlierHold')), h('dd', {}, `${formatDateTime(s.menaHold.at)} · ${s.menaHold.reason || '–'}`)] : null,
        i ? [h('dt', {}, t('mena.internationalDispatch')), h('dd', {}, [i.courier, i.shipmentTrackingNumber, i.laboratory].filter(Boolean).join(' · '))] : null),
      s.allowedActions.length ? s.allowedActions.map((a) => actionForm(s, a))
        : alertBox('info', null, s.status === 'ready_for_shipment' ? t('mena.readyHint') : s.status === 'ready_for_dispatch' ? t('pickup.useQueue') : t(can(session, 'mena.receive') ? 'mena.noActionStage' : 'mena.noActionPermission')),
      s.status === 'ready_for_dispatch' ? h('p', {}, h('a', { href: pageUrl('admin-mena-pickups') }, t('pickup.title'))) : null,
      s.status === 'ready_for_shipment' ? h('p', {}, h('a', { href: pageUrl('admin-shipments') }, t('mena.shipmentsTitle'))) : null,
      h('details', { class: 'p-details' }, h('summary', {}, t('sample.history')), stepsList(s.steps))));
    result.querySelector('h2')?.focus?.();
  }

  mount(app, adminPage(t('mena.receiveTitle'), t('mena.receiveLead'),
    h('p', {}, h('a', { href: pageUrl('admin-mena') }, t('mena.back'))), scanner.el, result));
  focusTitle();
  const preset = decodeURIComponent(location.hash.slice(1));
  if (preset && /^TRC-SA-\d{5,}$/.test(preset)) { history.replaceState(null, '', location.pathname); scanner.prefill(preset); await scanner.submit(); }
}
