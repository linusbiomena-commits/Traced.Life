import { h, icon } from './dom.js';
import { t } from './i18n.js';

// Kit ID copy and paste, for every portal page (owner request, 29 Dec 2026). Installed once by boot():
//   * copy:  a copy button beside every displayed Kit ID, and one click selects the whole ID (a double click
//            used to select only "TRC", because of the hyphens; IDs inside links could not be selected at all);
//   * paste: "KIT TRC-SA-00001", spaces, other dashes, Arabic digits or invisible direction marks around a
//            pasted Kit ID are removed. Any other pasted text (Order IDs, QR text, names) is left alone.

/** The clean Kit ID when the text is exactly one Kit ID (optionally labelled "KIT" / "Kit ID"), else null. */
export function cleanKitId(text) {
  const raw = String(text ?? '');
  if (!raw || raw.length > 100) return null;
  const s = raw
    .replace(/[\u00AD\u061C\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0))
    .trim();
  const m = /^(?:kit(?:\s*id)?\s*[:#]?\s*)?TRC\s*-\s*SA\s*-\s*(\d{5,})$/i.exec(s);
  return m ? `TRC-SA-${m[1]}` : null;
}

async function writeClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Clipboard API refused or unavailable: copy from a temporary field.
    const active = document.activeElement;
    const box = h('textarea', { class: 'visually-hidden', readonly: true, 'aria-hidden': 'true', tabindex: '-1' });
    box.value = text;
    document.body.append(box);
    box.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* reported as not copied */ }
    box.remove();
    active?.focus?.();
    return ok;
  }
}

function copyButton(kitId, live) {
  const label = t('kit.copy', { kit: kitId });
  const btn = h('button', { type: 'button', class: 'p-kitcopy', 'aria-label': label, title: label }, icon('clipboard'));
  let timer;
  btn.addEventListener('click', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const ok = await writeClipboard(kitId);
    const text = t(ok ? 'kit.copied' : 'kit.copyFailed', { kit: kitId });
    live.textContent = text;
    btn.title = text;
    btn.classList.toggle('is-done', ok);
    btn.replaceChildren(icon(ok ? 'check' : 'info'));
    clearTimeout(timer);
    timer = setTimeout(() => {
      btn.classList.remove('is-done');
      btn.title = label;
      btn.replaceChildren(icon('clipboard'));
      live.textContent = '';
    }, 2000);
  });
  return btn;
}

const SHOWN = '.p-ltr, [dir="ltr"]';

function decorate(el, live) {
  if (el.childElementCount || el.matches('input, textarea, select, option, label')) return;
  const kitId = cleanKitId(el.textContent);
  if (!kitId) return;
  el.classList.add('p-kitid-text');
  if (el.closest('h1, h2, h3')) return; // page titles: selectable; the button is on the Kit ID line below
  const link = el.closest('a, button, summary, label');
  if (!link) return void el.append(copyButton(kitId, live));
  link.draggable = false; // dragging over the text selects it instead of dragging the link
  if (!link.nextElementSibling?.classList.contains('p-kitcopy')) link.after(copyButton(kitId, live));
}

export function installKitIdCopyPaste(root = document.body) {
  const live = h('div', { class: 'visually-hidden', role: 'status' });
  root.append(live);
  const scan = (node) => {
    if (node.nodeType !== 1) return;
    if (node.matches(SHOWN)) decorate(node, live);
    node.querySelectorAll(SHOWN).forEach((el) => decorate(el, live));
  };
  scan(root);
  new MutationObserver((changes) => {
    for (const c of changes) {
      if (c.target.isConnected && c.target.matches(SHOWN)) decorate(c.target, live);
      c.addedNodes.forEach((n) => { if (n.isConnected) scan(n); });
    }
  }).observe(root, { childList: true, subtree: true });

  document.addEventListener('paste', (e) => {
    const el = e.target;
    if (!(el instanceof HTMLInputElement) || !['text', 'search'].includes(el.type) || el.readOnly || el.disabled) return;
    const raw = e.clipboardData?.getData('text/plain');
    const kitId = cleanKitId(raw);
    if (!kitId || kitId === raw) return; // already clean, or not a Kit ID: normal paste
    e.preventDefault();
    if (!document.execCommand('insertText', false, kitId)) { // keeps undo; fires the input event
      el.setRangeText(kitId, el.selectionStart, el.selectionEnd, 'end');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
}
