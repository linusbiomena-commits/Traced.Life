// The reviewer's own corrections to the report wording (owner instruction, 24 Dec 2026).
// A laboratory text block is split into units: normally the whole block; an element card is split into its description and
// each "Your … levels …" sentence, so a corrected description is reused although every patient's result differs.
// A correction applies only where the laboratory's sentence is exactly the same. Nothing is generated or guessed here.
import { ELEMENTS, PATTERN_COUNT, alignFor, arabicFor, arabicPart, key, levelSentence, normalise, patternOf } from './arabic.mjs';

export { key, normalise };
const LEVEL = /\b(LOW|MEDIUM|HIGH|ELEVATED)\b/;
const words = (s) => s.split(/\s+/).filter((w) => /[A-Za-z]{2}/.test(w)).length;

/** @returns {{ text: string, result: boolean }[]} */
export function unitsOf(raw) {
  const text = normalise(raw);
  const at = text.search(/Your [a-z]+ levels (?:were|are|fluctuated) /);
  if (at < 0 || !ELEMENTS[/^Your ([a-z]+) /.exec(text.slice(at))[1]]) return [{ text, result: isResult(text) }];
  const before = text.slice(0, at).trim();
  return [...(before ? [{ text: before, result: false }] : []), ...text.slice(at).split(/(?<=\.) (?=Your )/).map((s) => ({ text: s.trim(), result: true }))];
}
/** Statements about this patient's measurements: their English is the laboratory's result and is never reworded. */
function isResult(text) {
  return LEVEL.test(text) || /^Your (?:[a-z]+ levels|hair levels|levels? of|average)\b|^The levels of |\b(?:were|was|measured) (?:not elevated|within the typical|higher than typical|identified as)/.test(text);
}
/** 'result' (English locked), 'label' (short text, English locked) or 'text'. */
export function kindOf(unit, align) {
  if (unit.result) return 'result';
  return align === 'p' || (!align && words(unit.text) >= 5) ? 'text' : 'label';
}

/** Lookup built from saved corrections: [{ lang, source, text }]. */
export function buildLearned(rows) {
  const learned = { en: new Map(), ar: new Map(), levels: false, patterns: new Set(), maxKey: 0 };
  for (const r of rows) {
    const k = key(normalise(r.source));
    learned[r.lang].set(k, r.text);
    learned.maxKey = Math.max(learned.maxKey, k.length);
    if (r.lang !== 'ar' || r.scope === 'this_report') continue;
    // A draft sentence accepted word for word approves its form: the same sentence with another element or number of days.
    const src = normalise(r.source);
    if (!levelSentence(src, false) && levelSentence(src, true) === r.text) learned.levels = true;
    for (let i = 0; i < PATTERN_COUNT; i++) if (patternOf(src, i) === r.text) learned.patterns.add(i);
  }
  return learned;
}

const boldAll = (s) => (s.includes('**') ? s : `**${s}**`);
/** Arabic of one unit: { ar, from: 'saved' | 'approved' | 'draft' } or null. */
export function unitArabic(unit, learned, pending) {
  const saved = learned.ar.get(key(unit.text));
  if (saved != null) return { ar: saved, from: 'saved' };
  const ar = arabicPart(unit.text, { pending, levels: learned.levels, patterns: learned.patterns });
  return ar ? { ar, from: 'approved' } : null;
}

/** Arabic for a laboratory block with the reviewer's corrections; null when any part of it has no Arabic yet. */
export function resolveArabic(raw, learned, pending) {
  const base = arabicFor(raw, pending);
  const units = unitsOf(raw);
  const touched = units.some((u) => learned.ar.has(key(u.text)));
  if (base && !touched) return base;
  if (!touched) {
    // Without a correction, a card is only translated as a whole (never its result sentence alone).
    const pattern = [...learned.patterns].map((i) => patternOf(normalise(raw), i)).find(Boolean);
    if (pattern) return { ar: pattern, align: 'p' };
    if (units.length === 1 || units[0].result) return null;
  }
  const parts = units.map((u) => unitArabic(u, learned, pending));
  if (parts.some((p) => !p)) return null;
  if (units.length === 1) return { ar: parts[0].ar, align: alignFor(units[0].text) ?? base?.align ?? (words(units[0].text) >= 5 ? 'p' : 'l') };
  return { ar: units.map((u, i) => (u.result ? boldAll(parts[i].ar) : parts[i].ar)).join(' '), align: 'p' };
}

/** English for a block when the reviewer corrected any part of it, else null. */
export function resolveEnglish(raw, learned) {
  const units = unitsOf(raw);
  if (!units.some((u) => learned.en.has(key(u.text)))) return null;
  return units.map((u) => { const s = learned.en.get(key(u.text)) ?? u.text; return u.result && units.length > 1 ? boldAll(s) : s; }).join(' ');
}

/** The editable texts of a block for the reviewer's page. */
export function describeUnits(raw, hit, learned, pending) {
  return unitsOf(raw).map((u) => {
    const now = unitArabic(u, learned, pending);
    const draft = now ? null : arabicPart(u.text, { pending: true });
    return { source: u.text, kind: kindOf(u, hit?.align ?? alignFor(u.text)), arabic: now?.ar ?? null, arabicSaved: now?.from === 'saved', draftArabic: draft,
      english: learned.en.get(key(u.text)) ?? null };
  });
}

const latinDigits = (s) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660));
// One and two are written as words in Arabic, so they are not compared.
const numbers = (s) => (latinDigits(s).match(/\d+(?:[.,]\d+)?/g) ?? []).filter((n) => n !== '1' && n !== '2').sort().join(' ');
const ROOTS = { LOW: 'منخفض', MEDIUM: 'متوسط', HIGH: 'مرتفع', ELEVATED: 'مرتفع' };

/**
 * Why a correction cannot be saved, or null. A correction improves wording; it must never change a measured result:
 * the English of a result is locked, and its Arabic keeps the same numbers, levels and elements.
 */
export function wordingProblem(unit, lang, text) {
  if (lang === 'en') {
    if (unit.kind !== 'text') return 'RESULT_TEXT_LOCKED';
    if (!/[A-Za-z]/.test(text)) return 'WORDING_WRONG_LANGUAGE';
  } else if (!/[\u0621-\u064a]/.test(text)) return 'WORDING_WRONG_LANGUAGE';
  if (text.length > (unit.kind === 'label' ? 80 : Math.max(300, unit.source.length * 2))) return 'WORDING_TOO_LONG';
  if (lang === 'en' || unit.kind === 'text') return null;
  const plain = text.replace(/[\u064b-\u0652\u0640]/g, '');
  const src = unit.kind === 'label' ? unit.source.toUpperCase() : unit.source;
  const levels = new Set((src.match(/\b(?:LOW|MEDIUM|HIGH|ELEVATED)\b/g) ?? []).map((w) => ROOTS[w]));
  if (levels.size) {
    if (/average/i.test(src) && !levels.has(ROOTS.MEDIUM) && plain.includes(ROOTS.MEDIUM)) levels.add(ROOTS.MEDIUM); // "average" is the same word
    for (const root of new Set(Object.values(ROOTS))) if (plain.includes(root) !== levels.has(root)) return 'RESULT_CHANGED';
  }
  for (const [en, ar] of Object.entries(ELEMENTS)) {
    if (new RegExp(`\\b${en}\\b`, 'i').test(unit.source) !== plain.includes(ar.replace(/^ال/, ''))) return 'RESULT_CHANGED';
  }
  return numbers(unit.source) === numbers(plain) ? null : 'RESULT_CHANGED';
}
