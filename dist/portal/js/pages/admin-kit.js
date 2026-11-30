import { api } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { pageUrl } from '../core/paths.js';
import { alertBox, errorMessage, focusTitle, setBusy } from '../core/ui.js';
import { adminPage, card, control, dl, select, table, textarea } from './admin-common.js';
import { branchName, kitBadge, kitStatus, ltr, when } from './kit-common.js';

/**
 * The complete kit record for administrators (kit.manage): inventory, history, label prints and, once the
 * kit is linked to an order, the linked identifiers. Patient details stay on the (audited) order page;
 * here only initials appear. Shared by the kit page and the kit scanner.
 */
export function kitRecordView(rec, onChanged) {
  const k = rec.kit;
  const none = t('kit.noOrder');
  const orders = rec.orders.length
    ? table([t('admin.ids.orderId'), t('admin.ids.customerId'), t('admin.ids.partnerRef'), t('admin.ids.initials'), t('kit.linkedAt'), t('kit.unlinkedAt')],
      rec.orders.map((o) => [h('a', { href: pageUrl('admin-registration', { id: o.registrationId }), class: 'p-ltr', dir: 'ltr' }, o.orderId || '–'), ltr(o.customerId), ltr(o.partnerRef),
        o.patientInitials, when(o.assignedAt), o.releasedAt ? `${when(o.releasedAt)} · ${o.releaseReason || ''}` : '–']), { caption: t('kit.ordersTitle') })
    : alertBox('info', null, none);
  const samples = rec.samples.length
    ? table([t('label.sampleId'), t('admin.col.status'), t('admin.ids.lisId'), t('kit.report')],
      rec.samples.map((s) => [ltr(s.sampleId), t(`admin.sampleStatus.${s.status}`), ltr(s.lisId), s.reportStatus ? t(`report.status.${s.reportStatus}`) : '–']), { caption: t('kit.samplesTitle') })
    : h('p', { class: 'p-muted p-small' }, t('kit.noSample'));
  const history = table([t('admin.col.time'), t('kit.event'), t('admin.col.status'), t('admin.col.branch'), t('kit.shipmentRef'), t('admin.col.reason'), t('kit.by')],
    rec.history.map((e) => [when(e.at), t(`kit.event.${e.event}`), e.to ? kitStatus(e.to) : '–', e.branch || '–', ltr(e.shipmentRef), e.reason || '–', ltr(e.by)]), { caption: t('kit.historyTitle') });
  const prints = rec.labelPrints.length
    ? table([t('admin.col.time'), t('label.sizeLabel'), t('kit.reprint'), t('admin.col.reason'), t('kit.by')],
      rec.labelPrints.map((p) => [when(p.at), p.size, p.reprint ? t('admin.yes') : t('admin.no'), p.reason || '–', ltr(p.by)]), { caption: t('kit.printsTitle') })
    : h('p', { class: 'p-muted p-small' }, t('kit.noPrints'));

  // Mark damaged / missing / revoked (server checks the allowed transitions).
  const status = select(['damaged', 'missing', 'revoked'].map((s) => [s, kitStatus(s)]), 'damaged');
  const reason = textarea({ rows: 2, maxlength: 500 });
  const out = h('div', { 'aria-live': 'polite' });
  const btn = h('button', { type: 'button', class: 'p-btn p-btn--ghost' }, t('kit.mark'));
  btn.addEventListener('click', async () => {
    setBusy(btn, true);
    try {
      await api('POST', '/admin/kits/mark', { kitIds: [k.id], status: status.value, reason: reason.value.trim() });
      await onChanged?.(t('kit.done.marked', { n: 1, same: 0 }));
    } catch (err) {
      setBusy(btn, false);
      mount(out, alertBox('error', errorMessage(err)));
    }
  });
  const terminal = ['consumed', 'revoked', 'damaged'].includes(k.status); // K2 (D9): damaged kits are permanently retired

  // K2 (D9): a missing (quarantined) kit is recovered only by an administrator who confirms it is unused and uncompromised.
  let recover = null;
  if (k.status === 'missing') {
    const rReason = textarea({ rows: 2, maxlength: 500 });
    const box = (label) => { const i = h('input', { type: 'checkbox' }); return { i, el: h('label', { class: 'p-check' }, i, h('span', {}, label)) }; };
    const unused = box(t('kit.recover.unused'));
    const intact = box(t('kit.recover.uncompromised'));
    const rOut = h('div', { 'aria-live': 'polite' });
    const rBtn = h('button', { type: 'button', class: 'p-btn p-btn--dark' }, t('kit.recover.button'));
    rBtn.addEventListener('click', async () => {
      if (!unused.i.checked || !intact.i.checked) { mount(rOut, alertBox('error', t('kit.recover.confirmBoth'))); return; }
      setBusy(rBtn, true);
      try {
        await api('POST', `/admin/kits/${k.id}/recover`, { reason: rReason.value.trim(), confirmUnused: true, confirmUncompromised: true });
        await onChanged?.(t('kit.recover.done'));
      } catch (err) { setBusy(rBtn, false); mount(rOut, alertBox('error', errorMessage(err))); }
    });
    recover = card(t('kit.recover.title'), h('div', { class: 'p-stack' }, h('p', { class: 'p-small p-muted' }, t('kit.recover.lead')),
      control(t('admin.col.reason'), rReason, t('kit.reasonHint')), unused.el, intact.el, rOut, h('div', { class: 'p-actions' }, rBtn)));
  }

  return h('div', { class: 'p-stack' },
    card(null, h('div', { class: 'p-row p-row--between' }, h('h2', { class: 'p-h2 p-ltr', dir: 'ltr', id: 'kit-title' }, `KIT ${k.kitId}`), kitBadge(k.status)),
      dl([
        [t('kit.kitId'), ltr(k.kitId)], [t('kit.created'), when(k.createdAt)], [t('kit.batch'), k.batch.note ? `${when(k.batch.createdAt)} · ${k.batch.note}` : when(k.batch.createdAt)],
        [t('kit.partner'), k.partner ? k.partner.code : '–'], [t('admin.col.branch'), branchName(k.branch)],
        k.statusReason ? [t('admin.col.reason'), k.statusReason] : null,
      ]),
      h('div', { class: 'p-actions' },
        h('a', { class: 'p-btn p-btn--ghost', href: pageUrl('admin-kit-labels', { ids: k.id }) }, t('kit.printLabel')),
        h('a', { class: 'p-btn p-btn--ghost', href: `/api/v1/admin/kits/${k.id}/qr.png?download=1` }, t('kit.downloadQr')))),
    card(t('kit.ordersTitle'), orders),
    card(t('kit.samplesTitle'), samples, h('p', { class: 'p-small p-muted' }, t('kit.laterPackages'))),
    card(t('kit.historyTitle'), history),
    card(t('kit.printsTitle'), prints),
    recover,
    terminal ? null : card(t('kit.markTitle'), h('div', { class: 'p-stack' }, control(t('kit.markAs'), status), control(t('admin.col.reason'), reason, t('kit.reasonHint')), out, h('div', { class: 'p-actions' }, btn))));
}

export default async function render({ app }) {
  const id = new URLSearchParams(location.search).get('id');
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) {
    mount(app, adminPage(t('kit.recordTitle'), null, alertBox('error', t('error.NOT_FOUND'))));
    return;
  }
  const draw = async (message) => {
    const rec = await api('GET', `/admin/kits/${id}`);
    mount(app, adminPage(t('kit.recordTitle'), null,
      h('p', {}, h('a', { href: pageUrl('admin-kits') }, t('kit.back'))),
      message ? alertBox('success', message) : null,
      kitRecordView(rec, draw)));
    focusTitle();
  };
  try {
    await draw();
  } catch (err) {
    mount(app, adminPage(t('kit.recordTitle'), null, alertBox('error', errorMessage(err))));
  }
}
