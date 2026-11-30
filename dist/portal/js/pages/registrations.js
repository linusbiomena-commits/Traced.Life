import { api } from '../core/api.js';
import { h, icon, mount } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { pageUrl } from '../core/paths.js';
import { alertBox, pageHeading } from '../core/ui.js';
import { isCustomer, registrationItem } from './common.js';

export default async function render({ app, session }) {
  if (!isCustomer(session)) {
    mount(app, alertBox('info', t('dash.staffTitle'), t('dash.staffBody')));
    return;
  }
  const [{ items }, profile] = await Promise.all([api('GET', '/me/registrations'), api('GET', '/me/profile').then((r) => r.profile, () => null)]);
  // Package 2C: My Orders, current orders first, then past ones (report delivered, cancelled or rejected).
  const PAST = ['report_available', 'cancelled', 'rejected'];
  const current = items.filter((r) => !PAST.includes(r.status));
  const past = items.filter((r) => PAST.includes(r.status));
  const list = (title, rows) => h('section', { class: 'p-card p-mt-m', 'aria-label': title },
    h('h2', { class: 'p-h3' }, title, ` · ${rows.length}`),
    h('ul', { class: 'p-list p-mt-s' }, rows.map(registrationItem)));
  mount(app, h('div', { class: 'p-medium' },
    h('div', { class: 'p-row p-row--between' }, h('div', {}, pageHeading(t('list.title'), t('list.lead'))),
      h('a', { class: 'p-btn p-btn--dark', href: pageUrl('register') }, icon('plus'), t('orders.new'))),
    profile?.customerId ? h('p', { class: 'p-mt-s' }, t('dash.customerId'), ': ', h('strong', { class: 'p-ltr' }, profile.customerId)) : null,
    items.length
      ? [current.length ? list(t('orders.current'), current) : null, past.length ? list(t('orders.past'), past) : null]
      : h('section', { class: 'p-card p-mt-m', 'aria-label': t('list.title') },
          h('div', { class: 'p-empty' },
            h('div', { class: 'p-empty__icon' }, icon('clipboard')),
            h('h2', { class: 'p-h3' }, t('dash.emptyTitle')),
            h('p', { class: 'p-muted p-mt-s' }, t('dash.emptyBody'))))));
}
