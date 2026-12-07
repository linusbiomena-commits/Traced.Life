import { api } from '../core/api.js';
import { can } from '../core/app.js';
import { h, mount } from '../core/dom.js';
import { formatDateTime, lang, t } from '../core/i18n.js';
import { pageUrl } from '../core/paths.js';
import { alertBox, errorMessage, focusTitle, loading, setBusy } from '../core/ui.js';
import { adminPage } from './admin-common.js';
import { KIT_SCANNER_LABELS, kitCodeFrom, ltr } from './kit-common.js';
import { newKey, sampleBadge, sampleScanner } from './sample-common.js';

// Owner decision D16 (6 Dec 2026): LinusBio MENA Partner Pickups. The queue of kits Partner Staff marked "Ready for MENA
// pickup" (database data, logistics only), and the physical pickup: choose the partner (7 Dec 2026: one entry per partner,
// e.g. Wareed; kits from all of its branches are listed and accepted, each recorded against its own branch), scan each Kit QR
// (camera, USB scanner or typed Kit ID), review the list, record the package condition, then "Confirm pickup from Partner".
// Every kit is verified by the server and recorded on its own; refused scans are listed with the reason and never picked up.
const CONDS = ['intact', 'damaged'];

export default async function render({ app, session }) {
  const mayPickup = can(session, 'mena.pickup');
  let partners = [];
  const statusSel = h('select', { class: 'p-input', id: 'pickup-status' }, ['ready', 'picked_up', 'received'].map((s) => h('option', { value: s }, t(`pickup.view.${s}`))));
  // Audit WF-15: honour ?status= in the address (links from dashboards and bookmarks).
  { const st = new URLSearchParams(location.search).get('status'); if (['ready', 'picked_up', 'received'].includes(st)) statusSel.value = st; }
  const partnerSel = h('select', { class: 'p-input', id: 'pickup-partner' });
  const kitQ = h('input', { class: 'p-input p-ltr', id: 'pickup-q', dir: 'ltr', maxlength: 40, autocomplete: 'off', placeholder: 'TRC-SA-00000' });
  const queue = h('div', {}, loading());
  const partnerLabel = (p) => `${p.code}${p.name ? ` · ${p.name}` : ''}`;

  /** One entry per partner with the number of kits waiting across all of its branches. */
  async function loadPartners(preferred) {
    const branches = (await api('GET', '/admin/mena/pickups/branches')).items;
    const byCode = new Map();
    for (const b of branches) {
      if (!b.partner) continue;
      const p = byCode.get(b.partner.code) || { ...b.partner, waiting: 0, branchIds: [] };
      p.waiting += b.waiting; p.branchIds.push(b.id);
      byCode.set(b.partner.code, p);
    }
    partners = [...byCode.values()];
    const keep = preferred ?? partnerSel.value ?? '';
    // With a single partner it is chosen straight away (nothing else to pick).
    const chosen = partners.some((p) => p.code === keep) ? keep : partners.length === 1 ? partners[0].code : '';
    mount(partnerSel, h('option', { value: '' }, t('pickup.choosePartner')),
      partners.map((p) => h('option', { value: p.code, selected: p.code === chosen || undefined }, `${partnerLabel(p)} — ${t('pickup.waitingN', { n: p.waiting })}`)));
    partnerSel.value = chosen;
  }

  async function loadQueue() {
    mount(queue, loading());
    const qs = new URLSearchParams({ status: statusSel.value });
    if (partnerSel.value) qs.set('partner', partnerSel.value);
    if (kitQ.value.trim()) qs.set('q', kitQ.value.trim());
    try {
      const { items } = await api('GET', `/admin/mena/pickups?${qs}`);
      if (!items.length) return mount(queue, alertBox('info', null, t('pickup.empty')));
      const picked = statusSel.value !== 'ready';
      mount(queue, h('p', { class: 'p-small p-muted', 'data-count': String(items.length) }, t('pickup.count', { n: items.length })),
        h('div', { class: 'p-table-wrap' }, h('table', { class: 'p-table', 'data-pickup-queue': '' },
          h('thead', {}, h('tr', {}, [t('kit.partner'), t('admin.col.branch'), t('kit.kitId'), t('admin.col.status'), t('pickup.readyAt'), t('mena.packageCondition'), t('mena.notes'),
            ...(picked ? [t('pickup.pickedUpAt'), t('pickup.partnerAck')] : [])].map((x) => h('th', { scope: 'col' }, x)))),
          h('tbody', {}, items.map((x) => h('tr', {},
            h('td', {}, x.partner?.code || '–'), h('td', {}, `${lang === 'ar' ? x.branch.nameAr : x.branch.nameEn} (${x.branch.code})`), h('td', {}, ltr(x.kitId)), h('td', {}, sampleBadge(x.status)),
            h('td', {}, x.readyAt ? formatDateTime(x.readyAt) : '–'), h('td', {}, x.packageCondition ? t(`mena.condition.${x.packageCondition}`) : '–'), h('td', {}, x.notes || '–'),
            ...(picked ? [h('td', {}, x.pickup ? `${formatDateTime(x.pickup.at)}${x.pickup.by ? ` · ${x.pickup.by}` : ''}` : '–'),
              h('td', {}, x.pickup?.partnerAcknowledgedAt ? formatDateTime(x.pickup.partnerAcknowledgedAt) : t('pickup.ackPending'))] : [])))))));
    } catch (err) { mount(queue, alertBox('error', errorMessage(err))); }
  }

  // ---- Physical pickup at the branch (mena.pickup only; the server checks again) -----------------------------
  const scanned = []; // { code, kitId, readyAt, packageCondition, condSel, notes, include }
  const listEl = h('div');
  const refusedEl = h('ul', { class: 'p-list', 'data-refused': '' });
  const pickupMsg = h('div', { 'aria-live': 'polite' });
  const confirmBtn = h('button', { type: 'button', class: 'p-btn p-btn--dark', 'data-confirm-pickup': '' }, t('pickup.confirm'));

  const refuse = (label, problem) => refusedEl.prepend(h('li', { class: 'p-item' }, h('div', {}, h('p', { class: 'p-item__title p-ltr', dir: 'ltr' }, label), h('p', { class: 'p-item__meta' }, t(`pickup.problem.${problem}`)))));
  function renderList() {
    if (!scanned.length) return mount(listEl, h('p', { class: 'p-muted p-small' }, t('pickup.noneScanned')));
    mount(listEl, h('div', { class: 'p-table-wrap' }, h('table', { class: 'p-table', 'data-scanned': '' },
      h('caption', { class: 'visually-hidden' }, t('pickup.scannedTitle')),
      h('thead', {}, h('tr', {}, [t('pickup.include'), t('kit.kitId'), t('pickup.readyAt'), t('pickup.readyCondition'), t('pickup.conditionNow'), t('mena.discrepancies'), ''].map((x) => h('th', { scope: 'col' }, x)))),
      h('tbody', {}, scanned.map((s, i) => h('tr', {}, h('td', {}, s.include), h('td', {}, ltr(s.kitId)), h('td', {}, s.readyAt ? formatDateTime(s.readyAt) : '–'),
        h('td', {}, s.packageCondition ? t(`mena.condition.${s.packageCondition}`) : '–'), h('td', {}, s.condSel), h('td', {}, s.notes),
        h('td', {}, h('button', { type: 'button', class: 'p-linkbtn', onclick: () => { scanned.splice(i, 1); renderList(); } }, t('pickup.remove')))))))));
  }

  const scanner = sampleScanner(async (code) => {
    mount(scanner.status);
    if (!partnerSel.value) return mount(scanner.status, alertBox('error', t('pickup.choosePartnerFirst')));
    try {
      const res = await api('POST', '/admin/mena/pickups/check', { partner: partnerSel.value, code });
      if (res.kitId && scanned.some((s) => s.kitId === res.kitId)) return mount(scanner.status, alertBox('warning', t('pickup.alreadyInList', { kit: res.kitId })));
      if (!res.eligible) { refuse(res.kitId || t('pickup.unknownKit'), res.problem); return mount(scanner.status, alertBox('error', t(`pickup.problem.${res.problem}`))); }
      const condSel = h('select', { class: 'p-input', 'aria-label': `${t('pickup.conditionNow')} ${res.kitId}` }, h('option', { value: '' }, t('mena.chooseCondition')), CONDS.map((c) => h('option', { value: c }, t(`mena.condition.${c}`))));
      const notes = h('input', { class: 'p-input', maxlength: 1000, autocomplete: 'off', 'aria-label': `${t('mena.discrepancies')} ${res.kitId}` });
      const include = h('input', { type: 'checkbox', checked: true, 'aria-label': `${t('pickup.include')} ${res.kitId}` });
      scanned.push({ code, kitId: res.kitId, readyAt: res.readyAt, packageCondition: res.packageCondition, condSel, notes, include, key: newKey() });
      renderList();
      mount(scanner.status, alertBox('success', t('pickup.added', { kit: res.kitId })));
    } catch (err) { mount(scanner.status, alertBox('error', errorMessage(err))); }
  }, kitCodeFrom, { ...KIT_SCANNER_LABELS, scanTitle: 'pickup.scanTitle', scanLead: 'pickup.scanLead', continuous: true });

  confirmBtn.addEventListener('click', async () => {
    mount(pickupMsg);
    const chosen = scanned.filter((s) => s.include.checked);
    if (!partnerSel.value) return mount(pickupMsg, alertBox('error', t('pickup.choosePartnerFirst')));
    if (!chosen.length) return mount(pickupMsg, alertBox('error', t('pickup.selectFirst')));
    if (chosen.some((s) => !s.condSel.value)) return mount(pickupMsg, alertBox('error', t('error.CONDITION_REQUIRED')));
    const p = partners.find((x) => x.code === partnerSel.value);
    if (!window.confirm(t('pickup.confirmQuestion', { n: chosen.length, branch: p ? partnerLabel(p) : '' }))) return;
    setBusy(confirmBtn, true);
    try {
      const res = await api('POST', '/admin/mena/pickups/confirm', { partner: partnerSel.value, items: chosen.map((s) => ({ code: s.code, idempotencyKey: s.key, condition: s.condSel.value, ...(s.notes.value.trim() ? { remarks: s.notes.value.trim() } : {}) })) });
      for (const r of res.results.filter((x) => !x.ok)) refuse(r.kitId || t('pickup.unknownKit'), r.error);
      // Every submitted kit has its own result (confirmed or refused); kits left unticked stay in the list.
      const attempted = new Set(chosen.map((s) => s.key));
      for (let i = scanned.length - 1; i >= 0; i--) if (attempted.has(scanned[i].key)) scanned.splice(i, 1);
      renderList();
      mount(pickupMsg, alertBox(res.refused ? 'warning' : 'success', t('pickup.done', { ok: res.confirmed, refused: res.refused }), [res.results.filter((r) => r.ok).map((r) => r.kitId).join(', '), t('pickup.ackHint')].filter(Boolean).join(' — ')));
      await Promise.all([loadPartners(), loadQueue()]);
    } catch (err) { mount(pickupMsg, alertBox('error', errorMessage(err))); }
    finally { setBusy(confirmBtn, false); }
  });

  for (const el of [statusSel, partnerSel]) el.addEventListener('change', () => loadQueue());
  kitQ.addEventListener('change', () => loadQueue());
  partnerSel.addEventListener('change', () => { if (scanned.length) { scanned.length = 0; renderList(); mount(pickupMsg, alertBox('info', null, t('pickup.listCleared'))); } });

  const field = (id, label, el) => h('div', { class: 'p-field' }, h('label', { class: 'p-label', for: id }, label), el);
  mount(app, adminPage(t('pickup.title'), t('pickup.lead'),
    h('p', {}, h('a', { href: pageUrl('admin-mena') }, t('mena.back'))),
    h('section', { class: 'p-card p-stack', 'aria-labelledby': 'pickup-queue-title' },
      h('h2', { class: 'p-h2', id: 'pickup-queue-title' }, t('pickup.queueTitle')),
      h('div', { class: 'p-filter-grid' }, field('pickup-partner', t('kit.partner'), partnerSel),
        field('pickup-status', t('mena.viewLabel'), statusSel), field('pickup-q', t('kit.kitId'), kitQ)),
      queue),
    mayPickup ? h('section', { class: 'p-card p-stack', 'aria-labelledby': 'pickup-do-title', 'data-physical-pickup': '' },
      h('h2', { class: 'p-h2', id: 'pickup-do-title' }, t('pickup.doTitle')),
      h('p', { class: 'p-small' }, t('pickup.doLead')),
      scanner.el,
      h('h3', { class: 'p-h3' }, t('pickup.scannedTitle')), listEl,
      pickupMsg, h('div', { class: 'p-actions' }, confirmBtn),
      h('details', { class: 'p-details' }, h('summary', {}, t('pickup.refusedTitle')), refusedEl))
      : alertBox('info', null, t('pickup.viewOnly'))));
  renderList();
  focusTitle();
  // ?partner=CODE (or an older ?branch=<id> link: its partner) preselects the partner.
  const params = new URLSearchParams(location.search);
  try {
    await loadPartners(params.get('partner') || undefined);
    const preset = params.get('branch');
    const viaBranch = preset ? partners.find((p) => p.branchIds.includes(preset)) : null;
    if (viaBranch) partnerSel.value = viaBranch.code;
  } catch (err) { mount(queue, alertBox('error', errorMessage(err))); return; }
  await loadQueue();
}
