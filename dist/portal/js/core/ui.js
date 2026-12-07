import { ApiError } from './api.js';
import { h, mount, nextId } from './dom.js';
import { MONTHS, t } from './i18n.js';

/** User-facing message for an API error. Never echoes server internals. */
export function errorMessage(err) {
  if (err instanceof ApiError) {
    if (err.code === 'RATE_LIMITED') return t('error.RATE_LIMITED', { minutes: Math.max(1, Math.ceil((err.retryAfter || 60) / 60)) });
    const key = `error.${err.code}`;
    const text = t(key);
    return text === key ? t('error.GENERIC') : text;
  }
  return t('error.GENERIC');
}

export function alertBox(type, title, body, extra) {
  const role = type === 'error' ? 'alert' : 'status';
  return h('div', { class: `p-alert p-alert--${type}`, role },
    h('div', {}, title ? h('strong', { class: 'p-alert__title' }, title) : null, body ? h('p', {}, body) : null, extra || null));
}

/** A labelled input with hint and error slots wired up with aria-describedby / aria-invalid. */
export function field({ label, name, type = 'text', value = '', hint, autocomplete, required = true, inputmode, maxlength, readonly, min, max, dir }) {
  const id = nextId(name);
  const hintId = hint ? `${id}-hint` : null;
  const errorId = `${id}-error`;
  const input = h('input', {
    class: 'p-input', id, name, type, autocomplete, inputmode, maxlength, readonly, min, max, dir,
    required: required || undefined, 'aria-required': required ? 'true' : undefined, 'aria-describedby': hintId || undefined,
  });
  input.value = value ?? '';
  const error = h('p', { class: 'p-error', id: errorId, hidden: true });
  const wrap = h('div', { class: 'p-field' }, h('label', { class: 'p-label', for: id }, label), hint ? h('p', { class: 'p-hint', id: hintId }, hint) : null, input, error);
  return withErrors({ wrap, input, error, errorId, hintId, label });
}

/**
 * Phase 9: birth month + year (no day). Two selects in a labelled group; `.value` is 'YYYY-MM' or ''.
 * Same error contract as field(): the month select receives focus and the error description.
 */
export function birthMonthField({ label, value = '', today, minYear = 1900, hint, withDay = false }) {
  const id = nextId('bmonth');
  const errorId = `${id}-error`;
  const hintId = hint ? `${id}-hint` : null;
  const [vy, vm] = /^\d{4}-\d{2}/.test(value || '') ? [value.slice(0, 4), value.slice(5, 7)] : ['', ''];
  const maxYear = Number(String(today).slice(0, 4));
  const month = h('select', { class: 'p-input', id, 'aria-label': t('reg.birthMonth'), required: true, 'aria-required': 'true' },
    h('option', { value: '' }, t('reg.chooseMonth')),
    MONTHS.map((m, i) => { const v = String(i + 1).padStart(2, '0'); return h('option', { value: v, selected: v === vm || undefined }, m); }));
  const years = [];
  for (let y = maxYear; y >= minYear; y--) years.push(String(y));
  const year = h('select', { class: 'p-input', id: `${id}-year`, 'aria-label': t('reg.birthYear'), required: true, 'aria-required': 'true' },
    h('option', { value: '' }, t('reg.chooseYear')), years.map((y) => h('option', { value: y, selected: y === vy || undefined }, y)));
  // 7 Dec 2026: optional day select (full date of birth: day, month, year).
  const vd = withDay && /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value.slice(8, 10) : '';
  const day = withDay ? h('select', { class: 'p-input', id: `${id}-day`, 'aria-label': t('reg.birthDay'), required: true, 'aria-required': 'true' },
    h('option', { value: '' }, t('reg.chooseDay')),
    Array.from({ length: 31 }, (_, i) => { const v = String(i + 1).padStart(2, '0'); return h('option', { value: v, selected: v === vd || undefined }, String(i + 1)); })) : null;
  const error = h('p', { class: 'p-error', id: errorId, hidden: true });
  const wrap = h('fieldset', { class: 'p-field', role: 'group', 'aria-labelledby': `${id}-legend` },
    h('legend', { class: 'p-label', id: `${id}-legend` }, label),
    hint ? h('p', { class: 'p-hint', id: hintId }, hint) : null,
    h('div', { class: withDay ? 'p-birth-month p-birth-date' : 'p-birth-month' }, day, month, year), error);
  const f = withErrors({ wrap, input: day || month, error, errorId, hintId, label, year, month, day });
  for (const el of [day, month, year].filter(Boolean)) el.addEventListener('change', () => f.clearError());
  Object.defineProperty(f, 'value', { get: () => (month.value && year.value && (!withDay || day.value) ? `${year.value}-${month.value}${withDay ? `-${day.value}` : ''}` : '') });
  /** Fills the selects from 'YYYY-MM-DD' or 'YYYY-MM'. */
  f.setValue = (v) => {
    year.value = /^\d{4}/.test(v || '') ? v.slice(0, 4) : '';
    month.value = /^\d{4}-\d{2}/.test(v || '') ? v.slice(5, 7) : '';
    if (day) day.value = /^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v.slice(8, 10) : '';
  };
  return f;
}

/** Password input with an accessible show/hide toggle. */
export function passwordField({ label, name, autocomplete, hint }) {
  const f = field({ label, name, type: 'password', autocomplete, hint, maxlength: 512 });
  const toggle = h('button', { type: 'button', class: 'p-password__toggle', 'aria-controls': f.input.id, 'aria-pressed': 'false', 'aria-label': t('common.showPasswordLabel') }, t('common.showPassword'));
  toggle.addEventListener('click', () => {
    const show = f.input.type === 'password';
    f.input.type = show ? 'text' : 'password';
    toggle.setAttribute('aria-pressed', String(show));
    toggle.setAttribute('aria-label', t(show ? 'common.hidePasswordLabel' : 'common.showPasswordLabel'));
    toggle.textContent = t(show ? 'common.hidePassword' : 'common.showPassword');
  });
  const box = h('div', { class: 'p-password' });
  f.input.replaceWith(box);
  box.append(f.input, toggle);
  return f;
}

/** Radio group rendered as selectable cards. */
export function choiceGroup({ legend, name, options, value, inline = false }) {
  const id = nextId(name);
  const errorId = `${id}-error`;
  const inputs = [];
  const fs = h('fieldset', { id, 'aria-describedby': errorId },
    h('legend', {}, legend),
    h('div', { class: `p-choices${inline ? ' p-choices--inline' : ''}` },
      options.map((o) => {
        const input = h('input', { type: 'radio', name, value: o.value, checked: o.value === value || undefined });
        inputs.push(input);
        return h('label', { class: 'p-choice' }, input, h('span', {}, h('span', { class: 'p-choice__title' }, o.label), o.description ? h('span', { class: 'p-choice__desc' }, o.description) : null));
      })),
    h('p', { class: 'p-error', id: errorId, hidden: true }));
  const error = fs.querySelector(`#${CSS.escape(errorId)}`);
  const api = {
    wrap: fs, input: inputs[0], error, label: legend,
    get value() { return inputs.find((i) => i.checked)?.value ?? null; },
    setError(msg) { error.textContent = msg; error.hidden = false; fs.setAttribute('aria-invalid', 'true'); },
    clearError() { error.hidden = true; error.textContent = ''; fs.removeAttribute('aria-invalid'); },
    onChange(fn) { inputs.forEach((i) => i.addEventListener('change', () => fn(api.value))); },
  };
  return api;
}

/** A required checkbox (e.g. a confirmation) that works with validate(). */
export function checkboxField({ label, name }) {
  const id = nextId(name);
  const errorId = `${id}-error`;
  const input = h('input', { type: 'checkbox', id, name, required: true, 'aria-describedby': errorId });
  const error = h('p', { class: 'p-error', id: errorId, hidden: true });
  const wrap = h('div', { class: 'p-field p-mt-m' }, h('label', { class: 'p-check', for: id }, input, h('span', {}, label)), error);
  const f = {
    wrap, input, error, label,
    setError(msg) { error.textContent = msg; error.hidden = false; input.setAttribute('aria-invalid', 'true'); },
    clearError() { error.hidden = true; error.textContent = ''; input.removeAttribute('aria-invalid'); },
  };
  input.addEventListener('change', () => f.clearError());
  return f;
}

function withErrors(f) {
  const base = f.hintId;
  f.setError = (msg) => {
    f.error.textContent = msg;
    f.error.hidden = false;
    f.input.setAttribute('aria-invalid', 'true');
    f.input.setAttribute('aria-describedby', [base, f.errorId].filter(Boolean).join(' '));
  };
  f.clearError = () => {
    f.error.hidden = true;
    f.error.textContent = '';
    f.input.removeAttribute('aria-invalid');
    if (base) f.input.setAttribute('aria-describedby', base);
    else f.input.removeAttribute('aria-describedby');
  };
  f.input.addEventListener('input', () => f.clearError());
  return f;
}

/**
 * Runs validators ([fieldApi, message|null]) and shows an error summary linking to each problem.
 * Returns true when everything is valid.
 */
export function validate(summaryHost, checks) {
  const problems = [];
  for (const [f, message] of checks) {
    if (message) {
      f.setError(message);
      problems.push([f, message]);
    } else f.clearError();
  }
  if (!problems.length) {
    mount(summaryHost);
    return true;
  }
  const summary = h('div', { class: 'p-alert p-alert--error p-error-summary', role: 'alert', tabindex: '-1' },
    h('div', {}, h('strong', { class: 'p-alert__title' }, t('common.fixErrors')),
      h('ul', {}, problems.map(([f, msg]) => h('li', {}, h('a', {
        href: `#${f.input.id}`,
        onclick: (e) => { e.preventDefault(); f.input.focus(); },
      }, msg))))));
  mount(summaryHost, summary);
  summary.focus();
  return false;
}

export function setBusy(button, busy, busyText) {
  if (busy) {
    button.dataset.label = button.textContent;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.textContent = busyText || t('common.pleaseWait');
  } else {
    button.disabled = false;
    button.removeAttribute('aria-busy');
    if (button.dataset.label) button.textContent = button.dataset.label;
  }
}

export function loading() {
  return h('p', { class: 'p-loading', role: 'status' }, t('app.loading'));
}

export function pageHeading(text, lead) {
  return [h('h1', { class: 'p-h1', tabindex: '-1', id: 'page-title' }, text), lead ? h('p', { class: 'p-lead' }, lead) : null];
}

export function focusTitle() {
  document.getElementById('page-title')?.focus({ preventScroll: false });
}

// ---- Shared client-side checks (the server validates again) -----------------------------------
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function emailProblem(value) {
  if (!value.trim()) return t('v.required', { field: t('field.email') });
  return EMAIL_RE.test(value.trim()) ? null : t('v.email');
}

export function newPasswordProblem(password, email) {
  const length = [...password].length;
  if (!password) return t('v.required', { field: t('field.password') });
  if (length < 12) return t('v.passwordShort');
  if (length > 128) return t('v.passwordLong');
  if (/^(.)\1+$/.test(password)) return t('v.passwordSimple');
  if (email) {
    const lower = password.toLowerCase();
    const local = email.toLowerCase().split('@')[0] || '';
    if (lower === email.toLowerCase() || (local.length >= 4 && lower.includes(local))) return t('v.passwordEmail');
  }
  return null;
}
