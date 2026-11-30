import { api } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { alertBox, errorMessage, focusTitle, loading, pageHeading, setBusy } from '../core/ui.js';
import { branchName, KIT_SCANNER_LABELS, kitBadge, kitCodeFrom, ltr, when } from './kit-common.js';
import { sampleScanner } from './sample-common.js';

// Phase 9 Package 2B: partner staff confirm receipt of kits LinusBio MENA dispatched to THEIR branch
// (scan each kit, or tick several). A kit of another branch or partner is simply "not found";
// scanning a kit that was already received changes nothing.
export default async function render({ app }) {
  const list = h('div', {}, loading());
  const note = h('div', { 'aria-live': 'polite' });
  const selected = new Set();
  const reportResult = (res) => mount(note, alertBox('success', t('kit.received', { n: res.changed, same: res.unchanged })));

  const scanner = sampleScanner(async (code) => {
    try {
      reportResult(await api('POST', '/staff/kits/receive', { code }));
      await load();
    } catch (err) {
      mount(scanner.status, alertBox('error', errorMessage(err)));
    }
  }, kitCodeFrom, KIT_SCANNER_LABELS);

  const receiveBtn = h('button', { type: 'button', class: 'p-btn p-btn--dark' }, t('kit.receiveSelected'));
  receiveBtn.addEventListener('click', async () => {
    if (!selected.size) return mount(note, alertBox('error', t('kit.selectFirst')));
    setBusy(receiveBtn, true);
    try {
      reportResult(await api('POST', '/staff/kits/receive', { kitIds: [...selected] }));
      selected.clear();
      await load();
    } catch (err) {
      mount(note, alertBox('error', errorMessage(err)));
    } finally {
      setBusy(receiveBtn, false);
    }
  });

  async function load() {
    try {
      const { items } = await api('GET', '/staff/kits');
      if (!items.length) return mount(list, alertBox('info', null, t('kit.staffNone')));
      mount(list, h('div', { class: 'p-table-wrap' }, h('table', { class: 'p-table' },
        h('caption', { class: 'visually-hidden' }, t('kit.staffListTitle')),
        h('thead', {}, h('tr', {}, ['', t('kit.kitId'), t('admin.col.status'), t('admin.col.branch'), t('kit.shipmentRef'), t('kit.dispatchedAt')].map((x) => h('th', { scope: 'col' }, x)))),
        h('tbody', {}, items.map((k) => {
          const box = k.status === 'dispatched' ? h('input', { type: 'checkbox', 'aria-label': k.kitId }) : null;
          box?.addEventListener('change', () => (box.checked ? selected.add(k.id) : selected.delete(k.id)));
          return h('tr', {}, h('td', {}, box), h('td', {}, ltr(`KIT ${k.kitId}`)), h('td', {}, kitBadge(k.status)), h('td', {}, branchName(k.branch)), h('td', {}, ltr(k.shipmentRef)), h('td', {}, when(k.dispatchedAt)));
        })))));
    } catch (err) {
      mount(list, alertBox('error', errorMessage(err)));
    }
  }

  mount(app, h('div', { class: 'p-medium' },
    h('p', { class: 'p-badge p-badge--muted' }, t('staff.portal')),
    h('div', { class: 'p-mt-s' }, pageHeading(t('kit.staffTitle'), t('kit.staffLead'))),
    h('div', { class: 'p-stack' }, scanner.el, note,
      h('section', { class: 'p-card p-stack' }, h('h2', { class: 'p-h2' }, t('kit.staffListTitle')), list, h('div', { class: 'p-actions' }, receiveBtn)))));
  focusTitle();
  await load();
}
