import { api, ApiError } from './api.js';
import { openPdfViewer } from './pdf-viewer.js';

// Phase 9 Milestone 5: opening a report PDF without any public or permanent URL. The authenticated API returns the
// file in parts (each under the hosting response limit); the browser joins them, checks the SHA-256 the server
// states, and shows it in the shared in-page viewer (core/pdf-viewer.js, bundled pdf.js). Downloads use a short-lived
// object URL that is revoked after use.
// Nothing is written to localStorage, IndexedDB or the HTTP cache (API responses are no-store).

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
function fromBase64(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Fetches every part of `path` (an API path without ?part) and returns { blob, fileName }. */
export async function fetchReportFile(path, onProgress) {
  const sep = path.includes('?') ? '&' : '?';
  const first = await api('GET', `${path}${sep}part=0`);
  const parts = [fromBase64(first.data)];
  onProgress?.(1, first.partCount);
  for (let i = 1; i < first.partCount; i++) {
    const p = await api('GET', `${path}${sep}part=${i}`);
    parts.push(fromBase64(p.data));
    onProgress?.(i + 1, first.partCount);
  }
  const blob = new Blob(parts, { type: 'application/pdf' });
  if (blob.size !== first.sizeBytes || hex(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())) !== first.sha256) {
    throw new ApiError(0, 'REPORT_INTEGRITY', 'The report did not arrive intact. Please try again.');
  }
  return { blob, fileName: first.fileName };
}

const REVOKE_AFTER_MS = 120_000;

export function saveReport(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName || 'TRACED-report.pdf';
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
}

/** Wires a View button and an optional Download button to one report path (purpose=view / purpose=download). `edit`: see pdf-viewer.js. */
export function reportButtons({ h, t, path, canDownload = true, onError, title, edit, viewLabel }) {
  const view = h('button', { type: 'button', class: 'p-btn p-btn--dark' }, viewLabel ?? t('rep.view'));
  const download = canDownload ? h('button', { type: 'button', class: 'p-btn p-btn--ghost' }, t('rep.download')) : null;
  const note = h('span', { class: 'p-small p-muted', 'aria-live': 'polite' });
  const busy = (b, on) => { b.disabled = on; b.setAttribute('aria-busy', on ? 'true' : 'false'); };
  const fetchFor = (purpose, onProgress) => fetchReportFile(`${path}${path.includes('?') ? '&' : '?'}purpose=${purpose}`, onProgress);
  async function doDownload() {
    if (!download) return;
    busy(download, true);
    try {
      const { blob, fileName } = await fetchFor('download', (i, n) => { note.textContent = n > 1 ? t('rep.loadingParts', { i, n }) : t('rep.loading'); });
      saveReport(blob, fileName);
      note.textContent = '';
    } catch (err) {
      note.textContent = '';
      onError?.(err);
    } finally {
      busy(download, false);
    }
  }
  // View: in-page viewer (no new tab, so pop-up blockers and browser PDF settings do not matter).
  view.addEventListener('click', () => {
    openPdfViewer({ h, t, title, load: (onProgress) => fetchFor('view', onProgress), onDownload: download ? doDownload : undefined, edit });
  });
  download?.addEventListener('click', doDownload);
  return h('div', { class: 'p-actions' }, view, download, note);
}
