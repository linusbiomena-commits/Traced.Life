import { api } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { formatDateTime, t } from '../core/i18n.js';
import { reportButtons } from '../core/report-file.js';
import { alertBox, errorMessage, loading, pageHeading } from '../core/ui.js';

// Phase 9 Milestone 5: My Reports. Own orders only (self and the dependents this account registered); a report can
// be opened only after LinusBio MENA has reviewed and released it. Files open through the authenticated API in
// parts; there is no public or permanent link.
const STAGES = ['laboratory', 'analysis_completed', 'uploaded', 'under_review', 'awaiting_physician', 'ready', 'released'];

export default async function render({ app }) {
  const host = h('div', {}, loading());
  const status = h('div', { 'aria-live': 'polite' });
  mount(app, h('div', { class: 'p-medium' }, pageHeading(t('rep.title'), t('rep.lead')), status, host));
  let items;
  try {
    ({ items } = await api('GET', '/me/reports'));
  } catch (err) {
    return mount(host, alertBox('error', errorMessage(err)));
  }
  if (!items.length) return mount(host, h('div', { class: 'p-card' }, h('p', { class: 'p-muted' }, t('rep.empty'))));
  const onError = (err) => mount(status, alertBox('error', errorMessage(err)));
  mount(host, h('ul', { class: 'p-list p-stack' }, items.map((o) => {
    const name = `${o.patient.firstName} ${o.patient.lastName}`;
    const stage = o.stage && STAGES.includes(o.stage) ? t(`rep.stage.${o.stage}`) : t('rep.stage.none');
    const r = o.report;
    return h('li', { class: 'p-card' },
      h('div', { class: 'p-row p-row--between' },
        h('div', {}, h('p', { class: 'p-item__title' }, name, o.patient.relationship !== 'self' ? h('span', { class: 'p-muted p-small' }, ` · ${t(`rep.rel.${o.patient.relationship}`)}`) : null),
          h('p', { class: 'p-small' }, t('rep.orderId'), ' ', h('span', { class: 'p-ltr', dir: 'ltr' }, o.orderId || '–'))),
        h('span', { class: `p-badge ${r ? 'p-badge' : 'p-badge--muted'}` }, r ? t('rep.stage.released') : stage)),
      r
        ? h('div', { class: 'p-mt-s p-stack' },
            h('dl', { class: 'p-dl' },
              h('dt', {}, t('rep.releasedAt')), h('dd', {}, formatDateTime(r.releasedAt)),
              h('dt', {}, t('rep.version')), h('dd', {}, String(r.version)),
              h('dt', {}, t('rep.physician')), h('dd', {}, r.physicianReviewed ? t('rep.physicianYes') : t('rep.physicianNo'))),
            r.consultationOffered ? alertBox('info', t('rep.consultTitle'), t('rep.consultBody')) : null,
            reportButtons({ h, t, path: `/me/reports/${r.id}/file`, onError }))
        : h('p', { class: 'p-small p-muted p-mt-s' }, t('rep.notYet')));
  })));
}
