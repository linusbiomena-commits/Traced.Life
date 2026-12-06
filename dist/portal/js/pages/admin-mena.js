import { api } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { formatDateTime, lang, t } from '../core/i18n.js';
import { pageUrl } from '../core/paths.js';
import { alertBox, errorMessage, focusTitle, loading } from '../core/ui.js';
import { adminPage } from './admin-common.js';
import { kitBadge, ltr } from './kit-common.js';
import { sampleBadge } from './sample-common.js';

// Migration 0025: LinusBio MENA Central Inventory. Database-derived counts per stage; unused kits and collected
// biological samples are kept apart. Logistics data only (identifiers, origin, custody status, transport references).
const SAMPLE_VIEWS = ['awaiting_pickup', 'awaiting_receipt', 'received', 'on_hold', 'ready_for_shipment', 'dispatched', 'in_transit', 'at_laboratory', 'rejected'];
const KIT_VIEWS = ['unused', 'allocated', 'partner_received', 'linked', 'damaged'];

export default async function render({ app }) {
  const summary = h('div', {}, loading());
  const list = h('div');
  const initial = new URLSearchParams(location.search).get('view') || 'awaiting_pickup';
  const viewSel = h('select', { class: 'p-input', id: 'mena-view' },
    h('optgroup', { label: t('mena.samplesGroup') }, SAMPLE_VIEWS.map((v) => h('option', { value: `s:${v}`, selected: v === initial || undefined }, t(`mena.view.${v}`)))),
    h('optgroup', { label: t('mena.kitsGroup') }, KIT_VIEWS.map((v) => h('option', { value: `k:${v}`, selected: v === initial || undefined }, t(`mena.kitView.${v}`)))));
  viewSel.addEventListener('change', () => loadList());

  const tile = (label, n, value) => h('button', { type: 'button', class: 'p-stat', onclick: () => { viewSel.value = value; loadList(); } },
    h('span', { class: 'p-stat__value' }, String(n)), h('span', { class: 'p-stat__label' }, label));

  async function loadSummary() {
    try {
      const s = await api('GET', '/admin/mena/summary');
      mount(summary,
        h('h2', { class: 'p-h3' }, t('mena.samplesGroup')),
        h('div', { class: 'p-stats' }, SAMPLE_VIEWS.map((v) => tile(t(`mena.view.${v}`), s.samples[v], `s:${v}`))),
        h('h2', { class: 'p-h3 p-mt-m' }, t('mena.kitsGroup')),
        h('div', { class: 'p-stats' }, KIT_VIEWS.map((v) => tile(t(`mena.kitView.${v}`), s.kits[v], `k:${v}`))));
    } catch (err) { mount(summary, alertBox('error', errorMessage(err))); }
  }

  const branch = (b) => (b ? `${lang === 'ar' ? b.nameAr : b.nameEn} (${b.code})` : '–');
  async function loadList() {
    mount(list, loading());
    const [kind, view] = viewSel.value.split(':');
    try {
      if (kind === 'k') {
        const { items } = await api('GET', `/admin/mena/kits?view=${view}`);
        return mount(list, items.length ? h('div', { class: 'p-table-wrap' }, h('table', { class: 'p-table' },
          h('thead', {}, h('tr', {}, [t('kit.kitId'), t('admin.col.status'), t('kit.partner'), t('admin.col.branch'), t('kit.updated')].map((x) => h('th', { scope: 'col' }, x)))),
          h('tbody', {}, items.map((k) => h('tr', {}, h('td', {}, ltr(k.kitId)), h('td', {}, kitBadge(k.status)), h('td', {}, k.partner?.code || k.partner || '–'),
            h('td', {}, k.branch ? branch(k.branch) : '–'), h('td', {}, formatDateTime(k.statusChangedAt || k.updatedAt))))))) : alertBox('info', null, t('mena.empty')));
      }
      const { items } = await api('GET', `/admin/mena/samples?view=${view}`);
      mount(list, items.length ? h('div', { class: 'p-table-wrap' }, h('table', { class: 'p-table' },
        h('thead', {}, h('tr', {}, [t('kit.kitId'), t('dash.customerId'), t('orders.orderId'), t('staffkit.partnerRef'), t('mena.origin'), t('admin.col.status'),
          t('pickup.pickedUpAt'), t('mena.transport'), ''].map((x) => h('th', { scope: 'col' }, x)))),
        h('tbody', {}, items.map((x) => h('tr', {},
          h('td', {}, ltr(x.kitId)), h('td', {}, ltr(x.customerId)), h('td', {}, ltr(x.orderId)), h('td', {}, ltr(x.partnerId)),
          h('td', {}, `${x.originPartner || '–'} · ${branch(x.originBranch)}`), h('td', {}, sampleBadge(x.status)),
          // D16: MENA pickup time; a historical partner dispatch shows its own time (marked as such by the status).
          h('td', {}, x.menaPickup?.at ? formatDateTime(x.menaPickup.at) : x.dispatchToMena?.at ? formatDateTime(x.dispatchToMena.at) : '–'),
          h('td', {}, [x.dispatchToMena?.courier, x.dispatchToMena?.trackingNumber, x.internationalDispatch?.courier, x.internationalDispatch?.trackingNumber].filter(Boolean).join(' · ') || '–'),
          h('td', {}, x.kitId ? h('a', { href: x.status === 'ready_for_dispatch' ? pageUrl('admin-mena-pickups') : `${pageUrl('admin-mena-receive')}#${encodeURIComponent(x.kitId)}` }, t('mena.open')) : null)))))) : alertBox('info', null, t('mena.empty')));
    } catch (err) { mount(list, alertBox('error', errorMessage(err))); }
  }

  mount(app, adminPage(t('mena.title'), t('mena.lead'),
    h('div', { class: 'p-actions' },
      h('a', { class: 'p-btn p-btn--dark', href: pageUrl('admin-mena-pickups') }, t('pickup.title')),
      h('a', { class: 'p-btn p-btn--dark', href: pageUrl('admin-mena-receive') }, t('mena.receiveTitle')),
      h('a', { class: 'p-btn p-btn--ghost', href: pageUrl('admin-shipments') }, t('mena.shipmentsTitle'))),
    h('section', { class: 'p-card' }, summary),
    h('section', { class: 'p-card p-stack' }, h('div', { class: 'p-field' }, h('label', { class: 'p-label', for: 'mena-view' }, t('mena.viewLabel')), viewSel), list)));
  focusTitle();
  await Promise.all([loadSummary(), loadList()]);
}
