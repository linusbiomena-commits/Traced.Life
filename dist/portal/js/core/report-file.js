import { api, ApiError } from './api.js';

// Phase 9 Milestone 5: opening a report PDF without any public or permanent URL. The authenticated API returns the
// file in parts (each under the hosting response limit); the browser joins them, checks the SHA-256 the server
// states, and hands the PDF to the browser's own viewer as a short-lived object URL that is revoked after use.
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

/**
 * Opens the PDF in a new tab. The tab is opened synchronously on the click (so pop-up blockers allow it) and
 * receives the object URL when the file is ready. Returns false if the browser refused to open a tab.
 */
export function openReportTab() {
  const w = window.open('about:blank', '_blank');
  return {
    ok: Boolean(w),
    show(blob) {
      const url = URL.createObjectURL(blob);
      if (w && !w.closed) w.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
      return url;
    },
    close() { if (w && !w.closed) w.close(); },
  };
}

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

/** Wires a View button and an optional Download button to one report path (purpose=view / purpose=download). */
export function reportButtons({ h, t, path, canDownload = true, onError }) {
  const view = h('button', { type: 'button', class: 'p-btn p-btn--dark' }, t('rep.view'));
  const download = canDownload ? h('button', { type: 'button', class: 'p-btn p-btn--ghost' }, t('rep.download')) : null;
  const note = h('span', { class: 'p-small p-muted', 'aria-live': 'polite' });
  const busy = (b, on) => { b.disabled = on; b.setAttribute('aria-busy', on ? 'true' : 'false'); };
  view.addEventListener('click', async () => {
    const tab = openReportTab();
    busy(view, true);
    try {
      const { blob } = await fetchReportFile(`${path}${path.includes('?') ? '&' : '?'}purpose=view`, (i, n) => { note.textContent = n > 1 ? t('rep.loadingParts', { i, n }) : t('rep.loading'); });
      if (tab.ok) tab.show(blob);
      else {
        const url = URL.createObjectURL(blob);
        note.replaceChildren(h('a', { href: url, target: '_blank', rel: 'noopener' }, t('rep.openHere')));
        setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
        return;
      }
      note.textContent = '';
    } catch (err) {
      tab.close();
      note.textContent = '';
      onError?.(err);
    } finally {
      busy(view, false);
    }
  });
  download?.addEventListener('click', async () => {
    busy(download, true);
    try {
      const { blob, fileName } = await fetchReportFile(`${path}${path.includes('?') ? '&' : '?'}purpose=download`, (i, n) => { note.textContent = n > 1 ? t('rep.loadingParts', { i, n }) : t('rep.loading'); });
      saveReport(blob, fileName);
      note.textContent = '';
    } catch (err) {
      note.textContent = '';
      onError?.(err);
    } finally {
      busy(download, false);
    }
  });
  return h('div', { class: 'p-actions' }, view, download, note);
}
