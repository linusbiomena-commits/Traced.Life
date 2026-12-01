import { QrScanner } from '../core/scanner.js';
import { api } from '../core/api.js';
import { h, mount, nextId } from '../core/dom.js';
import { formatDateTime, t } from '../core/i18n.js';
import { alertBox, errorMessage, setBusy } from '../core/ui.js';

// Phase 9 Package 1: upload a completed laboratory PDF for one sample. The browser sends the file in
// chunks (each well under the hosting body limit) through the normal, authenticated API path; the
// server reassembles, checks, scans and stores it encrypted. Nothing here reads or changes results.

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const toBase64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1] || '');
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});
const riyadhToday = () => new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10);
const reasons = (codes) => (codes?.length ? codes.map((c) => t(`report.reason.${c}`)).join(' · ') : '');

export function reportUploadSection(sample, limits, onDone, scannedLabel = null) {
  const status = h('div', { 'aria-live': 'polite' });
  const history = h('div');
  const yesNo = (name) => h('div', { class: 'p-row' },
    ...[['yes', true], ['no', false]].map(([v, , ]) => h('label', { class: 'p-check' }, h('input', { type: 'radio', name, value: v }), h('span', {}, t(`report.${v}`)))));
  const id = (p) => nextId(p);
  // K4: confirmed from the PHYSICAL label: scan the permanent kit QR (camera or USB scanner) or type the printed Kit ID.
  // Pasting is blocked so the value is not copied from the screen; USB scanners type, so they still work.
  const kit = h('input', { class: 'p-input', id: id('kit'), dir: 'ltr', autocomplete: 'off', maxlength: 300 });
  const kitMsg = h('p', { class: 'p-hint', 'aria-live': 'polite' });
  kit.addEventListener('paste', (e) => { e.preventDefault(); kitMsg.textContent = t('report.confirmKitNoPaste'); });
  // Owner instruction (1 Dec 2026): the second scan of the same physical Kit QR (camera or USB scanner, never typed or
  // pasted) that opened THIS upload is reused as the K4 confirmation. The server still verifies it against this sample.
  if (scannedLabel) { kit.value = scannedLabel; kitMsg.textContent = t('report.confirmedBySecondScan'); }
  const camVideo = h('video', { class: 'p-scanner__video', playsinline: true, muted: true, 'aria-label': t('scan.videoLabel') });
  const camFrame = h('div', { class: 'p-scanner', hidden: true }, camVideo, h('div', { class: 'p-scanner__guide', 'aria-hidden': 'true' }));
  const camBtn = h('button', { type: 'button', class: 'p-btn p-btn--ghost' }, t('report.scanKitLabel'));
  let cam = null;
  camBtn.addEventListener('click', async () => {
    if (cam) { cam.stop(); cam = null; camFrame.hidden = true; return; }
    camFrame.hidden = false;
    cam = new QrScanner(camVideo, (text) => { cam?.stop(); cam = null; camFrame.hidden = true; kit.value = text; kitMsg.textContent = t('report.kitLabelScanned'); });
    try { await cam.start(); } catch { cam = null; camFrame.hidden = true; kitMsg.textContent = t('report.cameraUnavailable'); }
  });
  const testId = h('input', { class: 'p-input', id: id('lt'), dir: 'ltr', autocomplete: 'off', maxlength: 40, placeholder: 'LB000149EXP' });
  const date = h('input', { class: 'p-input', id: id('rd'), type: 'date', max: riyadhToday() });
  const prName = id('pr');
  const txName = id('tx');
  const reason = h('textarea', { class: 'p-textarea', id: id('rr'), rows: 2, maxlength: 500 });
  const file = h('input', { class: 'p-input', id: id('f'), type: 'file', accept: 'application/pdf,.pdf' });
  const progress = h('progress', { max: 100, value: 0, hidden: true, class: 'p-progress' });
  const submit = h('button', { type: 'submit', class: 'p-btn p-btn--dark' }, t('report.upload'));
  const field = (label, el, hint) => h('div', { class: 'p-field' }, h('label', { class: 'p-label', for: el.id }, label), hint ? h('p', { class: 'p-hint' }, hint) : null, el);
  const fieldset = (legend, el) => h('fieldset', {}, h('legend', { class: 'p-label' }, legend), el);
  const isReplacement = Boolean(sample.report);

  const form = h('form', { class: 'p-stack p-details', novalidate: true },
    h('h3', { class: 'p-h3' }, isReplacement ? t('report.uploadNewVersion') : t('report.uploadTitle')),
    h('p', { class: 'p-small p-muted' }, t('report.uploadLead', { mb: Math.round(limits.maxBytes / 1048576) })),
    field(t('report.confirmKit'), kit, t('report.confirmKitHint')), h('div', { class: 'p-actions' }, camBtn), camFrame, kitMsg,
    field(t('report.labTestId'), testId),
    field(t('report.reportDate'), date),
    fieldset(t('report.flagPhysician'), yesNo(prName)),
    fieldset(t('report.flagToxic'), yesNo(txName)),
    isReplacement ? field(t('report.replaceReason'), reason) : null,
    field(t('report.file'), file),
    progress, status, h('div', { class: 'p-actions' }, submit));

  const picked = (name) => form.querySelector(`input[name="${name}"]:checked`)?.value;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    mount(status);
    const f = file.files?.[0];
    const pr = picked(prName);
    const tx = picked(txName);
    if (!kit.value.trim() || !testId.value.trim() || !date.value || !pr || !tx || !f) return mount(status, alertBox('error', t('report.fillAll')));
    if (isReplacement && reason.value.trim().length < 5) return mount(status, alertBox('error', t('error.REPLACE_REASON_REQUIRED')));
    if (!/\.pdf$/i.test(f.name) || (f.type && f.type !== 'application/pdf')) return mount(status, alertBox('error', t('error.REPORT_NOT_PDF')));
    if (f.size > limits.maxBytes) return mount(status, alertBox('error', t('error.REPORT_TOO_LARGE')));
    setBusy(submit, true);
    progress.hidden = false;
    progress.value = 0;
    try {
      const sha256 = hex(await crypto.subtle.digest('SHA-256', await f.arrayBuffer()));
      const start = await api('POST', '/lab/reports/uploads', {
        sampleRecordId: sample.id, confirmKitId: kit.value.trim(), labTestId: testId.value.trim(), reportDate: date.value,
        physicianReviewRequired: pr === 'yes', toxicHigh: tx === 'yes', ...(isReplacement ? { replaceReason: reason.value.trim() } : {}),
        fileName: f.name.slice(0, 200), sizeBytes: f.size, sha256,
      });
      for (let i = 0; i < start.chunkCount; i++) {
        const data = await toBase64(f.slice(i * start.chunkBytes, (i + 1) * start.chunkBytes));
        await api('POST', `/lab/reports/uploads/${start.uploadId}/chunks`, { index: i, data });
        progress.value = Math.round(((i + 1) / (start.chunkCount + 1)) * 100);
      }
      mount(status, alertBox('info', null, t('report.checking')));
      const done = await api('POST', `/lab/reports/uploads/${start.uploadId}/complete`, {});
      progress.value = 100;
      const r = done.report;
      const msg = t('report.result', { version: r.version, status: t(`report.status.${r.status}`) }) + (r.reasonCodes.length ? ` ${reasons(r.reasonCodes)}` : '');
      await onDone(msg);
    } catch (err) {
      setBusy(submit, false);
      progress.hidden = true;
      const extra = err?.details?.reasons ? ` ${reasons(err.details.reasons)}` : '';
      mount(status, alertBox('error', errorMessage(err) + extra));
    }
  });

  (async () => {
    try {
      const { items } = await api('GET', `/lab/samples/${sample.id}/reports`);
      if (items.length) {
        mount(history, h('details', { class: 'p-details' }, h('summary', {}, t('report.history')),
          h('ul', { class: 'p-list' }, items.map((r) => h('li', {}, h('span', { dir: 'ltr', class: 'p-ltr' }, `v${r.version}`), ` · ${t(`report.status.${r.status}`)} · ${formatDateTime(r.uploadedAt)}`,
            r.reasonCodes.length ? h('span', { class: 'p-small p-muted' }, ` · ${reasons(r.reasonCodes)}`) : null)))));
      }
    } catch { /* history is informational */ }
  })();

  return h('section', { class: 'p-stack', 'aria-label': t('report.uploadTitle') },
    sample.report ? alertBox('info', null, t('report.current', { version: sample.report.version, status: t(`report.status.${sample.report.status}`) })) : null,
    form, history);
}
