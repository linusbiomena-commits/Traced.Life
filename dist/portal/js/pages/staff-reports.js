import { api } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { formatDateTime, t } from '../core/i18n.js';
import { reportButtons } from '../core/report-file.js';
import { alertBox, errorMessage, loading, pageHeading } from '../core/ui.js';

// Phase 9 Milestone 5: authorised partner report viewers see RELEASED final reports of orders at their assigned
// branches only (initials, no other patient data in the list). Download is a separate permission. Every opening is
// audited. Ordinary collection staff do not have this page.
export default async function render({ app }) {
  const host = h('div', {}, loading());
  const status = h('div', { 'aria-live': 'polite' });
  mount(app, h('div', { class: 'p-wide' }, pageHeading(t('srep.title'), t('srep.lead')), alertBox('info', null, t('srep.auditNote')), status, host));
  let res;
  try {
    res = await api('GET', '/staff/reports');
  } catch (err) {
    return mount(host, alertBox('error', errorMessage(err)));
  }
  if (!res.items.length) return mount(host, h('div', { class: 'p-card' }, h('p', { class: 'p-muted' }, t('srep.empty'))));
  const onError = (err) => mount(status, alertBox('error', errorMessage(err)));
  mount(host, h('ul', { class: 'p-list p-stack' }, res.items.map((r) => h('li', { class: 'p-card' },
    h('dl', { class: 'p-dl' },
      h('dt', {}, t('rep.orderId')), h('dd', { class: 'p-ltr', dir: 'ltr' }, r.orderId || '–'),
      h('dt', {}, t('srep.kit')), h('dd', { class: 'p-ltr', dir: 'ltr' }, r.kitId || '–'),
      h('dt', {}, t('srep.initials')), h('dd', {}, r.patientInitials),
      h('dt', {}, t('rep.releasedAt')), h('dd', {}, formatDateTime(r.releasedAt)),
      h('dt', {}, t('rep.version')), h('dd', {}, String(r.version)),
      h('dt', {}, t('rep.physician')), h('dd', {}, r.physicianReviewed ? t('rep.physicianYes') : t('rep.physicianNo')),
      h('dt', {}, t('srep.consult')), h('dd', {}, r.consultationOffered ? t('admin.yes') : t('admin.no'))),
    reportButtons({ h, t, path: `/staff/reports/${r.id}/file`, canDownload: res.canDownload, onError })))));
}
