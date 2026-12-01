import { api } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { alertBox, errorMessage, loading, setBusy } from '../core/ui.js';
import { adminPage, card, control, dl, input, ltr, qs, select, table, textarea, when } from './admin-common.js';

const STATUSES = ['quarantined', 'pending_review', 'validated', 'superseded', 'revoked'];
const mb = (n) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(n < 10 * 1048576 ? 1 : 0)} MB`);

/** Reason codes from the automated checks, translated (never the matched values: the server doesn't send them). */
export const reasonText = (codes) => (codes && codes.length ? codes.map((c) => t(`report.reason.${c}`)).join(' · ') : '–');

// Laboratory report management (report.view_status). Status, versions and processing metadata only:
// there is deliberately no way to open or download a report file from this page.
export default async function render({ app, session }) {
  const perms = session?.permissions ?? [];
  const params = new URLSearchParams(location.search);
  const status = select([['', t('admin.filter.any')], ...STATUSES.map((s) => [s, t(`report.status.${s}`)])], params.get('status') || '');
  const q = input({ dir: 'ltr', autocomplete: 'off', maxlength: 40, placeholder: t('search.kitOrOrder') });
  const counts = h('div', { class: 'p-grid p-grid--stats' });
  const storage = h('div', {});
  const list = h('div', {}, loading());
  const note = h('div', { 'aria-live': 'polite' });

  const revokeForm = (r) => {
    const reason = textarea({ rows: 2, maxlength: 500 });
    const code = input({ inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, dir: 'ltr' });
    const submit = h('button', { type: 'submit', class: 'p-btn p-btn--ghost' }, t('report.revoke'));
    const form = h('form', { class: 'p-stack', novalidate: true }, control(t('report.revokeReason'), reason, t('report.revokeHint')), control(t('admin.export.code'), code), h('div', { class: 'p-actions' }, submit));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      setBusy(submit, true);
      try {
        await api('POST', `/admin/lab-reports/${r.id}/revoke`, { reason: reason.value.trim(), code: code.value.trim() });
        mount(note, alertBox('success', t('report.revoked')));
        await run();
      } catch (err) {
        setBusy(submit, false);
        mount(note, alertBox('error', errorMessage(err)));
      }
    });
    return h('details', { class: 'p-details' }, h('summary', {}, t('report.revoke')), form);
  };

  const actions = (r) => {
    const out = [];
    if (r.status === 'quarantined' && r.scanStatus === 'pending' && perms.includes('report.manage')) {
      const b = h('button', { type: 'button', class: 'p-btn p-btn--ghost' }, t('report.rescan'));
      b.addEventListener('click', async () => {
        setBusy(b, true);
        try {
          const res = await api('POST', `/admin/lab-reports/${r.id}/rescan`, {});
          mount(note, alertBox('success', t('report.rescanned', { status: t(`report.status.${res.report.status}`) })));
          await run();
        } catch (err) {
          setBusy(b, false);
          mount(note, alertBox('error', errorMessage(err)));
        }
      });
      out.push(b);
    }
    if (['quarantined', 'pending_review', 'validated'].includes(r.status) && perms.includes('report.correct')) out.push(revokeForm(r));
    return out.length ? h('div', { class: 'p-stack' }, out) : '–';
  };

  async function run() {
    mount(list, loading());
    try {
      const res = await api('GET', `/admin/lab-reports${qs({ status: status.value, q: q.value.trim() })}`);
      mount(counts, STATUSES.map((s) => h('div', { class: 'p-card p-stat' }, h('p', { class: 'p-stat__value' }, String(res.counts[s] ?? 0)), h('p', { class: 'p-muted p-small' }, t(`report.status.${s}`)))));
      mount(list, table(
        [t('admin.col.time'), t('m4.kitId'), t('admin.col.trackingId'), t('report.version'), t('admin.col.status'), t('report.scan'), t('report.privacy'), t('report.labTestId'), t('report.reportDate'), t('report.size'), t('report.uploadedBy'), t('report.actions')],
        res.items.map((r) => [
          when(r.uploadedAt), ltr(r.kitId), ltr(r.trackingId), String(r.version), t(`report.status.${r.status}`),
          t(`report.scan.${r.scanStatus}`), h('span', {}, t(`report.privacy.${r.privacyStatus}`), r.reasonCodes.length ? h('br') : null, r.reasonCodes.length ? h('span', { class: 'p-small p-muted' }, reasonText(r.reasonCodes)) : null),
          ltr(r.labTestId), r.reportDate || '–', mb(r.sizeBytes), ltr(r.uploadedBy), actions(r),
        ]), { caption: t('report.adminTitle') }));
    } catch (err) {
      mount(list, alertBox('error', errorMessage(err)));
    }
    try {
      const s = (await api('GET', '/admin/lab-reports/storage')).storage;
      mount(storage, card(t('report.storageTitle'), dl([
        [t('report.storageUsed'), mb(s.usedBytes)], [t('report.storageQuota'), mb(s.quotaBytes)], [t('report.storageFree'), mb(s.freeBytes)],
        [t('report.storageFloor'), mb(s.minFreeBytes)], [t('report.maxFile'), mb(s.maxReportBytes)], [t('report.scanner'), t(`report.scanner.${s.scanner}`)],
      ]), h('p', { class: 'p-small p-muted' }, t('report.pilotStorageNote'))));
    } catch (err) {
      mount(storage, alertBox('error', errorMessage(err)));
    }
  }

  const filters = h('form', { class: 'p-filter-grid', novalidate: true }, control(t('admin.col.status'), status), control(t('admin.search.label'), q),
    h('div', { class: 'p-actions' }, h('button', { type: 'submit', class: 'p-btn p-btn--ghost' }, t('admin.filter.apply'))));
  filters.addEventListener('submit', (e) => {
    e.preventDefault();
    run();
  });
  mount(app, adminPage(t('report.adminTitle'), t('report.adminLead'), alertBox('info', null, t('report.noFileAccess')), counts, h('div', { class: 'p-card' }, filters), note, list, storage));
  await run();
}
