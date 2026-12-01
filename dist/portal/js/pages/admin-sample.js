import { api } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { pageUrl } from '../core/paths.js';
import { alertBox, focusTitle } from '../core/ui.js';
import { actionForm, adminPage, card, control, dl, ltr, roleLabel, select, table, when } from './admin-common.js';
import { branchShort, sampleBadge, sampleStatus } from './sample-common.js';

const STATUSES = ['collected', 'packaged', 'ready_for_dispatch', 'dispatched', 'in_transit', 'received_by_laboratory', 'analysis_in_progress', 'analysis_completed', 'report_available', 'rejected'];

// One physical sample, identified by its permanent Kit ID (D10): complete custody timeline (append-only),
// dispatch and receipt details, corrections (appended, never edits) and recollection authorisation.
// The internal record id is used only in links and API paths, never shown.
export default async function render({ app }) {
  const id = new URLSearchParams(location.search).get('id');
  if (!id) return mount(app, adminPage(t('admin.sample.title'), null, alertBox('error', t('error.NOT_FOUND'))));
  draw(app, await api('GET', `/admin/samples/${encodeURIComponent(id)}`));
}

function draw(app, { sample: s, permissions }) {
  const after = async (message) => {
    draw(app, await api('GET', `/admin/samples/${encodeURIComponent(s.id)}`));
    document.getElementById('action-result')?.replaceChildren(alertBox('success', message));
    return false;
  };
  const handover = (e) => [
    e.handover?.courier ? `${t('sample.courier')}: ${e.handover.courier}` : null,
    e.handover?.shipmentTrackingNumber ? `${t('sample.shipmentTracking')}: ${e.handover.shipmentTrackingNumber}` : null,
    e.handover?.verification ? t(`admin.sample.verification.${e.handover.verification}`) : null,
    e.condition ? `${t('lab.condition')}: ${t(`sample.condition.${e.condition}`)}` : null,
    e.reasonCategory ? `${t('sample.rejectReason')}: ${t(`sample.reason.${e.reasonCategory}`)}` : null,
  ].filter(Boolean).join(' · ') || '–';
  const actions = [];
  if (permissions.correct) {
    const eventSel = select(s.events.map((e) => [String(e.id), `#${e.id} · ${sampleStatus(e.to)} · ${when(e.at)}`]), String(s.events.at(-1)?.id));
    const toSel = select(STATUSES.map((x) => [x, sampleStatus(x)]), s.status);
    actions.push(actionForm({
      summary: t('admin.sample.correct'), intro: t('admin.sample.correctIntro'), submitLabel: t('admin.sample.correctSubmit'), danger: true,
      fields: [h('div', { class: 'p-filter-grid' }, control(t('admin.sample.eventToCorrect'), eventSel), control(t('admin.sample.correctTo'), toSel))],
      run: async (reason) => { await api('POST', `/admin/samples/${s.id}/correct`, { eventId: Number(eventSel.value), toStatus: toSel.value, reason }); return after(t('admin.sample.corrected')); },
    }));
  }
  if (permissions.authorizeRecollection) {
    actions.push(actionForm({
      summary: t('admin.sample.recollect'), intro: t('admin.sample.recollectIntro'), submitLabel: t('admin.sample.recollectSubmit'),
      confirmText: t('admin.sample.recollectConfirm'),
      run: async (reason) => { await api('POST', `/admin/registrations/${s.registrationId}/recollection`, { reason }); return after(t('admin.sample.recollected')); },
    }));
  }
  mount(app, adminPage(t('admin.sample.title'), null,
    h('p', {}, h('a', { href: pageUrl('admin-samples') }, t('admin.sample.back'))),
    h('div', { id: 'action-result', 'aria-live': 'polite' }),
    card(null,
      h('div', { class: 'p-row p-row--between' }, h('p', { class: 'p-tracking-id', dir: 'ltr' }, s.kitId || t('admin.sample.noKit')), sampleBadge(s.status)),
      s.quarantined ? alertBox('warning', t('admin.sample.quarantinedTitle'), t('admin.sample.quarantinedBody', { at: when(s.quarantined.at) })) : null,
      h('div', { class: 'p-mt-m' }, dl([
        [t('m4.kitId'), s.kitId ? ltr(s.kitId) : t('admin.sample.noKit')],
        [t('admin.col.trackingId'), h('a', { href: pageUrl('admin-registration', { id: s.registrationId }) }, ltr(s.trackingId))],
        [t('staff.sampleType'), t('staff.sampleHair')],
        [t('admin.col.branch'), branchShort(s.branch)],
        [t('staff.collectedAt'), when(s.collectedAt)],
        [t('lab.since'), when(s.statusChangedAt)],
        [t('admin.sample.otherSamples'), h('span', {}, s.registrationSamples.map((x, i) => [i ? ' · ' : '',
          x.id === s.id ? ltr(x.kitId || t('admin.sample.noKit')) : h('a', { href: pageUrl('admin-sample', { id: x.id }) }, ltr(x.kitId || t('admin.sample.noKit'))),
          x.id === s.id ? '' : ` (${sampleStatus(x.status)})`]))],
        s.recollection ? [t('admin.sample.recollection'), `${when(s.recollection.at)} · ${s.recollection.by} · ${s.recollection.reason}`] : null,
      ]))),
    actions.length ? card(t('admin.regd.actions'), actions) : null,
    card(t('admin.sample.timeline'), table([t('admin.col.time'), t('admin.sample.step'), t('admin.sample.location'), t('admin.audit.actor'), t('admin.sample.details'), t('sample.remarks')],
      s.events.map((e) => [when(e.at),
        h('span', {}, e.type === 'correction' ? `${t('admin.sample.correction')} #${e.correctsEventId} → ` : '', sampleStatus(e.to), e.from ? h('span', { class: 'p-small p-muted' }, ` (${t('admin.sample.from')} ${sampleStatus(e.from)})`) : null),
        `${t(`admin.sample.loc.${e.locationType}`)}${e.branchCode ? ` · ${e.branchCode}` : ''}${e.identifiedBy ? ` · ${t(`admin.sample.id.${e.identifiedBy}`)}` : ''}`,
        h('span', {}, roleLabel(e.actorRole), h('br'), ltr(e.recordedBy)), handover(e), e.remarks || '–'])),
      h('p', { class: 'p-small p-muted p-mt-s' }, t('admin.sample.appendOnly')))));
  focusTitle();
}
