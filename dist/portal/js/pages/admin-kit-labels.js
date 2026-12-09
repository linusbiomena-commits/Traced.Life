import { api, apiDownload } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { pageUrl } from '../core/paths.js';
import { alertBox, errorMessage, focusTitle, pageHeading, setBusy } from '../core/ui.js';

// Phase 9 Package 2B: permanent kit labels (one kit or a whole batch). Content: "KIT", the Kit ID, the
// kit's permanent QR and "TRACED MENA". Nothing personal. Printing uses the browser's print dialog
// ("Save as PDF" downloads them); every print is recorded and reprints need a reason. A reprint never
// changes the Kit ID or the QR. Physical printer compatibility is not claimed until tested.
// 7 Dec 2026: on the 45 × 25 mm label the administrator can choose a QR layout (22.6 mm original, 18 / 15 / 12 mm,
// flag A / B) and a printer resolution (exact, 203 or 300 DPI) for physical testing. The preview is the server's
// label SVG (same geometry as the PDF). "Original" + "Exact" keeps the existing layout and stays the default.
// 9 Dec 2026: 8 mm and 6 mm wrap-around layouts (QR and Kit ID three times round the 15 mm tube).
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
  let layout = 'original';
  let resolution = 'exact';
  const layoutSizes = data.layoutSizes || [];
  const hasLayouts = () => layoutSizes.includes(size) && Array.isArray(data.layouts);
  const isDefault = () => !hasLayouts() || (layout === 'original' && resolution === 'exact');
  const layoutParams = () => (isDefault() ? {} : { layout, resolution });
  const preview = h('div', { class: 'p-slabel-preview p-kitlabels' });
  const svgLabel = (k) => h('div', { class: `p-slabel p-slabel--${size} p-slabel--svg`, dir: 'ltr', lang: 'en' },
    h('img', { class: 'p-slabel__svg', src: `/api/v1/admin/kits/${k.id}/label.svg?${new URLSearchParams({ size, layout, resolution })}`, alt: t('kit.qrAlt', { id: k.kitId }) }));
  const draw = () => mount(preview, data.items.map((k) => (!isDefault() ? svgLabel(k) : h('div', { class: `p-slabel p-slabel--${size}`, dir: 'ltr', lang: 'en' },
    h('img', { class: 'p-slabel__qr', src: `/api/v1/admin/kits/${k.id}/qr.svg`, alt: t('kit.qrAlt', { id: k.kitId }) }),
    h('div', { class: 'p-slabel__text' },
      h('p', { class: 'p-slabel__kit' }, 'KIT'),
      h('p', { class: 'p-kitid' }, k.kitId),
      h('p', { class: 'p-slabel__brand' }, 'TRACED MENA'))))));
  draw();
  const anyPrinted = () => data.items.some((k) => k.prints > 0);
  const sizeSelect = h('select', { class: 'p-select', id: 'kit-label-size' }, data.sizes.map((s) => h('option', { value: s, selected: s === size || undefined }, t('label.size', { size: s.replace('x', ' × ') }) + (s === '45x25' ? ` · ${t('m4.label.trial')}` : ''))));
  const fmt = (n, d = 1) => String(Number(Number(n).toFixed(d))); // 18 → "18", 16.89 → "16.9"
  const layoutSelect = h('select', { class: 'p-select', id: 'kit-label-layout' }, (data.layouts || []).map((l) => h('option', { value: l.id, selected: l.id === layout || undefined }, t(`qrl.layout.${l.id}`))));
  const resSelect = h('select', { class: 'p-select', id: 'kit-label-resolution' }, (data.resolutions || []).map((r) => h('option', { value: r, selected: r === resolution || undefined }, t(`qrl.res.${r}`))));
  const geometry = h('p', { class: 'p-hint p-qrl-geometry', 'aria-live': 'polite', id: 'kit-label-geometry' });
  const flagHint = h('p', { class: 'p-hint' });
  const wrapHint = h('p', { class: 'p-hint', id: 'kit-label-wrap-hint' });
  const testNote = h('p', { class: 'p-small p-muted' }, t('qrl.testNote'));
  const layoutFields = h('div', { class: 'p-stack' },
    h('div', { class: 'p-field' }, h('label', { class: 'p-label', for: 'kit-label-layout' }, t('qrl.layoutLabel')), h('p', { class: 'p-hint' }, t('qrl.layoutHint')), layoutSelect),
    h('div', { class: 'p-field' }, h('label', { class: 'p-label', for: 'kit-label-resolution' }, t('qrl.resLabel')), h('p', { class: 'p-hint' }, t('qrl.resHint')), resSelect),
    geometry, flagHint, wrapHint, testNote);
  const describe = () => {
    layoutFields.hidden = !hasLayouts();
    if (!hasLayouts()) return;
    const l = data.layouts.find((x) => x.id === layout);
    const g = l && l.resolutions[resolution];
    if (!g) { mount(geometry); return; }
    if (resolution === 'exact') mount(geometry, t('qrl.actualExact', { mm: fmt(g.drawnMm), mod: Number(g.moduleMm).toFixed(3) }));
    else if (Math.abs(g.drawnMm - l.nominalMm) < 0.05) mount(geometry, t('qrl.actualSame', { mm: fmt(g.drawnMm), dots: g.dotsPerModule, dpi: resolution }));
    else mount(geometry, h('strong', {}, t('qrl.actualDiffers', { mm: fmt(g.drawnMm), nominal: fmt(l.nominalMm), dots: g.dotsPerModule, dpi: resolution })));
    flagHint.hidden = !l.flag;
    if (l.flag) mount(flagHint, t('qrl.flagHint', { tube: fmt(l.tubePanelMm), panel: fmt(l.flagPanelMm) }));
    wrapHint.hidden = !l.wrap;
    if (l.wrap) mount(wrapHint, t('qrl.wrapHint', { copies: l.copies }));
    testNote.hidden = isDefault();
  };
  describe();
  sizeSelect.addEventListener('change', () => { size = sizeSelect.value; describe(); draw(); });
  layoutSelect.addEventListener('change', () => { layout = layoutSelect.value; describe(); draw(); });
  resSelect.addEventListener('change', () => { resolution = resSelect.value; describe(); draw(); });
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
      await apiDownload('/admin/kits/labels.pdf', { kitIds: data.items.map((k) => k.id), size, ...layoutParams(), ...(anyPrinted() ? { reason: reason.value.trim() } : {}) });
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
      await api('POST', '/admin/kits/label-print', { kitIds: data.items.map((k) => k.id), size, ...layoutParams(), ...(anyPrinted() ? { reason: reason.value.trim() } : {}) });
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
        layoutFields,
        reasonField, status, h('div', { class: 'p-actions' }, printBtn, pdfBtn),
        h('p', { class: 'p-small p-muted' }, t('m4.label.pdfNote')),
        h('p', { class: 'p-small p-muted' }, t('kit.labelsNote'))),
      preview)));
  focusTitle();
}
