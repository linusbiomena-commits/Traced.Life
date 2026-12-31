import { api } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { alertBox, errorMessage, setBusy } from '../core/ui.js';
import { checkbox } from './admin-common.js';

// The reviewer corrects the report's wording on the report page itself, inside the PDF viewer (core/pdf-viewer.js).
// The server says where each text stands (regions); this lays an editable box over it. Measured results stay locked in
// English, and the server checks every text. Bold words are shown bold and saved as **words**.
const PAD = 4;

function show(el, text) {
  mount(el, text.split('**').map((s, i) => (s && i % 2 ? h('b', {}, s) : s)));
}
function read(el) {
  let out = '';
  const walk = (node, bold) => {
    for (const n of node.childNodes) {
      if (n.nodeType === Node.TEXT_NODE) out += bold && n.data.trim() ? `**${n.data}**` : n.data;
      else if (n.nodeName === 'BR') out += ' ';
      else walk(n, bold || n.nodeName === 'B' || n.nodeName === 'STRONG');
    }
  };
  walk(el, false);
  return out.replaceAll('****', '').replace(/\s+/g, ' ').trim();
}
const tidy = (s) => s.replace(/\s+/g, ' ').trim();

/** `onSaved(message)` prepares the report again and resolves to its new summary. The result is the viewer's `edit` option. */
export function pageEditor({ id, summary, englishLocked = false, onSaved }) {
  const edits = new Map(); // "ar|laboratory sentence" → new text, or null = back to the original
  let viewer = null;
  let current = [];
  let wanted = null; // the text to open once its page is drawn
  const keyOf = (x, lang) => `${lang}|${x.source}`;
  const saved = (x, lang) => (lang === 'en' ? x.english : x.arabicSaved ? x.arabic : null);
  const start = (x, lang) => tidy((lang === 'en' ? x.english ?? x.source : x.arabic) ?? '');
  const locked = (x, lang) => lang === 'en' && (englishLocked || x.kind !== 'text');
  const missing = () => summary.texts.filter((x) => !x.arabic && !edits.get(keyOf(x, 'ar')));

  const status = h('div', { class: 'p-pdfe__status', 'aria-live': 'polite' });
  const say = (...what) => mount(status, ...what);
  const button = (label, cls, onClick) => { const b = h('button', { type: 'button', class: `p-btn p-btn--sm ${cls}` }, label); b.addEventListener('click', onClick); return b; };
  const arabicPages = button(t('rr.wording.toArabic'), 'p-btn--ghost', () => viewer.go(Math.min(...summary.regions.filter((r) => r.lang === 'ar').map((r) => r.page))));
  const next = button('', 'p-btn--ghost', () => {
    const at = viewer.page();
    const places = summary.regions.filter((r) => r.lang === 'ar').flatMap((r) => r.units.filter((u) => missing().includes(summary.texts[u])).map((u) => ({ page: r.page, unit: u })));
    const here = document.activeElement?.dataset?.unit;
    const i = places.findIndex((p) => p.page === at && String(p.unit) === here);
    const p = i >= 0 ? places[(i + 1) % places.length] : places.find((q) => q.page >= at) ?? places[0];
    if (p) reveal(p.page, p.unit, 'ar');
  });
  const undo = button(t('rr.wording.undo'), 'p-btn--ghost', () => { edits.clear(); say(); viewer.repaint(); refresh(); });
  const save = button(t('rr.wording.save'), 'p-btn--dark', () => void submit());
  const remember = checkbox(t('rr.wording.remember'), true);
  remember.wrap.title = t('rr.wording.rememberHint');
  const bar = h('div', { class: 'p-pdfe' },
    h('p', { class: 'p-small' }, t('rr.wording.lead'), englishLocked ? ` ${t('rr.wording.englishLocked')}` : ''),
    h('div', { class: 'p-pdfe__row' }, arabicPages, next, remember.wrap, undo, save), status);

  function refresh() {
    const n = missing().length;
    next.textContent = t('rr.wording.next', { n });
    next.hidden = !n;
    arabicPages.hidden = !summary.arabic;
    undo.hidden = !edits.size;
    save.disabled = !edits.size;
    save.textContent = edits.size ? t('rr.wording.saveN', { n: edits.size }) : t('rr.wording.save');
  }

  function set(x, lang, text) {
    const k = keyOf(x, lang);
    if (text === start(x, lang)) edits.delete(k);
    // Typing the laboratory's own English again is the same as going back to it.
    else edits.set(k, lang === 'en' && text === tidy(x.source) ? null : text);
    refresh();
  }

  /** One text of a region: editable, or locked with the reason. */
  function unitBox(region, index, box) {
    const x = summary.texts[index];
    const { lang } = region;
    const k = keyOf(x, lang);
    const el = h('div', { class: `p-pdfe__text${x.kind === 'result' && region.units.length > 1 ? ' is-result' : ''}`, dir: lang === 'en' ? 'ltr' : 'rtl', lang, dataset: { unit: index, wording: x.kind } });
    if (locked(x, lang)) {
      el.classList.add('is-locked');
      el.addEventListener('click', () => say(alertBox('info', null, t(englishLocked ? 'rr.wording.englishLocked' : x.kind === 'result' ? 'rr.wording.resultLocked' : 'rr.wording.labelLocked'))));
      show(el, start(x, lang));
      return [el];
    }
    el.setAttribute('contenteditable', 'true');
    el.setAttribute('role', 'textbox');
    el.setAttribute('aria-multiline', 'true');
    el.setAttribute('aria-label', `${t(lang === 'en' ? 'rr.wording.english' : 'rr.wording.arabic')}: ${x.source.slice(0, 120)}`);
    el.dataset.placeholder = t('rr.wording.placeholder');
    const paint = () => {
      const v = edits.has(k) ? edits.get(k) ?? (lang === 'en' ? x.source : '') : start(x, lang);
      show(el, v);
    };
    const mark = () => box.classList.toggle('is-changed', region.units.some((u) => edits.has(keyOf(summary.texts[u], lang))));
    paint();
    el.addEventListener('input', () => { set(x, lang, read(el)); mark(); });
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
    el.addEventListener('drop', (e) => e.preventDefault());
    el.addEventListener('paste', (e) => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain').replace(/\s+/g, ' ')); });
    const tools = [];
    const tool = (label, act) => tools.push(button(label, 'p-btn--ghost', () => { act(); paint(); mark(); el.focus(); }));
    if (lang === 'ar' && !x.arabic && x.draftArabic) tool(t('rr.wording.useDraft'), () => set(x, lang, tidy(x.draftArabic)));
    if (saved(x, lang)) tool(t('rr.wording.reset'), () => { edits.set(k, null); refresh(); });
    if (lang === 'ar' && !x.arabic) box.classList.add('needs-arabic');
    mark();
    return [el, tools.length ? h('div', { class: 'p-pdfe__tools', dir: document.documentElement.dir }, tools) : null];
  }

  function reveal(page, unit, lang) {
    wanted = { page, unit, lang };
    if (viewer.page() === page) focusWanted();
    else viewer.go(page);
  }
  function focusWanted() {
    if (!wanted || wanted.page !== viewer.page()) return;
    const el = current.find((b) => b.lang === wanted.lang && b.units.includes(wanted.unit))?.el.querySelector(`[data-unit="${wanted.unit}"]`);
    if (!el) return; // the page is still loading; paint() comes back here
    wanted = null;
    el.scrollIntoView({ block: 'center' });
    el.focus();
  }

  async function submit() {
    const changes = [...edits].map(([k, text]) => ({ lang: k.slice(0, 2), source: k.slice(3), text }));
    if (!changes.length) return;
    setBusy(save, true);
    say(h('p', { class: 'p-small' }, t('rr.wording.saving')));
    try {
      const res = await api('POST', `/admin/report-review/${id}/wording`, { changes, remember: remember.box.checked });
      edits.clear();
      const message = t(res.remembered ? 'rr.wording.done' : 'rr.wording.doneOnce', { n: res.saved });
      summary = await onSaved(message) ?? summary;
      await viewer.reload();
      say(alertBox('success', message));
    } catch (err) {
      const source = err?.details?.source;
      say(alertBox('error', errorMessage(err), source ? `“${source.slice(0, 140)}${source.length > 140 ? '…' : ''}”` : null));
      const c = changes.find((x) => x.source === source);
      const unit = summary.texts.findIndex((x) => x.source === source);
      const r = c && (summary.regions.find((y) => y.page === viewer.page() && y.lang === c.lang && y.units.includes(unit)) ?? summary.regions.find((y) => y.lang === c.lang && y.units.includes(unit)));
      if (r) reveal(r.page, unit, r.lang);
    } finally {
      setBusy(save, false);
      refresh();
    }
  }

  refresh();
  return {
    bar,
    attach(v) { viewer = v; current = []; wanted = null; say(); refresh(); },
    /** Called after each drawing of a page: `place(region)` gives its position on the screen. */
    paint({ layer, page, scale, place }) {
      current = summary.regions.filter((r) => r.page === page).map((r) => {
        const el = h('div', { class: `p-pdfe__box p-pdfe__box--${r.block ? 'block' : 'line'}` });
        const p = place(r);
        el.style.left = `${p.left - PAD}px`;
        el.style.top = `${p.top - PAD}px`;
        el.style[r.block ? 'width' : 'minWidth'] = `${Math.max(24, p.width) + 2 * PAD}px`;
        el.style.minHeight = `${p.height + 2 * PAD}px`;
        el.style.fontSize = `${Math.max(9, r.size * scale)}px`;
        el.append(...r.units.flatMap((u) => unitBox(r, u, el)).filter(Boolean));
        return { ...r, el };
      });
      mount(layer, current.map((b) => b.el));
      focusWanted();
    },
    /** True when the viewer may close; otherwise asks here first. */
    mayClose(close) {
      if (!edits.size) return true;
      say(alertBox('warning', null, t('rr.wording.unsaved')), button(t('rr.wording.closeAnyway'), 'p-btn--ghost', () => { edits.clear(); close(); }));
      save.focus();
      return false;
    },
  };
}
