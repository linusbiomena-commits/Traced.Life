import { api } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { alertBox, errorMessage, focusTitle, loading, pageHeading, setBusy } from '../core/ui.js';
import { branchName, KIT_SCANNER_LABELS, kitBadge, kitCodeFrom, ltr, when } from './kit-common.js';
import { sampleScanner } from './sample-common.js';

// Phase 9 Package 2B: partner staff confirm receipt of kits LinusBio MENA dispatched to THEIR branch
// (scan each kit, or tick several). A kit of another branch or partner is simply "not found";
// scanning a kit that was already received changes nothing.
// Milestone 4: a home self-collection kit returned at the branch (drop-off or courier delivery). Its sample is recorded as
// CUSTOMER-DECLARED (no staff collection, no staff identity check) and the kit is consumed.
function homeKitReturn() {
  const code = h('input', { class: 'p-input p-ltr', id: 'hk-return-code', autocomplete: 'off', dir: 'ltr' });
  const msg = h('div', { 'aria-live': 'polite' });
  const btn = h('button', { type: 'button', class: 'p-btn p-btn--dark' }, t('m4.hkReturn.receive'));
  btn.addEventListener('click', async () => {
    const c = kitCodeFrom(code.value);
    if (!c) return mount(msg, alertBox('error', t('kit.notALabel')));
    setBusy(btn, true);
    try {
      const res = await api('POST', '/staff/home-kits/return', { code: c });
      code.value = '';
      mount(msg, alertBox('success', t('m4.hkReturn.done', { order: res.orderId, kit: res.sample.kitId || '–' })));
    } catch (err) { mount(msg, alertBox('error', errorMessage(err))); }
    finally { setBusy(btn, false); }
  });
  return h('section', { class: 'p-card p-stack' }, h('h2', { class: 'p-h2' }, t('m4.hkReturn.title')), h('p', { class: 'p-muted p-small' }, t('m4.hkReturn.lead')),
    h('div', { class: 'p-field' }, h('label', { class: 'p-label', for: 'hk-return-code' }, t('staffkit.code')), code), h('div', { class: 'p-actions' }, btn), msg);
}

export default async function render({ app }) {
  const list = h('div', {}, loading());
  const note = h('div', { 'aria-live': 'polite' });
  const selected = new Set();
  const reportResult = (res) => mount(note, alertBox('success', t('kit.received', { n: res.changed, same: res.unchanged })));

  // A scanned kit is looked up first and shown with a confirmation step; nothing changes until staff confirm receipt.
  const found = h('div', { 'aria-live': 'polite' });
  const scanner = sampleScanner(async (code) => {
    mount(found, loading());
    try {
      let kit;
      try { ({ kit } = await api('POST', '/staff/kits/receipt-lookup', { code })); }
      catch (err) {
        if (err.status === 404) return mount(found, alertBox('error', t('kit.lookupNotFound')));
        throw err;
      }
      const facts = h('dl', { class: 'p-dl' }, h('dt', {}, t('kit.kitId')), h('dd', {}, ltr(kit.kitId)), h('dt', {}, t('admin.col.status')), h('dd', {}, kitBadge(kit.status)),
        h('dt', {}, t('admin.col.branch')), h('dd', {}, branchName(kit.branch)), h('dt', {}, t('kit.shipmentRef')), h('dd', {}, ltr(kit.shipmentRef)));
      if (kit.status !== 'dispatched') return mount(found, h('div', { class: 'p-card p-stack' }, alertBox('info', null, t('kit.lookupAlreadyReceived', { kit: kit.kitId })), facts));
      const confirm = h('button', { type: 'button', class: 'p-btn p-btn--dark' }, t('kit.confirmReceipt'));
      const cancel = h('button', { type: 'button', class: 'p-btn p-btn--ghost', onclick: () => mount(found, null) }, t('kit.cancelLookup'));
      confirm.addEventListener('click', async () => {
        setBusy(confirm, true);
        try {
          await api('POST', '/staff/kits/receive', { kitIds: [kit.id] });
          mount(found, alertBox('success', t('kit.receivedOne', { kit: kit.kitId })));
          await Promise.all([load(), loadSummary()]);
        } catch (err) { setBusy(confirm, false); mount(found, alertBox('error', errorMessage(err))); }
      });
      mount(found, h('div', { class: 'p-card p-stack' }, h('h3', { class: 'p-h3' }, t('kit.confirmTitle')), facts, h('div', { class: 'p-actions' }, confirm, cancel)));
    } catch (err) {
      mount(found, alertBox('error', errorMessage(err)));
    }
  }, kitCodeFrom, KIT_SCANNER_LABELS);

  const receiveBtn = h('button', { type: 'button', class: 'p-btn p-btn--dark' }, t('kit.receiveSelected'));
  receiveBtn.addEventListener('click', async () => {
    if (!selected.size) return mount(note, alertBox('error', t('kit.selectFirst')));
    setBusy(receiveBtn, true);
    try {
      reportResult(await api('POST', '/staff/kits/receive', { kitIds: [...selected] }));
      selected.clear();
      await Promise.all([load(), loadSummary()]);
    } catch (err) {
      mount(note, alertBox('error', errorMessage(err)));
    } finally {
      setBusy(receiveBtn, false);
    }
  });

  // D16: Partner inventory categories (unused kits vs. collected samples). Counts come from the database (/staff/kits/summary).
  const LEFT = (k) => k.status === 'consumed' && k.sampleStatus && !['collected', 'packaged', 'ready_for_dispatch'].includes(k.sampleStatus);
  const CATS = {
    incoming: (k) => k.status === 'dispatched', available: (k) => k.status === 'received', linked: (k) => k.status === 'assigned',
    collected: (k) => k.sampleStatus === 'collected', packaged: (k) => k.sampleStatus === 'packaged', awaitingPickup: (k) => k.sampleStatus === 'ready_for_dispatch',
    pickedUp: (k) => k.pickedUp, history: LEFT,
  };
  const summary = h('div', { class: 'p-stats', 'data-partner-inventory': '' });
  async function loadSummary() {
    try {
      const s = await api('GET', '/staff/kits/summary');
      mount(summary, Object.keys(CATS).map((c) => h('button', { type: 'button', class: 'p-stat', 'data-cat': c, onclick: () => { cat.value = c; load(); } },
        h('span', { class: 'p-stat__value' }, String(s[c] ?? 0)), h('span', { class: 'p-stat__label' }, t(`kit.cat.${c}`)))));
    } catch (err) { mount(summary, alertBox('error', errorMessage(err))); }
  }
  const cat = h('select', { class: 'p-input', id: 'kit-cat', 'aria-label': t('kit.category') }, h('option', { value: '' }, t('kit.cat.all')),
    Object.keys(CATS).map((c) => h('option', { value: c }, t(`kit.cat.${c}`))));
  cat.addEventListener('change', () => load());
  async function load() {
    try {
      const all = (await api('GET', '/staff/kits')).items;
      const items = cat.value ? all.filter(CATS[cat.value]) : all;
      if (!items.length) return mount(list, alertBox('info', null, t('kit.staffNone')));
      mount(list, h('div', { class: 'p-table-wrap' }, h('table', { class: 'p-table' },
        h('caption', { class: 'visually-hidden' }, t('kit.staffListTitle')),
        h('thead', {}, h('tr', {}, ['', t('kit.kitId'), t('admin.col.status'), t('kit.sampleStatus'), t('admin.col.branch'), t('kit.shipmentRef'), t('kit.dispatchedAt')].map((x) => h('th', { scope: 'col' }, x)))),
        h('tbody', {}, items.map((k) => {
          const box = k.status === 'dispatched' ? h('input', { type: 'checkbox', 'aria-label': k.kitId }) : null;
          box?.addEventListener('change', () => (box.checked ? selected.add(k.id) : selected.delete(k.id)));
          return h('tr', {}, h('td', {}, box), h('td', {}, ltr(`KIT ${k.kitId}`)), h('td', {}, kitBadge(k.status)), h('td', {}, k.sampleStatus ? t(`admin.sampleStatus.${k.sampleStatus}`) : '–'), h('td', {}, branchName(k.branch)), h('td', {}, ltr(k.shipmentRef)), h('td', {}, when(k.dispatchedAt)));
        })))));
    } catch (err) {
      mount(list, alertBox('error', errorMessage(err)));
    }
  }

  mount(app, h('div', { class: 'p-medium' },
    h('p', { class: 'p-badge p-badge--muted' }, t('staff.portal')),
    h('div', { class: 'p-mt-s' }, pageHeading(t('kit.staffTitle'), t('kit.staffLead'))),
    h('div', { class: 'p-stack' }, scanner.el, found, note, homeKitReturn(),
      h('section', { class: 'p-card p-stack' }, h('h2', { class: 'p-h2' }, t('kit.inventoryTitle')), summary),
      h('section', { class: 'p-card p-stack' }, h('h2', { class: 'p-h2' }, t('kit.staffListTitle')),
        h('div', { class: 'p-field' }, h('label', { class: 'p-label', for: 'kit-cat' }, t('kit.category')), cat), list, h('div', { class: 'p-actions' }, receiveBtn)))));
  focusTitle();
  await Promise.all([load(), loadSummary()]);
}
