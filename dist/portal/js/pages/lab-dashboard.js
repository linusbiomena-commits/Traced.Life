import { api } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { formatDateTime, t } from '../core/i18n.js';
import { pageUrl } from '../core/paths.js';
import { alertBox, focusTitle, pageHeading } from '../core/ui.js';
import { table } from './admin-common.js';
import { branchShort, sampleBadge } from './sample-common.js';

// Laboratory dashboard: expected incoming samples (dispatched by branches), samples in the
// laboratory, today's figures. Operational lists only: no patient identity, age or gender (age and gender
// appear only on the single-sample scan view, Phase 9 D12).
export default async function render({ app }) {
  const [me, d] = await Promise.all([api('GET', '/lab/me'), api('GET', '/lab/dashboard')]);
  // D10: the permanent Kit ID identifies the sample (a quarantined legacy record has none and cannot be opened here).
  const ltrs = (v) => (v ? h('span', { class: 'p-ltr', dir: 'ltr' }, v) : '–');
  const open = (s) => (s.kitId ? h('a', { href: pageUrl('lab-scan', { sample: s.kitId }) }, h('span', { class: 'p-ltr', dir: 'ltr' }, s.kitId)) : '–');
  const stat = (n, label) => h('div', { class: 'p-card p-stat' }, h('p', { class: 'p-stat__value' }, String(n)), h('p', { class: 'p-muted p-small' }, label));
  mount(app, h('div', { class: 'p-wide' },
    h('div', { class: 'p-row p-row--between' },
      h('div', {}, h('p', { class: 'p-badge p-badge--muted' }, t('lab.portal')), h('div', { class: 'p-mt-s' }, pageHeading(me.operator.name ? t('staff.welcome', { name: me.operator.name.split(' ')[0] }) : t('lab.title'), t('lab.lead')))),
      h('a', { class: 'p-btn p-btn--dark p-btn--lg', href: pageUrl('lab-scan') }, t('lab.scanButton'))),
    h('div', { class: 'p-stack p-mt-m' },
      // K1: say clearly which laboratory this account works for, or that it has none (then no sample is ever shown).
      me.laboratories?.length
        ? h('p', { class: 'p-small', 'data-lab-assignment': 'assigned' }, t('lab.assignedTo'), ' ', h('strong', {}, me.laboratories.map((l) => `${l.code} · ${l.name}`).join(', ')))
        : h('div', { 'data-lab-assignment': 'none' }, alertBox('warning', t('lab.noLabTitle'), t('lab.noLabBody'))),
      h('div', { class: 'p-grid p-grid--stats' }, stat(d.incoming.length, t('lab.stat.incoming')), stat(d.inLaboratory.length, t('lab.stat.inLab')),
        stat(d.today.received, t('lab.stat.receivedToday')), stat(d.today.reportsAvailable, t('lab.stat.reportsToday'))),
      h('section', { class: 'p-card', 'aria-labelledby': 'incoming' }, h('h2', { class: 'p-h2', id: 'incoming' }, t('lab.incoming')),
        h('p', { class: 'p-small p-muted p-mt-s' }, t('lab.incomingNote')),
        h('div', { class: 'p-mt-m' }, table([t('m4.kitId'), t('dash.customerId'), t('staff.trackingId'), t('staffkit.partnerRef'), t('m4.lisId'), t('sample.courier'), t('sample.shipmentTracking'), t('mena.internationalDispatch'), t('admin.col.status')],
          d.incoming.map((s) => [open(s), ltrs(s.identifiers?.customerId), ltrs(s.trackingId), ltrs(s.identifiers?.partnerId), ltrs(s.identifiers?.lisId), s.dispatch?.courier || '–', ltrs(s.dispatch?.shipmentTrackingNumber), s.dispatch?.at ? formatDateTime(s.dispatch.at) : '–', sampleBadge(s.status)])))),
      h('section', { class: 'p-card', 'aria-labelledby': 'inlab' }, h('h2', { class: 'p-h2', id: 'inlab' }, t('lab.inLab')),
        h('div', { class: 'p-mt-m' }, table([t('m4.kitId'), t('staff.trackingId'), t('admin.col.status'), t('lab.since')],
          d.inLaboratory.map((s) => [open(s), h('span', { class: 'p-ltr', dir: 'ltr' }, s.trackingId), sampleBadge(s.status), formatDateTime(s.statusChangedAt)])))))));
  focusTitle();
}
