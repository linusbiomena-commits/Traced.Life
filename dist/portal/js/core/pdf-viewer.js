// Shared in-page PDF viewer for every report-viewing screen (Report Management, Physician Review, My Reports).
// Uses the bundled pdf.js (dist/portal/vendor/pdfjs, Apache-2.0) from this origin, so it works the same in Edge and
// Chrome whatever the browser's own PDF settings or pop-up rules are, and needs no change to the security headers:
// the file bytes are passed in memory (no blob: URL, no new tab), scripts and the worker load from 'self', and
// eval is disabled. The authenticated part download, integrity check and audit stay in report-file.js.

let lib = null;
async function pdfjs() {
  if (!lib) {
    lib = await import('../../vendor/pdfjs/pdf.min.mjs');
    lib.GlobalWorkerOptions.workerSrc = new URL('../../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  }
  return lib;
}

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

/**
 * Opens a modal viewer. `load(onProgress)` resolves to { blob }; `onDownload` (optional) is shown as a Download button
 * only when the caller's role may download. Returns { close }.
 */
export function openPdfViewer({ h, t, title, load, onDownload }) {
  const opener = document.activeElement;
  const titleId = `pdfv-${Math.random().toString(36).slice(2, 8)}`;
  const status = h('div', { class: 'p-pdfv__status', role: 'status', 'aria-live': 'polite' }, t('rep.viewer.loading'));
  const canvas = h('canvas', { class: 'p-pdfv__canvas', role: 'img' });
  const stage = h('div', { class: 'p-pdfv__stage', dir: 'ltr', tabindex: '0' }, canvas);
  const pageLabel = h('span', { class: 'p-pdfv__page', 'aria-live': 'polite' });
  const btn = (label, cls = 'p-btn p-btn--ghost p-btn--sm') => h('button', { type: 'button', class: cls }, label);
  const prev = btn(t('rep.viewer.prev'));
  const next = btn(t('rep.viewer.next'));
  const zoomOut = btn('−');
  zoomOut.setAttribute('aria-label', t('rep.viewer.zoomOut'));
  const zoomIn = btn('+');
  zoomIn.setAttribute('aria-label', t('rep.viewer.zoomIn'));
  const zoomLabel = h('span', { class: 'p-pdfv__zoom', dir: 'ltr' });
  const fit = btn(t('rep.viewer.fit'));
  const download = onDownload ? btn(t('rep.download')) : null;
  const close = btn(t('rep.viewer.close'), 'p-btn p-btn--dark p-btn--sm');
  const tools = h('div', { class: 'p-pdfv__tools', role: 'toolbar', 'aria-label': t('rep.viewer.tools') },
    h('div', { class: 'p-pdfv__group' }, prev, pageLabel, next),
    h('div', { class: 'p-pdfv__group' }, zoomOut, zoomLabel, zoomIn, fit),
    download ? h('div', { class: 'p-pdfv__group' }, download) : null);
  const dialog = h('dialog', { class: 'p-pdfv', 'aria-labelledby': titleId },
    h('div', { class: 'p-pdfv__head' }, h('h2', { class: 'p-h3', id: titleId }, title || t('rep.viewer.title')), close),
    tools, status, stage);
  document.body.append(dialog);

  let doc = null;
  let page = 1;
  let zoom = null; // null = fit to width
  let task = null;
  let closed = false;
  const setDisabled = (on) => { for (const b of [prev, next, zoomOut, zoomIn, fit, download]) if (b) b.disabled = on; };
  setDisabled(true);

  async function render() {
    if (!doc || closed) return;
    const p = await doc.getPage(page);
    const base = p.getViewport({ scale: 1 });
    const fitScale = Math.max(0.25, (stage.clientWidth - 24) / base.width);
    const scale = zoom ?? fitScale;
    const ratio = window.devicePixelRatio || 1;
    const vp = p.getViewport({ scale: scale * ratio });
    task?.cancel();
    canvas.width = Math.floor(vp.width);
    canvas.height = Math.floor(vp.height);
    canvas.style.width = `${Math.floor(vp.width / ratio)}px`;
    canvas.style.height = `${Math.floor(vp.height / ratio)}px`;
    canvas.setAttribute('aria-label', t('rep.viewer.pageImage', { i: page, n: doc.numPages }));
    task = p.render({ canvasContext: canvas.getContext('2d'), viewport: vp });
    try { await task.promise; } catch (err) { if (err?.name !== 'RenderingCancelledException') throw err; }
    pageLabel.textContent = t('rep.viewer.page', { i: page, n: doc.numPages });
    zoomLabel.textContent = `${Math.round(scale * 100)}%`;
    prev.disabled = page <= 1;
    next.disabled = page >= doc.numPages;
  }
  const go = (n) => { if (doc && n >= 1 && n <= doc.numPages && n !== page) { page = n; stage.scrollTop = 0; render().catch(fail); } };
  const currentScale = () => zoom ?? (Number.parseInt(zoomLabel.textContent, 10) / 100 || 1);
  function setZoom(dir) {
    const cur = currentScale();
    zoom = dir > 0 ? (ZOOMS.find((z) => z > cur + 0.01) ?? ZOOMS.at(-1)) : ([...ZOOMS].reverse().find((z) => z < cur - 0.01) ?? ZOOMS[0]);
    render().catch(fail);
  }
  function fail(err) {
    if (closed) return;
    status.hidden = false;
    status.className = 'p-alert p-alert--error p-pdfv__status';
    status.textContent = err?.code && err.code !== 'UNKNOWN' && err.message ? err.message : t('rep.viewer.error');
    setDisabled(true);
    close.disabled = false;
  }
  function shut() {
    if (closed) return;
    closed = true;
    task?.cancel();
    doc?.destroy();
    doc = null;
    canvas.width = 0;
    canvas.height = 0;
    if (dialog.open) dialog.close();
    dialog.remove();
    if (opener && typeof opener.focus === 'function') opener.focus();
  }

  prev.addEventListener('click', () => go(page - 1));
  next.addEventListener('click', () => go(page + 1));
  zoomIn.addEventListener('click', () => setZoom(1));
  zoomOut.addEventListener('click', () => setZoom(-1));
  fit.addEventListener('click', () => { zoom = null; render().catch(fail); });
  download?.addEventListener('click', () => onDownload());
  close.addEventListener('click', shut);
  dialog.addEventListener('close', shut);
  dialog.addEventListener('keydown', (e) => {
    if (e.key === 'PageDown') { e.preventDefault(); go(page + 1); }
    if (e.key === 'PageUp') { e.preventDefault(); go(page - 1); }
  });
  let resizeTimer;
  const onResize = () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (zoom === null) render().catch(fail); }, 150); };
  window.addEventListener('resize', onResize);
  dialog.addEventListener('close', () => window.removeEventListener('resize', onResize));

  dialog.showModal();
  close.focus();

  (async () => {
    try {
      const [{ blob }, pdf] = await Promise.all([
        load((i, n) => { status.textContent = n > 1 ? t('rep.loadingParts', { i, n }) : t('rep.viewer.loading'); }),
        pdfjs(),
      ]);
      if (closed) return;
      status.textContent = t('rep.viewer.rendering');
      doc = await pdf.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false, enableXfa: false, useSystemFonts: true, disableAutoFetch: true }).promise;
      if (closed) { doc.destroy(); return; }
      setDisabled(false);
      await render();
      status.hidden = true;
      stage.focus();
    } catch (err) {
      fail(err);
    }
  })();

  return { close: shut };
}
