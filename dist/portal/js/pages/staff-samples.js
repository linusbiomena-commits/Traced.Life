import { api } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { formatAge, formatDateTime, t } from '../core/i18n.js';
import { alertBox, errorMessage, focusTitle, loading, pageHeading, setBusy } from '../core/ui.js';
import { genderLabel } from './staff-common.js';
import { branchShort, newKey, sampleBadge, sampleScanner, stepsList } from './sample-common.js';

// Branch custody for collection staff: scan the permanent kit label (or type the Kit ID), confirm the sample, then package,
// mark ready for dispatch and dispatch to LinusBio MENA Central Inventory (migration 0025). A scan never changes
// anything by itself. Patient information shown: age and gender only.
export default async function render({ app }) {
  const current = h('div');
  const list = h('div', {}, loading());
  let code = null; // the scanned code, in memory only, for the next confirmed action

  const scanner = sampleScanner(async (c) => {
    try {
      const { sample } = await api('POST', '/staff/samples/scan', { code: c });
      code = c;
      show(sample);
    } catch (err) {
      mount(scanner.status, alertBox('error', errorMessage(err)));
    }
  });

  function actionForm(sample, action) {
    const status = h('div', { 'aria-live': 'polite' });
    const confirm = h('input', { type: 'checkbox' });
    // Migration 0025: samples go to LinusBio MENA Central Inventory (never directly to a laboratory). Package condition is
    // required; domestic courier / tracking and notes are optional (hand delivery is possible). No courier integration.
    const toMena = action === 'dispatch_to_mena';
    const cond = toMena ? h('select', { class: 'p-input', required: true, 'aria-required': 'true' }, h('option', { value: '' }, t('mena.chooseCondition')),
      h('option', { value: 'intact' }, t('mena.condition.intact')), h('option', { value: 'damaged' }, t('mena.condition.damaged'))) : null;
    const courier = toMena ? h('input', { class: 'p-input', maxlength: 120, autocomplete: 'off' }) : null;
    const tracking = toMena ? h('input', { class: 'p-input p-ltr', maxlength: 120, autocomplete: 'off' }) : null;
    const notes = toMena ? h('input', { class: 'p-input', maxlength: 1000, autocomplete: 'off' }) : null;
    const submit = h('button', { type: 'submit', class: 'p-btn p-btn--dark' }, t(`sample.action.${action}`));
    const form = h('form', { novalidate: true, class: 'p-stack p-details' },
      h('h3', { class: 'p-h3' }, t(`sample.action.${action}`)),
      toMena ? h('p', { class: 'p-small' }, t('mena.destination'), ' ', h('strong', {}, t('mena.centralInventory'))) : null,
      toMena ? h('div', { class: 'p-filter-grid' },
        h('div', { class: 'p-field' }, h('label', { class: 'p-label' }, t('mena.packageCondition'), cond)),
        h('div', { class: 'p-field' }, h('label', { class: 'p-label' }, t('mena.domesticCourier'), courier)),
        h('div', { class: 'p-field' }, h('label', { class: 'p-label' }, t('mena.domesticTracking'), tracking)),
        h('div', { class: 'p-field' }, h('label', { class: 'p-label' }, t('mena.notes'), notes))) : null,
      h('label', { class: 'p-check' }, confirm, h('span', {}, t('sample.confirmLabel', { id: sample.kitId || '–' }))),
      h('p', { class: 'p-small p-muted' }, t('sample.packagingNote')),
      status, h('div', { class: 'p-actions' }, submit));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      mount(status);
      if (!confirm.checked) return mount(status, alertBox('error', t('sample.confirmRequired')));
      if (cond && !cond.value) return mount(status, alertBox('error', t('error.CONDITION_REQUIRED')));
      setBusy(submit, true);
      try {
        const res = await api('POST', '/staff/samples/action', {
          code, action, expectedStatus: sample.status, idempotencyKey: newKey(),
          ...(toMena ? { condition: cond.value, ...(courier.value.trim() ? { courier: courier.value.trim() } : {}), ...(tracking.value.trim() ? { shipmentTrackingNumber: tracking.value.trim() } : {}), ...(notes.value.trim() ? { remarks: notes.value.trim() } : {}) } : {}),
        });
        show(res.sample, t('sample.done', { status: t(`admin.sampleStatus.${res.status}`) }));
        loadList();
      } catch (err) {
        setBusy(submit, false);
        mount(status, alertBox('error', errorMessage(err)));
      }
    });
    return form;
  }

  function show(sample, message) {
    mount(current, h('section', { class: 'p-card p-stack', 'aria-labelledby': 'sample-title' },
      message ? alertBox('success', message) : null,
      h('div', { class: 'p-row p-row--between' }, h('h2', { class: 'p-h2 p-ltr', id: 'sample-title', dir: 'ltr' }, sample.kitId || '–'), sampleBadge(sample.status)),
      h('dl', { class: 'p-dl p-dl--strong' },
        h('dt', {}, t('m4.kitId')), h('dd', { class: 'p-ltr', dir: 'ltr' }, sample.kitId || '–'),
        h('dt', {}, t('staff.trackingId')), h('dd', { class: 'p-ltr', dir: 'ltr' }, sample.trackingId),
        h('dt', {}, t('staff.age')), h('dd', {}, formatAge(sample.patientAge)),
        h('dt', {}, t('staff.gender')), h('dd', {}, genderLabel(sample.patientGender)),
        h('dt', {}, t('staff.sampleType')), h('dd', {}, t('staff.sampleHair')),
        h('dt', {}, t('staff.branch')), h('dd', {}, branchShort(sample.branch)),
        h('dt', {}, t('staff.collectedAt')), h('dd', {}, formatDateTime(sample.collectedAt)),
        sample.dispatch ? [h('dt', {}, t(sample.dispatch.to === 'mena' ? 'mena.dispatchedToMena' : 'sample.courier')), h('dd', {}, [sample.dispatch.courier, sample.dispatch.shipmentTrackingNumber].filter(Boolean).join(' · ') || formatDateTime(sample.dispatch.at))] : null),
      sample.allowedActions.length ? sample.allowedActions.map((a) => actionForm(sample, a)) : alertBox('info', null, t('sample.noBranchAction')),
      h('details', { class: 'p-details' }, h('summary', {}, t('sample.history')), stepsList(sample.steps))));
    current.querySelector('h2')?.focus?.();
  }

  async function loadList() {
    try {
      const { items } = await api('GET', '/staff/samples');
      mount(list, items.length
        ? h('ul', { class: 'p-list' }, items.map((s) => h('li', { class: 'p-item' },
          h('div', {}, h('p', { class: 'p-item__title p-ltr', dir: 'ltr' }, s.kitId || '–'),
            h('p', { class: 'p-item__meta' }, h('span', { class: 'p-ltr', dir: 'ltr' }, s.trackingId), h('span', {}, branchShort(s.branch)), h('span', {}, formatDateTime(s.statusChangedAt)))),
          sampleBadge(s.status),
          s.kitId ? h('div', { class: 'p-item__actions p-row' },
            h('button', { type: 'button', class: 'p-linkbtn', onclick: () => { scanner.prefill(s.kitId); scanner.submit(); } }, t('sample.open'))) : null)))
        : h('p', { class: 'p-muted' }, t('sample.noneWaiting')));
    } catch (err) {
      mount(list, alertBox('error', errorMessage(err)));
    }
  }

  mount(app, h('div', { class: 'p-medium' },
    h('p', { class: 'p-badge p-badge--muted' }, t('staff.portal')),
    h('div', { class: 'p-mt-s' }, pageHeading(t('sample.staffTitle'), t('sample.staffLead'))),
    h('div', { class: 'p-stack' }, scanner.el, current,
      h('section', { class: 'p-card', 'aria-labelledby': 'waiting-title' }, h('h2', { class: 'p-h2', id: 'waiting-title' }, t('sample.waiting')), h('div', { class: 'p-mt-m' }, list)))));
  focusTitle();
  await loadList();
}
