import { api } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { lang, t } from '../core/i18n.js';
import { pageUrl } from '../core/paths.js';
import { alertBox, errorMessage, loading, setBusy } from '../core/ui.js';
import { adminPage, card, control, input, qs, select, table, textarea } from './admin-common.js';
import { branchName, kitBadge, ltr, when } from './kit-common.js';

const STATUSES = ['generated', 'allocated', 'dispatched', 'received', 'assigned', 'consumed', 'damaged', 'missing', 'revoked'];

// Phase 9 Package 2B: kit inventory for LinusBio MENA administrators (kit.manage). Every figure and row
// comes from the server; actions are confirmed by the server (status rules, branch authorisation).
export default async function render({ app }) {
  const params = new URLSearchParams(location.search);
  const stats = h('div', { class: 'p-grid p-grid--stats' }, loading());
  const sampleStats = h('div');
  const batches = h('div', {}, loading());
  const list = h('div', {}, loading());
  const note = h('div', { 'aria-live': 'polite' });
  const selected = new Set();
  let items = [];
  let page = 1;
  let branches = [];
  let orgs = [];
  const orgLabel = (code) => { const o = orgs.find((x) => x.code === code); return t('kit.orgAll', { org: o ? (lang === 'ar' ? o.nameAr : o.nameEn) : code }); };

  // ---- generation --------------------------------------------------------------------------
  const qty = input({ type: 'number', min: 1, max: 1000, value: '10', dir: 'ltr', inputmode: 'numeric' });
  const batchNote = input({ maxlength: 500 });
  const genBtn = h('button', { type: 'submit', class: 'p-btn p-btn--dark' }, t('kit.generate'));
  const genForm = h('form', { class: 'p-filter-grid', novalidate: true }, control(t('kit.quantity'), qty, t('kit.quantityHint')), control(t('kit.batchNote'), batchNote),
    h('div', { class: 'p-actions' }, genBtn));
  genForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    setBusy(genBtn, true);
    try {
      const res = await api('POST', '/admin/kits/batches', { quantity: Number(qty.value), ...(batchNote.value.trim() ? { note: batchNote.value.trim() } : {}) });
      mount(note, alertBox('success', t('kit.generated', { n: res.quantity, first: res.firstKitId, last: res.lastKitId }), null,
        h('a', { href: pageUrl('admin-kit-labels', { batchId: res.batchId }) }, t('kit.printBatch'))));
      batchNote.value = '';
      await Promise.all([loadStats(), loadBatches(), loadList()]);
    } catch (err) {
      mount(note, alertBox('error', errorMessage(err)));
    } finally {
      setBusy(genBtn, false);
    }
  });

  // ---- filters -----------------------------------------------------------------------------
  const fStatus = select([['', t('admin.filter.any')], ...STATUSES.map((s) => [s, t(`kit.status.${s}`)])], params.get('status') || '');
  const fQ = input({ dir: 'ltr', autocomplete: 'off', placeholder: 'TRC-SA-00001', value: params.get('q') || '' });
  const fBranch = select([['', t('admin.filter.any')]], '');
  const fFrom = input({ type: 'date' });
  const fTo = input({ type: 'date' });
  let fBatch = params.get('batchId') || '';
  const filters = h('form', { class: 'p-filter-grid', novalidate: true },
    control(t('kit.search'), fQ, t('kit.searchHint')), control(t('admin.col.status'), fStatus), control(t('admin.col.branch'), fBranch),
    control(t('kit.createdFrom'), fFrom), control(t('kit.createdTo'), fTo),
    h('div', { class: 'p-actions' }, h('button', { type: 'submit', class: 'p-btn p-btn--ghost' }, t('admin.filter.apply'))));
  filters.addEventListener('submit', (e) => { e.preventDefault(); page = 1; fBatch = ''; loadList(); });

  // ---- bulk actions on the selected kits ------------------------------------------------------
  const count = h('p', { class: 'p-small p-muted' });
  const drawCount = () => { count.textContent = t('kit.selected', { n: selected.size }); };
  const run = async (btn, path, body, okKey) => {
    if (!selected.size) return mount(note, alertBox('error', t('kit.selectFirst')));
    setBusy(btn, true);
    try {
      const res = await api('POST', path, { kitIds: [...selected], ...body });
      mount(note, alertBox('success', t(okKey, { n: res.changed ?? 0, same: res.unchanged ?? 0 })));
      selected.clear();
      await Promise.all([loadStats(), loadList()]);
    } catch (err) {
      const kits = err?.details?.kits?.map((k) => `${k.kitId} (${t(`kit.status.${k.status}`)})`).join(', ');
      mount(note, alertBox('error', errorMessage(err) + (kits ? ` ${kits}` : '')));
    } finally {
      setBusy(btn, false);
    }
  };
  // Migration 0038: Option A "Wareed – All Branches" (organisation pool, value "org:WAREED") or Option B one branch.
  const allocBranch = select([['', t('kit.chooseTarget')]], '');
  const allocBtn = h('button', { type: 'button', class: 'p-btn p-btn--dark' }, t('kit.allocate'));
  allocBtn.addEventListener('click', () => {
    const v = allocBranch.value;
    if (!v) return mount(note, alertBox('error', t('kit.chooseTarget')));
    return run(allocBtn, '/admin/kits/allocate', v.startsWith('org:') ? { organizationCode: v.slice(4) } : { branchId: v }, 'kit.done.allocated');
  });
  const shipRef = input({ dir: 'ltr', maxlength: 60, placeholder: 'SMSA 123456' });
  const shipNote = input({ maxlength: 500 });
  const shipDest = select([['', t('kit.destinationKeep')]], '');
  const dispatchBtn = h('button', { type: 'button', class: 'p-btn p-btn--dark' }, t('kit.dispatch'));
  dispatchBtn.addEventListener('click', () => run(dispatchBtn, '/admin/kits/dispatch', { ...(shipRef.value.trim() ? { shipmentRef: shipRef.value.trim() } : {}), ...(shipNote.value.trim() ? { note: shipNote.value.trim() } : {}), ...(shipDest.value.startsWith('org:') ? { organizationCode: shipDest.value.slice(4) } : shipDest.value ? { branchId: shipDest.value } : {}) }, 'kit.done.dispatched'));
  const moveTo = select([['', t('kit.chooseBranch')]], '');
  const moveReason = input({ maxlength: 500 });
  const moveBtn = h('button', { type: 'button', class: 'p-btn p-btn--dark' }, t('kit.transfer'));
  moveBtn.addEventListener('click', () => (moveTo.value ? run(moveBtn, '/admin/kits/transfer', { toBranchId: moveTo.value, reason: moveReason.value.trim() }, 'kit.done.transferred') : mount(note, alertBox('error', t('kit.chooseBranch')))));
  const markStatus = select(['damaged', 'missing', 'revoked'].map((s) => [s, t(`kit.status.${s}`)]), 'damaged');
  const markReason = textarea({ rows: 2, maxlength: 500 });
  const markBtn = h('button', { type: 'button', class: 'p-btn p-btn--ghost' }, t('kit.mark'));
  markBtn.addEventListener('click', () => run(markBtn, '/admin/kits/mark', { status: markStatus.value, reason: markReason.value.trim() }, 'kit.done.marked'));
  const unReason = input({ maxlength: 500 });
  const unBtn = h('button', { type: 'button', class: 'p-btn p-btn--ghost' }, t('kit.unallocate'));
  unBtn.addEventListener('click', () => run(unBtn, '/admin/kits/unallocate', { reason: unReason.value.trim() }, 'kit.done.unallocated'));
  const labelsBtn = h('button', { type: 'button', class: 'p-btn p-btn--ghost' }, t('kit.printSelected'));
  labelsBtn.addEventListener('click', () => (selected.size ? location.assign(pageUrl('admin-kit-labels', { ids: [...selected].join(',') })) : mount(note, alertBox('error', t('kit.selectFirst')))));
  const actions = card(t('kit.actionsTitle'), h('div', { class: 'p-stack' }, count,
    h('details', { class: 'p-details', open: true }, h('summary', {}, t('kit.allocateTitle')), h('div', { class: 'p-filter-grid' }, control(t('kit.allocateTarget'), allocBranch, t('kit.allocateHint')), h('div', { class: 'p-actions' }, allocBtn))),
    h('details', { class: 'p-details' }, h('summary', {}, t('kit.dispatchTitle')), h('div', { class: 'p-filter-grid' }, control(t('kit.destination'), shipDest, t('kit.destinationHint')), control(t('kit.shipmentRef'), shipRef, t('kit.shipmentHint')), control(t('kit.dispatchNote'), shipNote), h('div', { class: 'p-actions' }, dispatchBtn))),
    h('details', { class: 'p-details' }, h('summary', {}, t('kit.transferTitle')), h('p', { class: 'p-small p-muted' }, t('kit.transferLead')),
      h('div', { class: 'p-filter-grid' }, control(t('kit.transferTo'), moveTo), control(t('admin.col.reason'), moveReason, t('kit.reasonHint')), h('div', { class: 'p-actions' }, moveBtn))),
    h('details', { class: 'p-details' }, h('summary', {}, t('kit.markTitle')), h('div', { class: 'p-stack' }, control(t('kit.markAs'), markStatus), control(t('admin.col.reason'), markReason, t('kit.reasonHint')), h('div', { class: 'p-actions' }, markBtn))),
    h('details', { class: 'p-details' }, h('summary', {}, t('kit.unallocateTitle')), h('div', { class: 'p-filter-grid' }, control(t('admin.col.reason'), unReason), h('div', { class: 'p-actions' }, unBtn))),
    h('div', { class: 'p-actions' }, labelsBtn)));

  // ---- loaders -----------------------------------------------------------------------------
  async function loadStats() {
    try {
      const s = (await api('GET', '/admin/kits/stats')).stats;
      const tile = (n, label) => h('div', { class: 'p-card p-stat' }, h('p', { class: 'p-stat__value' }, String(n)), h('p', { class: 'p-muted p-small' }, label));
      mount(stats, [tile(s.total, t('kit.stat.total')), ...STATUSES.map((st) => tile(s.byStatus[st] ?? 0, t(`kit.status.${st}`)))]);
      mount(sampleStats, h('p', { class: 'p-small p-muted' }, t('kit.stat.samples', { collected: s.samples.collected, toLab: s.samples.dispatchedToLaboratory, atLab: s.samples.atLaboratory, done: s.samples.completed })));
    } catch (err) {
      mount(stats, alertBox('error', errorMessage(err)));
    }
  }
  async function loadBatches() {
    try {
      const { items: b } = await api('GET', '/admin/kits/batches');
      mount(batches, table([t('admin.col.time'), t('kit.range'), t('kit.quantity'), t('kit.batchNote'), t('kit.createdBy'), ''],
        b.map((x) => [when(x.createdAt), ltr(`${x.firstKitId} – ${x.lastKitId}`), String(x.quantity), x.note || '–', ltr(x.createdBy),
          h('span', {}, h('a', { href: pageUrl('admin-kit-labels', { batchId: x.id }) }, t('kit.printBatch')), ' · ',
            h('a', { href: `${pageUrl('admin-kits')}?batchId=${x.id}` }, t('kit.showBatch')))]), { caption: t('kit.batches') }));
    } catch (err) {
      mount(batches, alertBox('error', errorMessage(err)));
    }
  }
  async function loadList() {
    mount(list, loading());
    try {
      const res = await api('GET', `/admin/kits${qs({ q: fQ.value.trim(), status: fStatus.value, branchId: fBranch.value, createdFrom: fFrom.value, createdTo: fTo.value, batchId: fBatch, page })}`);
      items = res.items;
      drawCount();
      const allBox = h('input', { type: 'checkbox', 'aria-label': t('kit.selectAll') });
      allBox.addEventListener('change', () => { for (const k of items) (allBox.checked ? selected.add(k.id) : selected.delete(k.id)); loadListDraw(res); });
      const loadListDraw = (r) => {
        mount(list, h('div', { class: 'p-stack' },
          table([allBox, t('kit.kitId'), t('admin.col.status'), t('kit.partner'), t('admin.col.branch'), t('kit.created'), t('kit.labels')],
            r.items.map((k) => {
              const box = h('input', { type: 'checkbox', checked: selected.has(k.id) || undefined, 'aria-label': k.kitId });
              box.addEventListener('change', () => { box.checked ? selected.add(k.id) : selected.delete(k.id); drawCount(); });
              return [box, h('a', { href: pageUrl('admin-kit', { id: k.id }), class: 'p-ltr', dir: 'ltr' }, k.kitId), kitBadge(k.status), k.partner || '–', k.branch ? branchName(k.branch) : (k.partner && ['allocated', 'dispatched', 'received'].includes(k.status) ? orgLabel(k.partner) : '–'), when(k.createdAt), String(k.labelPrints)];
            }), { caption: t('kit.listTitle') }),
          h('div', { class: 'p-row p-row--between' }, h('p', { class: 'p-small p-muted' }, t('kit.page', { page: r.page, pages: Math.max(1, Math.ceil(r.total / r.pageSize)), total: r.total })),
            h('div', { class: 'p-actions' },
              r.page > 1 ? pager(t('kit.prev'), r.page - 1) : null,
              r.page * r.pageSize < r.total ? pager(t('kit.next'), r.page + 1) : null))));
        drawCount();
      };
      loadListDraw(res);
    } catch (err) {
      mount(list, alertBox('error', errorMessage(err)));
    }
  }
  const pager = (label, to) => {
    const b = h('button', { type: 'button', class: 'p-btn p-btn--ghost' }, label);
    b.addEventListener('click', () => { page = to; loadList(); });
    return b;
  };

  mount(app, adminPage(t('kit.title'), t('kit.lead'),
    h('div', { class: 'p-actions' }, h('a', { class: 'p-btn p-btn--ghost', href: pageUrl('admin-kit-scan') }, t('kit.scanLink'))),
    stats, sampleStats, note,
    card(t('kit.generateTitle'), h('p', { class: 'p-small p-muted' }, t('kit.generateLead')), genForm),
    card(t('kit.batches'), batches),
    h('div', { class: 'p-card' }, filters),
    actions,
    list));
  try {
    const res = await api('GET', '/admin/kits/branches');
    branches = res.items;
    orgs = res.organizations || [];
    const opts = branches.map((b) => [b.id, `${lang === 'ar' ? b.nameAr : b.nameEn} (${b.code})${b.cityEn ? ` · ${lang === 'ar' ? b.cityAr : b.cityEn}` : ''}`]);
    const opt = ([v, l]) => h('option', { value: v }, l);
    mount(allocBranch, [opt(['', t('kit.chooseTarget')]), ...orgs.map((o) => opt([`org:${o.code}`, orgLabel(o.code)])),
      h('optgroup', { label: t('kit.oneBranch') }, opts.map(opt))]);
    // Owner (8 Dec 2026): "Wareed – All Branches" first (like allocation), then the branch as allocated, then one branch.
    mount(shipDest, [...orgs.map((o) => opt([`org:${o.code}`, orgLabel(o.code)])), opt(['', t('kit.destinationKeep')]),
      h('optgroup', { label: t('kit.oneBranch') }, opts.map(opt))]);
    // Pre-selected: "Branch as allocated". It dispatches both kinds of kit correctly (organisation-pool kits stay with the
    // organisation, branch kits go to their branch); pre-selecting the organisation made Dispatch refuse branch-allocated
    // kits (KIT_ALLOCATED_TO_BRANCH) unless the admin changed it.
    shipDest.value = '';
    mount(moveTo, [['', t('kit.chooseBranch')], ...opts].map(opt));
    mount(fBranch, [['', t('admin.filter.any')], ...opts].map(opt));
  } catch { /* the allocation list stays empty; the server refuses unauthorised branches anyway */ }
  await Promise.all([loadStats(), loadBatches(), loadList()]);
}
