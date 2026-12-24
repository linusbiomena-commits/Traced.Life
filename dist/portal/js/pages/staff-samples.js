import { api } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { formatAge, formatDate, formatDateTime, t } from '../core/i18n.js';
import { alertBox, errorMessage, focusTitle, loading, pageHeading, setBusy } from '../core/ui.js';
import { genderLabel } from './staff-common.js';
import { branchShort, newKey, sampleBadge, sampleScanner, stepsList } from './sample-common.js';

// Partner Portal (D16, 6 Dec 2026): Partner Staff scan the permanent kit label (or type the Kit ID), confirm the sample,
// package it and mark it "Ready for MENA pickup" (package condition required). Partners never arrange couriers or dispatch:
// LinusBio MENA collects the sample at the branch. After that pickup, the partner employee may acknowledge the physical
// handover with their own account. A scan never changes anything by itself. Patient information shown: age, date of birth and gender only.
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
    // "Ready for MENA pickup": package condition (required) and notes. No courier, tracking or airway bill fields.
    const ready = action === 'ready_for_dispatch';
    const cond = ready ? h('select', { class: 'p-input', required: true, 'aria-required': 'true' }, h('option', { value: '' }, t('mena.chooseCondition')),
      h('option', { value: 'intact' }, t('mena.condition.intact')), h('option', { value: 'damaged' }, t('mena.condition.damaged'))) : null;
    const notes = ready ? h('input', { class: 'p-input', maxlength: 1000, autocomplete: 'off' }) : null;
    const submit = h('button', { type: 'submit', class: 'p-btn p-btn--dark' }, t(`sample.action.${action}`));
    const form = h('form', { novalidate: true, class: 'p-stack p-details', 'data-action': action },
      h('h3', { class: 'p-h3' }, t(`sample.action.${action}`)),
      ready ? h('p', { class: 'p-small' }, t('partner.readyExplain')) : null,
      ready ? h('div', { class: 'p-filter-grid' },
        h('div', { class: 'p-field' }, h('label', { class: 'p-label' }, t('mena.packageCondition'), cond)),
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
          ...(ready ? { condition: cond.value, ...(notes.value.trim() ? { remarks: notes.value.trim() } : {}) } : {}),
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

  /** Handover acknowledgement: only after LinusBio MENA confirmed the pickup (the server checks), with the signed-in account. */
  function ackForm(sample) {
    const status = h('div', { 'aria-live': 'polite' });
    const confirm = h('input', { type: 'checkbox' });
    const note = h('input', { class: 'p-input', maxlength: 1000, autocomplete: 'off' });
    const submit = h('button', { type: 'submit', class: 'p-btn p-btn--dark' }, t('partner.ack.button'));
    const form = h('form', { novalidate: true, class: 'p-stack p-details', 'data-ack': '' },
      h('h3', { class: 'p-h3' }, t('partner.ack.title')),
      h('p', { class: 'p-small' }, t('partner.ack.lead', { at: formatDateTime(sample.pickup.at) })),
      h('div', { class: 'p-field' }, h('label', { class: 'p-label' }, t('mena.notes'), note)),
      h('label', { class: 'p-check' }, confirm, h('span', {}, t('partner.ack.confirm', { id: sample.kitId || '–' }))),
      status, h('div', { class: 'p-actions' }, submit));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      mount(status);
      if (!confirm.checked) return mount(status, alertBox('error', t('sample.confirmRequired')));
      setBusy(submit, true);
      try {
        const res = await api('POST', '/staff/samples/acknowledge-handover', { code, ...(note.value.trim() ? { note: note.value.trim() } : {}) });
        show(res.sample, t('partner.ack.done'));
        loadList();
      } catch (err) {
        setBusy(submit, false);
        mount(status, alertBox('error', errorMessage(err)));
      }
    });
    return form;
  }

  function nextStep(sample) {
    if (sample.allowedActions.length) return sample.allowedActions.map((a) => actionForm(sample, a));
    if (sample.status === 'ready_for_dispatch') return alertBox('info', null, t('partner.awaitingPickup'));
    if (sample.pickup && !sample.pickup.partnerAcknowledgedAt) return ackForm(sample);
    return alertBox('info', null, t('sample.noBranchAction'));
  }

  function show(sample, message) {
    const ready = sample.readyForPickup;
    const pickup = sample.pickup;
    mount(current, h('section', { class: 'p-card p-stack', 'aria-labelledby': 'sample-title' },
      message ? alertBox('success', message) : null,
      h('div', { class: 'p-row p-row--between' }, h('h2', { class: 'p-h2 p-ltr', id: 'sample-title', dir: 'ltr' }, sample.kitId || '–'), sampleBadge(sample.status)),
      h('dl', { class: 'p-dl p-dl--strong' },
        h('dt', {}, t('m4.kitId')), h('dd', { class: 'p-ltr', dir: 'ltr' }, sample.kitId || '–'),
        h('dt', {}, t('staff.trackingId')), h('dd', { class: 'p-ltr', dir: 'ltr' }, sample.trackingId),
        h('dt', {}, t('staff.age')), h('dd', {}, formatAge(sample.patientAge)),
        h('dt', {}, t('field.dateOfBirth')), h('dd', {}, formatDate(sample.patientDateOfBirth)),
        h('dt', {}, t('staff.gender')), h('dd', {}, genderLabel(sample.patientGender)),
        h('dt', {}, t('staff.sampleType')), h('dd', {}, t('staff.sampleHair')),
        h('dt', {}, t('staff.branch')), h('dd', {}, branchShort(sample.branch)),
        h('dt', {}, t('staff.collectedAt')), h('dd', {}, formatDateTime(sample.collectedAt)),
        ready ? [h('dt', {}, t('partner.readyAt')), h('dd', {}, [formatDateTime(ready.at), ready.packageCondition ? t(`mena.condition.${ready.packageCondition}`) : null, ready.notes].filter(Boolean).join(' · '))] : null,
        pickup ? [h('dt', {}, t('partner.pickedUpAt')), h('dd', {}, [formatDateTime(pickup.at), pickup.partnerAcknowledgedAt ? t('partner.ack.doneAt', { at: formatDateTime(pickup.partnerAcknowledgedAt) }) : t('pickup.ackPending')].join(' · '))] : null,
        // Historical partner dispatches (before D16) keep their courier details, read-only.
        sample.dispatch ? [h('dt', {}, t(sample.dispatch.to === 'mena' ? 'partner.historicalDispatch' : 'sample.courier')), h('dd', {}, [sample.dispatch.courier, sample.dispatch.shipmentTrackingNumber].filter(Boolean).join(' · ') || formatDateTime(sample.dispatch.at))] : null),
      nextStep(sample),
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
