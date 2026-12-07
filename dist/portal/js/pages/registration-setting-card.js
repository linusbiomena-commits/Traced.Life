import { api } from '../core/api.js';
import { h, mount, nextId } from '../core/dom.js';
import { formatDateTime, t } from '../core/i18n.js';
import { pageUrl } from '../core/paths.js';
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
    // Compatible with the API of 4cda59e, which does not send the approved-only counts yet: in production the counts
    // it sends are approved-only already.
    const prodOnly = r.acceptedConsentStatus === 'approved';
    const c = { ...r.consents, approvedEn: r.consents.approvedEn ?? (prodOnly ? r.consents.en : 0), approvedAr: r.consents.approvedAr ?? (prodOnly ? r.consents.ar : 0) };
    r.collectionInstructions.approvedLocales ??= prodOnly ? r.collectionInstructions.locales : [];
    if (r.collectionBlockers === undefined) r.collectionBlockers = r.collectionInstructions.ready ? [] : ['collection_instructions'];
    if (v.ready === undefined) v.ready = r.blockers.length === 0;
    const n = c.requiredPerLanguage;
    const badge = (good, text) => h('span', { class: `p-badge${good ? '' : ' p-badge--warning'}` }, text);
    const action = (key, page) => h('span', {}, t(key), page ? [' ', h('a', { href: pageUrl(page) }, t(`regset.go.${page}`))] : null);
    // One row per prerequisite: what it is, its state, and how to resolve it when missing.
    const rows = [
      [t('regset.state'), badge(open, t(open ? 'regset.state.open' : 'regset.state.closed')), open ? null : t('regset.fix.open')],
      [t('regset.readiness'), badge(v.ready, t(v.ready ? 'regset.ready' : 'regset.notReady')), null],
      ...(c.mode === 'pack'
        // Consent pack LBM-TRC-CON-001 (production: the approved v1.0 must be published by a Super Administrator).
        ? [[t('regset.consents.pack', { ref: c.pack?.reference ?? 'LBM-TRC-CON-001', version: c.pack?.version ?? '1.0' }),
          badge(c.ready, t(c.pack?.status === 'approved' ? 'regset.pack.approved' : c.pack?.status === 'draft' ? 'regset.pack.draft' : 'regset.pack.notPublished')),
          c.ready ? null : t('regset.fix.pack')]]
        : (['en', 'ar']).map((l) => {
          const approvedN = l === 'en' ? c.approvedEn : c.approvedAr;
          const acceptedN = l === 'en' ? c.en : c.ar;
          return [t(`regset.consents.${l}`), badge(acceptedN >= n, `${approvedN}/${n}${acceptedN > approvedN ? ` · ${t('regset.consents.provisionalToo', { n: acceptedN })}` : ''}`),
            acceptedN >= n ? null : t('regset.fix.consents')];
        })),
      [t('regset.branches'), badge(r.branches.ready, String(r.branches.active)), r.branches.ready ? null : action('regset.fix.branches', 'admin-branches')],
      [t('regset.instructions'), badge(r.collectionInstructions.ready,
        r.collectionInstructions.approvedLocales.length ? t('regset.instructions.approved', { l: r.collectionInstructions.approvedLocales.join(' + ').toUpperCase() })
          : r.collectionInstructions.ready ? t('regset.instructions.provisionalOnly') : t('regset.instructions.none')),
        r.collectionInstructions.ready ? null : action('regset.fix.instructions', 'admin-instructions')],
      [t('regset.available'), badge(v.customersCanRegister, t(v.customersCanRegister ? 'regset.available.yes' : 'regset.available.no')), null],
    ];
    const table = h('table', { class: 'p-table' },
      h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, t('regset.col.item')), h('th', { scope: 'col' }, t('regset.col.status')), h('th', { scope: 'col' }, t('regset.col.action')))),
      h('tbody', {}, ...rows.map(([a, b, x]) => h('tr', {}, h('th', { scope: 'row' }, a), h('td', {}, b), h('td', {}, x ?? '–')))));
    const blockers = r.blockers.map((b) => h('li', {}, b === 'consent_documents'
      ? t('regset.block.consents', { en: c.en, ar: c.ar, n })
      : t('regset.block.branch')));
    const summary = !open
      ? alertBox('warning', t('regset.closedNow'))
      : blockers.length
        ? alertBox('warning', t('regset.openButBlocked'), null, h('ul', { class: 'p-list' }, ...blockers))
        : alertBox('success', t('regset.openReady'));
    const collectionNote = r.collectionBlockers.length ? alertBox('info', t('regset.collectionBlocked')) : null;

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
      h('div', { class: 'p-table-wrap' }, table),
      h('div', { class: 'p-mt-m' }, summary),
      collectionNote ? h('div', { class: 'p-mt-s' }, collectionNote) : null,
      h('p', { class: 'p-muted p-mt-s' }, v.updatedAt ? t('regset.changedLine', { at: formatDateTime(v.updatedAt), by: v.updatedBy ?? '–' }) : ''),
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
