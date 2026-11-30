import { api } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { formatDateTime, t } from '../core/i18n.js';
import { alertBox, errorMessage, loading, pageHeading } from '../core/ui.js';

// K1 (owner decision D5, 1 Dec 2026): partner accounts see the operational status only: which kits of their assigned
// branches have a completed, released report. No initials, names, Order ID, clinical flags or report files.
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
  void onError;
  mount(host, h('ul', { class: 'p-list p-stack' }, res.items.map((r) => h('li', { class: 'p-card' },
    h('dl', { class: 'p-dl' },
      h('dt', {}, t('srep.kit')), h('dd', { class: 'p-ltr', dir: 'ltr' }, r.kitId || '–'),
      h('dt', {}, t('admin.col.status')), h('dd', {}, t('srep.completed')),
      h('dt', {}, t('rep.releasedAt')), h('dd', {}, formatDateTime(r.releasedAt)))))));
}
