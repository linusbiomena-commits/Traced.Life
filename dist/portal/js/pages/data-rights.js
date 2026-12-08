import { api } from '../core/api.js';
import { h, mount, nextId } from '../core/dom.js';
import { formatDateTime, t } from '../core/i18n.js';
import { pageUrl } from '../core/paths.js';
import { alertBox, choiceGroup, errorMessage, field, loading, pageHeading, setBusy, validate } from '../core/ui.js';
import { tx } from './consent-pack.js';

// Phase 9 Milestone 4: digital Part D (pack page 15, exact wording; the privacy email is the owner-approved support@tracedmena.life).
// Withdrawal choices take effect at once; other requests go to LinusBio MENA (reply within 30 days).
export default async function render({ app }) {
  const host = h('div', {}, loading());
  mount(app, h('div', { class: 'p-medium' }, pageHeading(t('dr.pageTitle'), t('dr.pageLead')), host));
  let form; let orders; let mine;
  try {
    [{ form }, { items: orders }, { items: mine }] = await Promise.all([api('GET', '/me/data-rights/form'), api('GET', '/me/registrations'), api('GET', '/me/data-rights')]);
  } catch (err) { return mount(host, alertBox('error', errorMessage(err))); }
  const preselect = new URLSearchParams(location.search).get('order');

  const summary = h('div');
  const status = h('div', { 'aria-live': 'polite' });
  const orderSel = h('select', { class: 'p-input', id: nextId('order') }, h('option', { value: '' }, t('dr.noOrder')),
    orders.map((o) => h('option', { value: o.id, selected: o.id === preselect || undefined }, `${o.orderId || ''} · ${o.patient.firstName} ${o.patient.lastName}`)));
  const role = choiceGroup({ legend: tx(form.fields.iAm), name: 'role', inline: true, options: form.roles.map((r) => ({ value: r.value, label: tx(r.text) })) });
  const boxes = form.requests.map((r) => {
    const id = nextId(r.value);
    const input = h('input', { type: 'checkbox', id, value: r.value });
    return { input, wrap: h('label', { class: 'p-check', for: id }, input, h('span', {}, tx(r.text))) };
  });
  const reqError = h('p', { class: 'p-error', hidden: true });
  const reqField = { input: boxes[0].input, label: tx(form.fields.myRequest), setError(m) { reqError.textContent = m; reqError.hidden = false; }, clearError() { reqError.hidden = true; } };
  const details = h('textarea', { class: 'p-textarea', rows: 3, maxlength: 2000, id: nextId('details') });
  const reply = choiceGroup({ legend: tx(form.fields.reply), name: 'reply', inline: true, value: 'account_email',
    options: [{ value: 'account_email', label: t('dr.replyEmail') }, { value: 'account_mobile', label: t('dr.replyMobile') }] });
  const sign = field({ label: tx(form.fields.signature), name: 'signature', maxlength: 200, autocomplete: 'off', hint: t('dr.signHint') });
  const confirmId = nextId('confirm');
  const confirm = h('input', { type: 'checkbox', id: confirmId });
  const confirmErr = h('p', { class: 'p-error', hidden: true });
  const confirmField = { input: confirm, label: t('dr.confirm'), setError(m) { confirmErr.textContent = m; confirmErr.hidden = false; }, clearError() { confirmErr.hidden = true; } };
  const orderField = { input: orderSel, label: t('dr.order'), setError(m) { reqError.textContent = m; reqError.hidden = false; }, clearError() {} };
  const submit = h('button', { type: 'submit', class: 'p-btn p-btn--dark' }, t('dr.submit'));
  const f = h('form', { novalidate: true, class: 'p-card' },
    h('h2', { class: 'p-h2' }, tx(form.title)), h('p', { class: 'p-small p-mt-s' }, tx(form.intro)), summary,
    h('div', { class: 'p-field p-mt-m' }, h('label', { class: 'p-label', for: orderSel.id }, t('dr.order')), orderSel, h('p', { class: 'p-hint' }, t('dr.orderHint'))),
    h('div', { class: 'p-mt-m' }, role.wrap),
    h('fieldset', { class: 'p-mt-m' }, h('legend', {}, tx(form.fields.myRequest)), h('div', { class: 'p-stack' }, boxes.map((b) => b.wrap)), reqError),
    h('div', { class: 'p-field p-mt-m' }, h('label', { class: 'p-label', for: details.id }, tx(form.fields.details)), details),
    h('div', { class: 'p-mt-m' }, reply.wrap), sign.wrap,
    h('label', { class: 'p-check p-mt-m', for: confirmId }, confirm, h('span', {}, t('dr.confirm'))), confirmErr,
    h('p', { class: 'p-muted p-small p-mt-s' }, t('dr.effectNote')),
    h('div', { class: 'p-actions' }, submit), status);
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const requests = boxes.filter((b) => b.input.checked).map((b) => b.input.value);
    const needsOrder = requests.some((r) => ['withdraw_required', 'withdraw_o1', 'stop_news_offers'].includes(r));
    if (!validate(summary, [
      [role, role.value ? null : t('v.requiredChoice')], [reqField, requests.length ? null : t('dr.v.request')],
      [orderField, needsOrder && !orderSel.value ? t('dr.v.order') : null],
      [sign, sign.input.value.trim() ? null : t('dr.v.signature')], [confirmField, confirm.checked ? null : t('dr.v.confirm')],
    ])) return;
    setBusy(submit, true);
    try {
      const res = await api('POST', '/me/data-rights', {
        registrationId: orderSel.value || null, requesterRole: role.value, requests, details: details.value.trim() || null,
        replyChannel: reply.value, signatureName: sign.input.value.trim(), confirm: true,
      });
      mount(host, alertBox('success', t('dr.done', { ref: res.request.reference })), res.request.withdrawn.length ? alertBox('info', null, t('dr.withdrawnNow', { items: res.request.withdrawn.join(', ') })) : null,
        h('p', { class: 'p-mt-m' }, h('a', { href: pageUrl('registrations') }, t('detail.backToList'))));
    } catch (err) { setBusy(submit, false); mount(status, alertBox('error', errorMessage(err))); }
  });
  const history = mine.length ? h('section', { class: 'p-card p-mt-m' }, h('h2', { class: 'p-h3' }, t('dr.mine')),
    h('ul', { class: 'p-list p-mt-s' }, mine.map((r) => h('li', { class: 'p-item' }, h('div', {}, h('p', { class: 'p-item__title p-ltr' }, r.reference),
      h('p', { class: 'p-item__meta' }, h('span', {}, r.requests.map((x) => t(`dr.req.${x}`)).join(' · ')), h('span', {}, formatDateTime(r.submittedAt)))),
      h('span', { class: 'p-badge' }, t(`dr.s.${r.status}`)))))) : null;
  mount(host, f, history);
}
