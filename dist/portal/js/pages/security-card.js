import { api } from '../core/api.js';
import { h, mount, nextId } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { pageUrl } from '../core/paths.js';
import { alertBox, errorMessage, setBusy } from '../core/ui.js';

// Account security card shared by Admin and Partner Portal settings (security hardening):
// shows the two-step verification status; enrolled accounts can replace their recovery codes (needs a current
// authenticator code); accounts that have not enrolled get a self-service "Set up" action.
export function securityCard(session) {
  const status = h('dl', { class: 'p-dl p-mt-m' },
    h('dt', {}, t('admin.settings.mfaStatus')),
    h('dd', {}, t(session.mfa.enrolled ? 'admin.settings.mfaOn' : 'admin.settings.mfaOff')),
    h('dt', {}, t('admin.settings.mfaRequired')),
    h('dd', {}, t(session.mfa.required ? 'admin.yes' : 'admin.no')));

  if (!session.mfa.enrolled) {
    return h('section', { class: 'p-card', 'aria-labelledby': 'mfaset' }, h('h2', { class: 'p-h2', id: 'mfaset' }, t('admin.settings.mfaTitle')),
      status,
      h('p', { class: 'p-muted p-mt-s' }, t('admin.settings.mfaNote')),
      h('div', { class: 'p-actions' }, h('a', { class: 'p-btn p-btn--dark', href: pageUrl('admin-mfa', { enrol: '1', next: location.pathname }) }, t('admin.settings.mfaSetup'))));
  }

  // Replace recovery codes (old ones stop working immediately).
  const code = h('input', { class: 'p-input', id: nextId('rc'), inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, dir: 'ltr' });
  const out = h('div', { 'aria-live': 'polite' });
  const btn = h('button', { type: 'submit', class: 'p-btn p-btn--ghost' }, t('admin.settings.newCodes'));
  const form = h('form', { novalidate: true }, out,
    h('div', { class: 'p-field' }, h('label', { class: 'p-label', for: code.id }, t('admin.mfa.code')), code),
    h('div', { class: 'p-actions' }, btn));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    mount(out);
    if (!/^\d{6}$/.test(code.value.trim())) {
      mount(out, alertBox('error', t('admin.export.needCode')));
      return;
    }
    setBusy(btn, true);
    try {
      const res = await api('POST', '/auth/mfa/recovery-codes', { code: code.value.trim() });
      mount(out, alertBox('warning', null, t('admin.mfa.recoveryOnce')),
        h('ul', { class: 'p-recovery', dir: 'ltr', 'aria-label': t('admin.mfa.recoveryTitle') }, res.recoveryCodes.map((c) => h('li', {}, c))));
    } catch (err) {
      mount(out, alertBox('error', errorMessage(err)));
    } finally {
      code.value = '';
      setBusy(btn, false);
    }
  });
  return h('section', { class: 'p-card', 'aria-labelledby': 'mfaset' }, h('h2', { class: 'p-h2', id: 'mfaset' }, t('admin.settings.mfaTitle')),
    status,
    h('h3', { class: 'p-h3 p-mt-m' }, t('admin.settings.codesTitle')),
    h('p', { class: 'p-muted p-mt-s' }, t('admin.settings.codesNote')),
    h('p', { class: 'p-muted p-mt-s' }, t('admin.settings.lostDevice')),
    h('div', { class: 'p-mt-m' }, form));
}
