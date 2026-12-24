import { api } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { alertBox, errorMessage, setBusy } from '../core/ui.js';
import { checkbox, control, select, textarea } from './admin-common.js';

// The reviewer reads and corrects the report's wording. Measured results stay locked in English; the server checks every text.
const FILTERS = ['needs', 'saved', 'all'];

/** `onSaved(message)` reloads the preview. Returns the element and whether there are unsaved changes. */
export function wordingEditor({ id, summary, open = false, englishLocked = false, onSaved }) {
  const entries = summary.texts.map((x) => ({ ...x, fields: {} }));
  const needs = (x) => !x.arabic;
  const saved = (x) => x.arabicSaved || Boolean(x.english);
  const changed = () => entries.flatMap((x) => Object.entries(x.fields).filter(([, f]) => f.changed()).map(([lang, f]) => ({ lang, source: x.source, text: f.value() })));
  const status = h('div', { 'aria-live': 'polite' });
  const remember = checkbox(t('rr.wording.remember'), true);
  const save = h('button', { type: 'submit', class: 'p-btn p-btn--dark' }, t('rr.wording.save'));

  function textField(x, lang) {
    const original = lang === 'en' ? x.source : x.arabic ?? '';
    const start = lang === 'en' ? x.english ?? x.source : original;
    const isSaved = lang === 'en' ? Boolean(x.english) : x.arabicSaved;
    const box = textarea({ rows: Math.min(8, Math.max(x.kind === 'label' ? 1 : 2, Math.ceil(x.source.length / 70))), dir: lang === 'en' ? 'ltr' : 'rtl', lang, maxlength: 4000 });
    box.value = start;
    let reset = false;
    box.addEventListener('input', () => { reset = false; });
    const extra = [];
    if (lang === 'ar' && !x.arabic && x.draftArabic) {
      const use = h('button', { type: 'button', class: 'p-btn p-btn--ghost p-btn--sm' }, t('rr.wording.useDraft'));
      use.addEventListener('click', () => { box.value = x.draftArabic; box.focus(); });
      extra.push(h('div', { class: 'p-stack' }, h('p', { class: 'p-small p-muted' }, t('rr.wording.draft')), h('p', { class: 'p-small', dir: 'rtl', lang: 'ar' }, x.draftArabic.replaceAll('**', '')), h('div', {}, use)));
    }
    if (isSaved) {
      const back = h('button', { type: 'button', class: 'p-btn p-btn--ghost p-btn--sm' }, t('rr.wording.reset'));
      back.addEventListener('click', () => { reset = true; box.value = lang === 'en' ? x.source : ''; });
      extra.push(h('div', {}, back));
    }
    x.fields[lang] = {
      changed: () => reset || (box.value.trim() !== start.trim() && !(lang === 'ar' && !start && !box.value.trim())),
      // Typing the laboratory's own English again is the same as going back to it.
      value: () => (reset || (lang === 'en' && box.value.trim() === x.source) ? null : box.value.trim()), box,
    };
    return h('div', { class: 'p-stack' }, control(t(lang === 'en' ? 'rr.wording.english' : 'rr.wording.arabic'), box), extra);
  }

  const cards = entries.map((x) => {
    x.el = h('li', { class: 'p-stack', dataset: { wording: x.kind } },
      h('p', { class: 'p-small' }, h('span', { class: 'p-badge p-badge--muted' }, t('rr.wording.pages', { pages: x.pages.join(', ') })), ' ',
        needs(x) ? h('span', { class: 'p-badge p-badge--warning' }, t('rr.wording.needsArabic')) : null, saved(x) ? h('span', { class: 'p-badge' }, t('rr.wording.savedBadge')) : null),
      x.english ? h('p', { class: 'p-small p-muted' }, t('rr.wording.laboratory'), ' ', h('span', { dir: 'ltr', lang: 'en' }, x.source)) : null,
      x.kind === 'text' && !englishLocked ? textField(x, 'en')
        : h('div', {}, h('p', { class: 'p-label' }, t('rr.wording.english')), h('p', { dir: 'ltr', lang: 'en' }, x.english ?? x.source), x.kind === 'result' ? h('p', { class: 'p-hint' }, t('rr.wording.resultLocked')) : null),
      textField(x, 'ar'));
    return x.el;
  });
  const none = h('p', { class: 'p-muted' }, t('rr.wording.none'));
  const count = { needs: entries.filter(needs).length, saved: entries.filter(saved).length, all: entries.length };
  const filter = select(FILTERS.map((f) => [f, t(`rr.wording.filter.${f}`, { n: count[f] })]), count.needs ? 'needs' : 'all');
  const apply = () => {
    let shown = 0;
    for (const x of entries) {
      // A text with an unsaved change is never hidden.
      const show = filter.value === 'all' || (filter.value === 'needs' ? needs(x) : saved(x)) || Object.values(x.fields).some((f) => f.changed());
      x.el.hidden = !show;
      if (show) shown += 1;
    }
    none.hidden = shown > 0;
  };
  filter.addEventListener('change', apply);
  apply();

  const form = h('form', { class: 'p-stack', novalidate: true }, h('p', { class: 'p-small p-muted' }, t('rr.wording.lead')), englishLocked ? alertBox('info', null, t('rr.wording.englishLocked')) : null,
    control(t('rr.wording.show'), filter), h('ul', { class: 'p-stack p-wording' }, cards), none,
    remember.wrap, h('p', { class: 'p-hint' }, t('rr.wording.rememberHint')), status, h('div', { class: 'p-actions' }, save));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const changes = changed();
    if (!changes.length) return mount(status, alertBox('info', t('rr.wording.nothing')));
    mount(status);
    setBusy(save, true);
    try {
      const res = await api('POST', `/admin/report-review/${id}/wording`, { changes, remember: remember.box.checked });
      await onSaved(t(res.remembered ? 'rr.wording.done' : 'rr.wording.doneOnce', { n: res.saved }));
    } catch (err) {
      setBusy(save, false);
      const source = err?.details?.source;
      mount(status, alertBox('error', errorMessage(err), source ? `“${source.slice(0, 140)}${source.length > 140 ? '…' : ''}”` : null));
      const x = entries.find((y) => y.source === source);
      if (x) { x.el.hidden = false; (Object.values(x.fields).find((f) => f.changed()) ?? x.fields.ar).box.focus(); }
    }
  });
  const el = h('details', { class: 'p-details', open }, h('summary', {}, t('rr.wording.title', { n: count.needs })), form);
  return { el, dirty: () => changed().length > 0 };
}
