import { api } from '../core/api.js';
import { h, mount, nextId } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { pageUrl } from '../core/paths.js';
import { alertBox, errorMessage, setBusy } from '../core/ui.js';

// Account security card shared by Admin and Partner Portal settings. Two-step verification is optional for every
// role (owner policy): accounts that have not enrolled get a voluntary "Set up" action; enrolled accounts can replace
// their recovery codes (current authenticator code) or turn two-step off (password + current code or recovery code).
export function securityCard(session) {
  const status = h('dl', { class: 'p-dl p-mt-m' },
    h('dt', {}, t('admin.settings.mfaStatus')),
    h('dd', {}, t(session.mfa.enrolled ? 'admin.settings.mfaOn' : 'admin.settings.mfaOff')),
    h('dt', {}, t('admin.settings.mfaRequired')),
    h('dd', {}, t('admin.settings.mfaOptional')));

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
  // Voluntary turn-off.
  const pw = h('input', { class: 'p-input', id: nextId('offpw'), type: 'password', autocomplete: 'current-password' });
  const offCode = h('input', { class: 'p-input', id: nextId('offc'), inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, dir: 'ltr' });
  const offRec = h('input', { class: 'p-input', id: nextId('offr'), autocomplete: 'off', maxlength: 20, dir: 'ltr' });
  const useRec = h('input', { type: 'checkbox', id: nextId('offu') });
  const recField = h('div', { class: 'p-field', hidden: true }, h('label', { class: 'p-label', for: offRec.id }, t('admin.mfa.recoveryCode')), offRec);
  const codeField = h('div', { class: 'p-field' }, h('label', { class: 'p-label', for: offCode.id }, t('admin.mfa.code')), offCode);
  useRec.addEventListener('change', () => { recField.hidden = !useRec.checked; codeField.hidden = useRec.checked; });
  const offOut = h('div', { 'aria-live': 'polite' });
  const offBtn = h('button', { type: 'submit', class: 'p-btn p-btn--ghost' }, t('admin.settings.offSubmit'));
  const offForm = h('form', { novalidate: true, 'data-mfa-off': '' }, offOut,
    h('div', { class: 'p-field' }, h('label', { class: 'p-label', for: pw.id }, t('admin.settings.offPassword')), pw),
    codeField,
    h('div', { class: 'p-field' }, h('label', { for: useRec.id }, useRec, ' ', t('admin.mfa.useRecovery'))),
    recField,
    h('div', { class: 'p-actions' }, offBtn));
  offForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    mount(offOut);
    const body = useRec.checked ? { password: pw.value, recoveryCode: offRec.value.trim() } : { password: pw.value, code: offCode.value.trim() };
    if (!pw.value || (useRec.checked ? !body.recoveryCode : !/^\d{6}$/.test(body.code))) {
      mount(offOut, alertBox('error', t(useRec.checked ? 'admin.mfa.codeRequired' : 'admin.export.needCode')));
      return;
    }
    setBusy(offBtn, true);
    try {
      await api('POST', '/auth/mfa/disable', body);
      mount(offOut, alertBox('success', t('admin.settings.offDone')));
      setTimeout(() => location.reload(), 1200);
    } catch (err) {
      mount(offOut, alertBox('error', errorMessage(err)));
    } finally {
      pw.value = ''; offCode.value = ''; offRec.value = '';
      setBusy(offBtn, false);
    }
  });

  return h('section', { class: 'p-card', 'aria-labelledby': 'mfaset' }, h('h2', { class: 'p-h2', id: 'mfaset' }, t('admin.settings.mfaTitle')),
    status,
    h('h3', { class: 'p-h3 p-mt-m' }, t('admin.settings.codesTitle')),
    h('p', { class: 'p-muted p-mt-s' }, t('admin.settings.codesNote')),
    h('p', { class: 'p-muted p-mt-s' }, t('admin.settings.lostDevice')),
    h('div', { class: 'p-mt-m' }, form),
    h('h3', { class: 'p-h3 p-mt-m' }, t('admin.settings.offTitle')),
    h('p', { class: 'p-muted p-mt-s' }, t('admin.settings.offNote')),
    h('div', { class: 'p-mt-m' }, offForm));
}
