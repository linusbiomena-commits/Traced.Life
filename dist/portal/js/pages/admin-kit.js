import { api } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { pageUrl } from '../core/paths.js';
import { alertBox, errorMessage, focusTitle, setBusy } from '../core/ui.js';
import { adminPage, auditActionLabel, card, control, dl, historyReason, idOrPending, labelFrom, roleLabel, select, table, textarea } from './admin-common.js';

// Timeline rows carry internal codes; each kind has its own label family (codes themselves are unchanged).
const STATE_KEYS = { kit: ['kit.status.'], custody: ['admin.sampleStatus.'], report: ['rr.state.'], order: ['status.'] };
const EVENT_KEYS = { kit: ['kit.event.'], custody: ['kd.event.', 'admin.sampleStatus.'], report: ['kd.event.', 'rr.action.'], order: ['status.'] };
const codeLabel = (families, code) => (code ? labelFrom((families || []).map((p) => p + code), code) : '–');
const byText = (by, role) => (by ? `${by}${role ? ` (${roleLabel(role)})` : ''}` : (role ? roleLabel(role) : '–'));
const reasonText = (r) => (r ? labelFrom([`sample.reason.${r}`], historyReason(r)) : '–');
import { branchName, kitBadge, kitStatus, ltr, when } from './kit-common.js';

/**
 * K3 (owner approval 1 Dec 2026): central Kit Details. Everything linked to this permanent Kit ID in one place,
 * shown according to the administrator's permissions (full names only with registration.read_full, audit entries
 * only with audit.read). Consent choices, questionnaire answers and report contents are never shown here.
 */
function kitDetailsView(d, k) {
  if (!d) return null;
  const yes = (v) => (v ? t('admin.yes') : t('admin.no'));
  const ind = (v) => (v == null ? '–' : t(`kd.ind.${v}`) === `kd.ind.${v}` ? String(v) : t(`kd.ind.${v}`));
  const overview = card(t('kd.overview'), h('div', { class: 'p-row' },
    h('img', { src: `/api/v1/admin/kits/${k.id}/qr.png`, alt: t('kd.qrAlt', { kit: k.kitId }), width: 120, height: 120, class: 'p-kd-qr' }),
    dl([
      [t('kit.kitId'), ltr(k.kitId)], [t('kd.product'), 'TRACED'], [t('admin.col.status'), kitBadge(k.status)],
      [t('kd.responsible'), k.branch ? `${k.partner ? k.partner.code + ' · ' : ''}${branchName(k.branch)}` : (k.partner ? k.partner.code : t('kd.lifeSciences'))],
      [t('kit.created'), when(k.createdAt)], [t('kd.statusChanged'), when(k.statusChangedAt)],
    ])));

  const orderCards = d.orders.map((o) => card(`${t('kd.order')} ${o.identifiers.orderId}`, h('div', { class: 'p-stack' },
    o.link && o.link.releasedAt ? alertBox('info', null, t('kd.linkReleased', { at: when(o.link.releasedAt), reason: o.link.releaseReason || '' })) : null,
    // D10 (final): exactly the five business identifiers, with a clear placeholder when one is not entered yet.
    h('h3', { class: 'p-h3' }, t('kd.identifiers')),
    dl([
      [t('kit.kitId'), idOrPending(o.identifiers.kitId)], [t('admin.ids.customerId'), idOrPending(o.identifiers.customerId)],
      [t('admin.ids.orderId'), o.identifiers.orderId ? h('a', { href: pageUrl('admin-registration', { id: o.registrationId }), class: 'p-ltr', dir: 'ltr' }, o.identifiers.orderId) : idOrPending(null)],
      [t('admin.ids.partnerRef'), idOrPending(o.identifiers.partnerId)], [t('admin.ids.lisId'), idOrPending(o.identifiers.lisId)],
    ]),
    h('h3', { class: 'p-h3' }, t('kd.order')),
    dl([
      [t('kd.product'), 'TRACED'], [t('admin.col.status'), t(`status.${o.orderStatus}`)], [t('kd.orderedAt'), when(o.orderedAt)],
      [t('orders.method'), t(`orders.method.${o.collectionMethod}`)], [t('kit.partner'), o.partner ? `${o.partner.code} · ${o.partner.name}` : '–'], [t('admin.col.branch'), o.branch ? `${o.branch.code} · ${o.branch.name}` : t('admin.regd.noBranch')],
      o.link ? [t('kit.linkedAt'), `${when(o.link.assignedAt)} · ${o.link.assignedBy || ''}${o.link.replacesEarlierLink ? ` · ${t('kd.replacement')}` : ''}`] : null,
    ]),
    h('h3', { class: 'p-h3' }, t('kd.customer')),
    dl([
      [t('kd.relationship'), t(`kd.rel.${o.patient.relationship}`)],
      o.patient.firstName ? [t('detail.name'), `${o.patient.firstName} ${o.patient.lastName}`] : [t('admin.ids.initials'), o.patient.initials],
      [t('staff.age'), o.patient.age ? String(o.patient.age.years) : '–'], [t('staff.gender'), o.patient.gender ? t(`reg.gender.${o.patient.gender}`) : '–'],
      o.patient.birth ? [t('kd.birth'), o.patient.birth] : null,
      o.representative ? [t('kd.representative'), o.representative.restricted ? t('kd.restricted') : `${o.representative.name}${o.representative.mobile ? ` · ${o.representative.mobile}` : ''}`] : null,
    ]),
    h('h3', { class: 'p-h3' }, t('kd.status')),
    dl([
      [t('m4.mandatory'), o.indicators.mandatoryConsent.total ? `${o.indicators.mandatoryConsent.given}/${o.indicators.mandatoryConsent.total} · ${ind(o.indicators.mandatoryConsent.status)}` : ind(o.indicators.mandatoryConsent.status)],
      [t('m4.requiredQ'), ind(o.indicators.requiredQuestionnaire)], [t('m4.residenceQ'), ind(o.indicators.residenceSection)], [t('m4.optionalQ'), ind(o.indicators.optionalQuestionnaire)],
      [t('m4.identity'), o.identityVerification.patient ? `${ind(o.identityVerification.patient.status)} · ${when(o.identityVerification.patient.at)}` : '–'],
      [t('m4.guardianVer'), o.identityVerification.guardian ? `${ind(o.identityVerification.guardian.status)} · ${when(o.identityVerification.guardian.at)}` : ind(o.indicators.guardianVerification)],
      [t('pay.status'), t(`pay.s.${o.payment.status}`)], [t('m4.collectionElig'), yes(o.collection.eligible)],
      o.homeVisit ? [t('hv.appointment'), o.homeVisit.appointmentAt ? when(o.homeVisit.appointmentAt) : t(`hv.status.${o.homeVisit.status}`)] : null,
    ]))));

  const sampleCards = d.samples.map((s) => card(t('kd.sample'), h('div', { class: 'p-stack' },
    h('h3', { class: 'p-h3' }, t('kd.collection')),
    dl([
      [t('staff.sampleType'), t('staff.sampleHair')], [t('admin.col.status'), t(`admin.sampleStatus.${s.status}`)],
      [t('kd.collectedAt'), when(s.collectedAt)], [t('kd.collectedBy'), ltr(s.collectedBy)], [t('admin.col.branch'), `${s.branch.code} · ${s.branch.name}`],
      [t('kd.mode'), t(`kd.mode.${s.collectionMode}`)], [t('m4.area.label'), s.collectionArea ? t(`m4.area.${s.collectionArea}`) : '–'],
    ]),
    h('h3', { class: 'p-h3' }, t('kd.laboratory')),
    dl([
      [t('kd.lab'), s.laboratory ? `${s.laboratory.code} · ${s.laboratory.name}` : t('kd.notRouted')], [t('admin.ids.lisId'), idOrPending(s.lisId)],
      [t('kd.receivedAt'), s.receipt ? `${when(s.receipt.at)} · ${s.receipt.by || ''}` : '–'], [t('kd.condition'), s.receipt?.condition ? t(`kd.cond.${s.receipt.condition}`) : '–'],
      s.rejection ? [t('kd.rejected'), `${when(s.rejection.at)} · ${s.rejection.reason || ''}`] : null,
    ]),
    h('h3', { class: 'p-h3' }, t('kd.reports')),
    s.reports.length ? table([t('kd.reportVersion'), t('kd.file'), t('kd.review'), t('kd.uploaded'), t('kd.qa'), t('kd.released'), t('kd.revoked')],
      s.reports.map((r) => [`v${r.version}`, `${t(`report.status.${r.fileStatus}`)} · ${r.scanStatus}`, r.reviewState ? t(`kd.state.${r.reviewState}`) : '–',
        `${when(r.uploadedAt)} · ${r.uploadedBy || ''}`, r.qaAt ? `${when(r.qaAt)} · ${r.qaBy || ''}` : '–', r.releasedAt ? `${when(r.releasedAt)} · ${r.releasedBy || ''}` : '–',
        r.revokedAt || r.fileStatus === 'revoked' ? `${r.revokedAt ? when(r.revokedAt) : ''} ${r.revokeReason || ''}` : '–']), { caption: t('kd.reports') })
      : h('p', { class: 'p-muted p-small' }, t('kd.noReports')))));

  const timeline = card(t('kd.timeline'), d.timeline.length
    ? table([t('admin.col.time'), t('kd.kind'), t('kit.event'), t('kd.change'), t('kd.ref'), t('kit.by'), t('admin.col.reason')],
      d.timeline.map((e) => [when(e.at), t(`kd.kind.${e.kind}`), codeLabel(EVENT_KEYS[e.kind], e.event), `${codeLabel(STATE_KEYS[e.kind], e.from)} → ${codeLabel(STATE_KEYS[e.kind], e.to)}`, ltr(e.ref), byText(e.by, e.role), reasonText(e.reason)]), { caption: t('kd.timeline') })
    : h('p', { class: 'p-muted p-small' }, '–'));
  const audit = d.audit ? card(t('kd.audit'), d.audit.length
    ? table([t('admin.col.time'), t('kd.action'), t('kd.outcome'), t('kit.by')], d.audit.map((a) => [when(a.at), auditActionLabel(a.action), labelFrom([`admin.outcome.${a.outcome}`], a.outcome), byText(a.by, a.role)]), { caption: t('kd.audit') })
    : h('p', { class: 'p-muted p-small' }, '–')) : card(t('kd.audit'), h('p', { class: 'p-muted p-small' }, t('kd.auditNoPermission')));
  // With no order, the linked-orders card below already says so (no duplicate notice here).
  return [overview, ...orderCards, ...sampleCards, timeline, audit,
    h('p', { class: 'p-muted p-small' }, d.permissions.fullIdentity ? t('kd.fullNote') : t('kd.initialsNote'))];
}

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
    ? table([t('admin.col.status'), t('admin.ids.lisId'), t('kit.report')],
      rec.samples.map((s) => [t(`admin.sampleStatus.${s.status}`), ltr(s.lisId), s.reportStatus ? t(`report.status.${s.reportStatus}`) : '–']), { caption: t('kit.samplesTitle') })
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
    ...(rec.details ? kitDetailsView(rec.details, k) : []),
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
