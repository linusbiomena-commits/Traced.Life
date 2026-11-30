import { api, apiDownload } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { pageUrl } from '../core/paths.js';
import { alertBox, errorMessage, focusTitle, pageHeading, setBusy } from '../core/ui.js';

// Phase 9 Package 2B: permanent kit labels (one kit or a whole batch). Content: "KIT", the Kit ID, the
// kit's permanent QR and "TRACED MENA". Nothing personal. Printing uses the browser's print dialog
// ("Save as PDF" downloads them); every print is recorded and reprints need a reason. A reprint never
// changes the Kit ID or the QR. Physical printer compatibility is not claimed until tested.
export default async function render({ app }) {
  const params = new URLSearchParams(location.search);
  const batchId = params.get('batchId');
  const ids = params.get('ids');
  const query = batchId ? `batchId=${encodeURIComponent(batchId)}` : `ids=${encodeURIComponent(ids || '')}`;
  let data;
  try {
    data = await api('GET', `/admin/kits/labels?${query}`);
  } catch (err) {
    mount(app, h('div', { class: 'p-medium' }, pageHeading(t('kit.labelsTitle')), alertBox('error', errorMessage(err))));
    return;
  }
  let size = data.sizes.includes('50x30') ? '50x30' : data.sizes[0]; // existing default kept; 45 x 25 is the tube trial size
  const preview = h('div', { class: 'p-slabel-preview p-kitlabels' });
  const draw = () => mount(preview, data.items.map((k) => h('div', { class: `p-slabel p-slabel--${size}`, dir: 'ltr', lang: 'en' },
    h('img', { class: 'p-slabel__qr', src: `/api/v1/admin/kits/${k.id}/qr.svg`, alt: t('kit.qrAlt', { id: k.kitId }) }),
    h('div', { class: 'p-slabel__text' },
      h('p', { class: 'p-slabel__kit' }, 'KIT'),
      h('p', { class: 'p-kitid' }, k.kitId),
      h('p', { class: 'p-slabel__brand' }, 'TRACED MENA')))));
  draw();
  const anyPrinted = () => data.items.some((k) => k.prints > 0);
  const sizeSelect = h('select', { class: 'p-select', id: 'kit-label-size' }, data.sizes.map((s) => h('option', { value: s, selected: s === size || undefined }, t('label.size', { size: s.replace('x', ' × ') }) + (s === '45x25' ? ` · ${t('m4.label.trial')}` : ''))));
  sizeSelect.addEventListener('change', () => { size = sizeSelect.value; draw(); });
  const reason = h('textarea', { class: 'p-textarea', rows: 2, maxlength: 500, id: 'kit-reprint-reason' });
  const reasonField = h('div', { class: 'p-field', hidden: !anyPrinted() },
    h('label', { class: 'p-label', for: 'kit-reprint-reason' }, t('label.reprintReason')), h('p', { class: 'p-hint' }, t('kit.reprintHint')), reason);
  const status = h('div', { 'aria-live': 'polite' });
  const printBtn = h('button', { type: 'button', class: 'p-btn p-btn--dark' }, anyPrinted() ? t('label.reprint') : t('label.print'));
  // Milestone 4: actual-size PDF (one page per label) for individual or batch download; recorded like a print.
  const pdfBtn = h('button', { type: 'button', class: 'p-btn p-btn--ghost' }, data.items.length === 1 ? t('m4.label.pdfOne') : t('m4.label.pdfBatch', { n: data.items.length }));
  pdfBtn.addEventListener('click', async () => {
    mount(status);
    if (anyPrinted() && reason.value.trim().length < 5) { mount(status, alertBox('error', t('error.REPRINT_REASON_REQUIRED'))); reason.focus(); return; }
    setBusy(pdfBtn, true);
    try {
      await apiDownload('/admin/kits/labels.pdf', { kitIds: data.items.map((k) => k.id), size, ...(anyPrinted() ? { reason: reason.value.trim() } : {}) });
      for (const k of data.items) k.prints += 1;
      reasonField.hidden = false;
      mount(status, alertBox('success', t('kit.printRecorded', { n: data.items.length })));
    } catch (err) { mount(status, alertBox('error', errorMessage(err))); }
    finally { setBusy(pdfBtn, false); }
  });
  printBtn.addEventListener('click', async () => {
    mount(status);
    if (anyPrinted() && reason.value.trim().length < 5) {
      mount(status, alertBox('error', t('error.REPRINT_REASON_REQUIRED')));
      reason.focus();
      return;
    }
    setBusy(printBtn, true);
    try {
      await api('POST', '/admin/kits/label-print', { kitIds: data.items.map((k) => k.id), size, ...(anyPrinted() ? { reason: reason.value.trim() } : {}) });
      for (const k of data.items) k.prints += 1;
      reason.value = '';
      reasonField.hidden = false;
      printBtn.dataset.label = t('label.reprint');
      mount(status, alertBox('success', t('kit.printRecorded', { n: data.items.length })));
      window.print();
    } catch (err) {
      mount(status, alertBox('error', errorMessage(err)));
    } finally {
      setBusy(printBtn, false);
    }
  });

  mount(app, h('div', { class: 'p-medium' },
    h('div', { class: 'p-noprint' },
      h('p', { class: 'p-badge p-badge--muted' }, t('admin.portal')),
      h('div', { class: 'p-mt-s' }, pageHeading(t('kit.labelsTitle'), t('kit.labelsLead', { n: data.items.length }))),
      h('p', {}, h('a', { href: pageUrl('admin-kits') }, t('kit.back')))),
    h('div', { class: 'p-stack' },
      h('section', { class: 'p-card p-stack p-noprint' },
        h('div', { class: 'p-field' }, h('label', { class: 'p-label', for: 'kit-label-size' }, t('label.sizeLabel')), h('p', { class: 'p-hint' }, t('label.sizeHint')), sizeSelect),
        reasonField, status, h('div', { class: 'p-actions' }, printBtn, pdfBtn),
        h('p', { class: 'p-small p-muted' }, t('m4.label.pdfNote')),
        h('p', { class: 'p-small p-muted' }, t('kit.labelsNote'))),
      preview)));
  focusTitle();
}
