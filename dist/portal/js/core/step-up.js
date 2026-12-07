// Confirmation for a sensitive action (report release, report review revocation, laboratory report revocation,
// personal-data export, resetting another person's two-step verification). Accounts WITH two-step enter a current
// authenticator code (unchanged). Accounts WITHOUT two-step confirm their password: the page sends it to
// /auth/reauth first, which stamps this session for this one named action within five minutes. The server decides; this only
// shows the right field. Never forces anyone to enrol an authenticator.
import { api } from './api.js';
import { h } from './dom.js';
import { t } from './i18n.js';

/** @param action one of report.release, report.review_revoke, report.revoke, report.exported_pii, staff.mfa_reset, settings.customer_registration */
export function stepUp(session, action) {
  const enrolled = Boolean(session?.mfa?.enrolled);
  const input = enrolled
    ? h('input', { class: 'p-input', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, dir: 'ltr', 'data-step-up': 'code' })
    : h('input', { class: 'p-input', type: 'password', autocomplete: 'current-password', maxlength: 128, 'data-step-up': 'password' });
  return {
    enrolled,
    input,
    label: t(enrolled ? 'admin.export.code' : 'stepUp.password'),
    hint: enrolled ? undefined : t('stepUp.hint'),
    ready: () => (enrolled ? /^\d{6}$/.test(input.value.trim()) : input.value.length > 0),
    /** Request-body part for the sensitive action; confirms the password first when needed. */
    async body() {
      if (enrolled) return { code: input.value.trim() };
      await api('POST', '/auth/reauth', { password: input.value, action });
      return {};
    },
    clear() { input.value = ''; },
  };
}
