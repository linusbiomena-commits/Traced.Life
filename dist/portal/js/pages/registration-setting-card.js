import { api } from '../core/api.js';
import { h, mount, nextId } from '../core/dom.js';
import { formatDateTime, t } from '../core/i18n.js';
import { stepUp } from '../core/step-up.js';
import { alertBox, errorMessage, setBusy } from '../core/ui.js';

// Super Administrator setting "Customer Registration" (migration 0037): Open / Closed, enforced by the server.
// Also shows what still prevents customers from completing a registration (approved consent documents, an active
// branch), because the switch alone never bypasses those safeguards.
export async function registrationSettingCard(session) {
  const box = h('div', { class: 'p-mt-m' });
  const status = h('div', { 'aria-live': 'polite' });
  const card = h('section', { class: 'p-card', 'aria-labelledby': 'regset' },
    h('h2', { class: 'p-h2', id: 'regset' }, t('regset.title')),
    h('p', { class: 'p-muted p-mt-s' }, t('regset.intro')), status, box);

  const render = (v) => {
    const open = v.state === 'open';
    const r = v.readiness;
    const blockers = r.blockers.map((b) => h('li', {}, b === 'consent_documents'
      ? t('regset.block.consents', { en: r.consents.en, ar: r.consents.ar, n: r.consents.requiredPerLanguage })
      : t('regset.block.branch')));
    const summary = !open
      ? alertBox('warning', t('regset.closedNow'))
      : blockers.length
        ? alertBox('warning', t('regset.openButBlocked'), null, h('ul', { class: 'p-list' }, ...blockers))
        : alertBox('success', t('regset.openReady'));

    const target = open ? 'closed' : 'open';
    const reasonId = nextId('reason');
    const reason = h('textarea', { class: 'p-input', id: reasonId, rows: 2, maxlength: 500, required: true });
    const su = stepUp(session, 'settings.customer_registration');
    const submit = h('button', { type: 'submit', class: `p-btn ${open ? 'p-btn--danger' : 'p-btn--dark'}` }, t(open ? 'regset.close' : 'regset.open'));
    const form = h('form', { novalidate: true, class: 'p-mt-m' },
      h('div', { class: 'p-field' }, h('label', { class: 'p-label', for: reasonId }, t('regset.reason')), reason, h('p', { class: 'p-hint' }, t('regset.reasonHint'))),
      h('div', { class: 'p-field' }, h('label', { class: 'p-label' }, su.label, su.input), su.hint ? h('p', { class: 'p-hint' }, su.hint) : null),
      h('div', { class: 'p-actions' }, submit));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      mount(status);
      if (reason.value.trim().length < 5) return mount(status, alertBox('error', t('regset.reasonRequired')));
      if (!su.ready()) return mount(status, alertBox('error', su.label));
      setBusy(submit, true, t('common.saving'));
      try {
        const next = await api('PUT', '/admin/settings/customer-registration', { state: target, reason: reason.value.trim(), ...(await su.body()) });
        render(next);
        mount(status, alertBox('success', t(target === 'open' ? 'regset.openedDone' : 'regset.closedDone')));
      } catch (err) {
        su.clear();
        mount(status, alertBox('error', errorMessage(err)));
      } finally {
        setBusy(submit, false);
      }
    });

    mount(box,
      h('dl', { class: 'p-dl' },
        h('dt', {}, t('regset.state')), h('dd', {}, h('strong', {}, t(open ? 'regset.state.open' : 'regset.state.closed'))),
        h('dt', {}, t('regset.changed')), h('dd', {}, v.updatedAt ? `${formatDateTime(v.updatedAt)}${v.updatedBy ? ` · ${v.updatedBy}` : ''}` : '–'),
        h('dt', {}, t('regset.consents')), h('dd', {}, r.consents.mode === 'pack' ? t('regset.consents.pack')
          : t('regset.consents.count', { en: r.consents.en, ar: r.consents.ar, n: r.consents.requiredPerLanguage, status: t(`regset.status.${r.acceptedConsentStatus}`) })),
        h('dt', {}, t('regset.branches')), h('dd', {}, String(r.branches.active)),
        h('dt', {}, t('regset.instructions')), h('dd', {}, r.collectionInstructions.ready ? r.collectionInstructions.locales.join(', ').toUpperCase() : t('regset.instructions.none'))),
      h('div', { class: 'p-mt-m' }, summary),
      h('p', { class: 'p-muted p-mt-s' }, t('regset.scope')),
      form);
  };

  try {
    render(await api('GET', '/admin/settings/customer-registration'));
  } catch (err) {
    mount(box, alertBox('error', errorMessage(err)));
  }
  return card;
}
