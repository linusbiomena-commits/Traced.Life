// Builds the customer's final report in a separate thread (untrusted laboratory PDF, limited memory and time):
//   approved cover with the customer's details + the laboratory's pages, unchanged + the same pages in Arabic.
// The Arabic pages keep the laboratory's own charts and numbers; only text found in the approved wording (arabic.mjs)
// is replaced. Any other sentence stays in the laboratory's English and is reported back. No network, no AI service.
import { readFileSync } from 'node:fs';
import Module from 'node:module';
import { parentPort, workerData } from 'node:worker_threads';
import fontkit from '@pdf-lib/fontkit';
import bidiFactory from 'bidi-js';
import { PDFArray, PDFDocument, PDFName, PDFOperator, PDFPage, StandardFonts, decodePDFRawStream, rgb } from 'pdf-lib';
import { MAX_KEY } from './arabic.mjs';
import { PENDING_APPROVED } from './arabic-pending.mjs';
import { textOperators, withoutText } from './content-stream.mjs';
import { buildLearned, describeUnits, key, resolveArabic, resolveEnglish, unitsOf } from './wording.mjs';

// Native canvas is unsafe in a worker thread and not needed for reading text (same rule as pdf-inspect.worker.mjs).
const originalLoad = Module._load;
Module._load = function load(request, ...rest) {
  if (request === '@napi-rs/canvas' || request.startsWith('@napi-rs/canvas-')) throw new Error('canvas disabled');
  return originalLoad.call(this, request, ...rest);
};
await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');

const asset = (n) => readFileSync(new URL(`./assets/${n}`, import.meta.url));
const bidi = bidiFactory();
const INK = [0.255, 0.247, 0.196];
const f = (n) => Number(n.toFixed(4)).toString();

/** Draws shaped text (Arabic joining, marks, mixed directions). Each glyph is stored once as a small form. */
function textPainter(doc, name) {
  const fonts = { regular: fontkit.create(asset('IBMPlexSansArabic-Regular.ttf')), bold: fontkit.create(asset('IBMPlexSansArabic-Bold.ttf')) };
  const forms = new Map();
  const glyphForm = (weight, glyph) => {
    const id = `${name}${weight[0]}${glyph.id}`;
    if (!forms.has(id)) {
      let d = '';
      let cur = [0, 0];
      for (const { command, args: a } of glyph.path.commands) {
        if (command === 'moveTo') d += `${f(a[0])} ${f(a[1])} m\n`;
        else if (command === 'lineTo') d += `${f(a[0])} ${f(a[1])} l\n`;
        else if (command === 'quadraticCurveTo') {
          d += `${[cur[0] + (2 / 3) * (a[0] - cur[0]), cur[1] + (2 / 3) * (a[1] - cur[1]), a[2] + (2 / 3) * (a[0] - a[2]), a[3] + (2 / 3) * (a[1] - a[3]), a[2], a[3]].map(f).join(' ')} c\n`;
        } else if (command === 'bezierCurveTo') d += `${a.map(f).join(' ')} c\n`;
        else d += 'h\n';
        if (a.length) cur = a.slice(-2);
      }
      const bb = glyph.path.bbox;
      const box = d ? [bb.minX - 5, bb.minY - 5, bb.maxX + 5, bb.maxY + 5] : [0, 0, 1, 1];
      forms.set(id, d ? doc.context.register(doc.context.flateStream(`${d}f`, { Type: 'XObject', Subtype: 'Form', BBox: box })) : null);
    }
    return { id, ref: forms.get(id) };
  };
  /** One line of [{ text, bold }] segments → glyphs in visual order with x offsets (em = size 1). */
  function shape(segments, rtl) {
    const text = segments.map((s) => s.text).join('');
    const bold = segments.flatMap((s) => Array(s.text.length).fill(Boolean(s.bold)));
    const { levels } = bidi.getEmbeddingLevels(text, rtl ? 'rtl' : 'ltr');
    const runs = [];
    for (let i = 0; i < text.length; i++) {
      const last = runs.at(-1);
      if (last && last.level === levels[i] && last.bold === bold[i]) last.text += text[i];
      else runs.push({ level: levels[i], bold: bold[i], text: text[i] });
    }
    for (let l = Math.max(0, ...runs.map((r) => r.level)); l > 0; l--) {
      for (let i = 0; i < runs.length; i++) {
        if (runs[i].level < l) continue;
        let j = i;
        while (j + 1 < runs.length && runs[j + 1].level >= l) j++;
        runs.splice(i, j - i + 1, ...runs.slice(i, j + 1).reverse());
        i = j;
      }
    }
    const glyphs = [];
    let x = 0;
    for (const r of runs) {
      const weight = r.bold ? 'bold' : 'regular';
      const font = fonts[weight];
      // fontkit caches glyphs with the character they were first used for; a shared cache breaks Arabic joining.
      font._glyphs = {};
      const odd = r.level % 2 === 1;
      const t = odd ? [...r.text].map((c) => bidi.getMirroredCharacter(c) ?? c).join('') : r.text;
      const run = font.layout(t, undefined, /[\u0600-\u06ff]/.test(t) ? 'arab' : 'latn', undefined, odd ? 'rtl' : 'ltr');
      run.glyphs.forEach((g, i) => {
        const p = run.positions[i];
        glyphs.push({ weight, glyph: g, x: x + p.xOffset / font.unitsPerEm, y: p.yOffset / font.unitsPerEm, k: 1 / font.unitsPerEm });
        x += p.xAdvance / font.unitsPerEm;
      });
    }
    return { glyphs, width: x };
  }
  const supports = (s) => [...s].every((c) => /\s/.test(c) || fonts.regular.hasGlyphForCodePoint(c.codePointAt(0)));
  function draw(page, line, x, y, size, color) {
    const ops = [];
    for (const g of line.glyphs) {
      const { id, ref } = glyphForm(g.weight, g.glyph);
      if (!ref) continue;
      page.node.setXObject(PDFName.of(id), ref);
      ops.push(`q ${f(size * g.k)} 0 0 ${f(size * g.k)} ${f(x + g.x * size)} ${f(y + g.y * size)} cm /${id} Do Q`);
    }
    if (ops.length) page.pushOperators(PDFOperator.of(`q ${color.map(f).join(' ')} rg\n${ops.join('\n')}\nQ`));
  }
  return { shape, draw, supports };
}

const parseBold = (s) => s.split('**').map((text, i) => ({ text, bold: i % 2 === 1 })).filter((x) => x.text);

/** Breaks [{text,bold}] into lines no wider than `width` (at size 1). */
function wrap(painter, segments, width, rtl = true) {
  const words = segments.flatMap((s) => s.text.split(/(?<= )/).map((text) => ({ text, bold: s.bold }))).filter((w) => w.text);
  const lines = [];
  let cur = [];
  const trimmed = (ws) => ws.map((w, i) => (i === ws.length - 1 ? { ...w, text: w.text.trimEnd() } : w));
  for (const w of words) {
    if (cur.length && painter.shape(trimmed([...cur, w]), rtl).width > width) { lines.push(painter.shape(trimmed(cur), rtl)); cur = []; }
    cur.push(w);
  }
  if (cur.length) lines.push(painter.shape(trimmed(cur), rtl));
  return lines;
}

/** Text of a page as lines: items on one baseline that belong together. */
async function pageLines(page) {
  const { items } = await page.getTextContent();
  const lines = [];
  for (const it of items) {
    if (!it.str.trim()) continue;
    const [a, b, , , x, y] = it.transform;
    if (Math.abs(b) > 0.01) continue; // rotated text is never touched
    const last = lines.at(-1);
    if (last && Math.abs(last.y - y) < 1 && x >= last.right - 2 && x - last.right < a * 0.6 && Math.abs(last.size - a) < 0.5) {
      last.text += `${x - last.right > a * 0.08 ? ' ' : ''}${it.str}`;
      last.right = x + it.width;
      last.fonts.add(it.fontName);
    } else lines.push({ text: it.str, x, y, size: a, right: x + it.width, fonts: new Set([it.fontName]) });
  }
  return lines;
}

/** The line directly below `tail` in the column that starts with `start`. */
const lineBelow = (rows, used, start, tail) => rows.find((l) => !used.has(l) && l.y < tail.y - 1 && tail.y - l.y < tail.size * 1.75 && Math.abs(l.x - start.x) < 2 && Math.abs(l.size - start.size) < 0.5);

/** Finds known wording (approved, or corrected by a reviewer): the longest run of consecutive lines in one column that has an Arabic text. */
function matchBlocks(lines, pending, learned) {
  const rows = [...lines].sort((p, q) => q.y - p.y || p.x - q.x);
  const used = new Set();
  const blocks = [];
  for (const start of rows) {
    if (used.has(start)) continue;
    const chain = [start];
    let best = null;
    for (;;) {
      const text = chain.map((l) => l.text).join(' ');
      const hit = resolveArabic(text, learned, pending);
      if (hit) best = { hit, lines: [...chain] };
      if (text.replace(/\s/g, '').length > Math.max(MAX_KEY, learned.maxKey + 260)) break;
      const tail = chain.at(-1);
      const next = lineBelow(rows, used, start, tail);
      if (!next) break;
      chain.push(next);
    }
    if (best) { best.lines.forEach((l) => used.add(l)); blocks.push(best); }
  }
  return { blocks, rest: paragraphs(rows.filter((l) => !used.has(l))) };
}

/** Remaining lines as paragraphs: same column and spacing, and at least one font in common (a bold heading stands alone). */
function paragraphs(rows) {
  const used = new Set();
  const out = [];
  for (const start of rows) {
    if (used.has(start)) continue;
    const chain = [start];
    let gap = null;
    for (;;) {
      const tail = chain.at(-1);
      const next = lineBelow(rows, used, start, tail);
      if (!next || next === start || ![...next.fonts].some((x) => tail.fonts.has(x)) || (gap && Math.abs(tail.y - next.y - gap) > gap * 0.12)) break;
      gap ??= tail.y - next.y;
      chain.push(next);
    }
    chain.forEach((l) => used.add(l));
    out.push({ lines: chain });
  }
  return out;
}
/** Where a block of the laboratory's own text stands on its page. */
const placeOf = ({ lines }) => ({ x0: Math.min(...lines.map((l) => l.x)), x1: Math.max(...lines.map((l) => l.right)), y0: lines.at(-1).y - lines[0].size * 0.4, y1: lines[0].y + lines[0].size, size: lines[0].size, block: lines.length > 1 });
const textOf = (b) => b.lines.map((l) => l.text).join(' ');

/** Draws one block over the place its original text had. Returns whether it fits there and where it stands. */
function drawBlock(painter, page, b, text, align, rtl, { all, margin }) {
  const width = page.getWidth();
  const left = Math.min(...b.lines.map((l) => l.x));
  const right = Math.max(...b.lines.map((l) => l.right));
  const { size, y: top } = b.lines[0];
  const bottom = b.lines.at(-1).y;
  const segs = parseBold(text);
  if (align === 'p') {
    // Right edge: the page margin, the score card, a tip card, or the column beside a side panel.
    const beside = all.some((l) => l.x > right + 5 && l.x > width / 2 && l.y <= top && l.y >= bottom);
    const edge = beside ? right : left <= margin + 20 ? width - left : width - margin - 22;
    const below = Math.max(60, ...all.filter((l) => l.y < bottom - 1 && l.x < edge && l.right > left).map((l) => l.y + l.size * 0.95));
    const lead = b.lines.length > 1 ? (top - bottom) / (b.lines.length - 1) : size * 1.2;
    let s = size * 0.95;
    let rows;
    let gap;
    let fits;
    for (; ; s *= 0.96) {
      rows = wrap(painter, segs, (edge - left) / s, rtl);
      gap = Math.min(s * 1.6, Math.max(lead * (rtl ? 1.25 : 1), s * (rtl ? 1.3 : 1.2)));
      const room = top - below;
      if (rows.length > 1 && (rows.length - 1) * gap + s * 0.45 > room) gap = Math.max(s * (rtl ? 1.28 : 1.15), (room - s * 0.45) / (rows.length - 1));
      // A single line always fits where a line was (a heading sits close above its text).
      fits = rows.length === 1 || (rows.length - 1) * gap + s * 0.4 <= room;
      if (fits || s < size * 0.7) break;
    }
    rows.forEach((r, k) => painter.draw(page, r, rtl ? edge - r.width * s : left, top - k * gap, s, b.color));
    return { fits, box: { x0: left, x1: edge, y0: top - (rows.length - 1) * gap - s * 0.5, y1: top + s, size: s, block: true } };
  }
  // A label that wraps in English ("Environmental / exposures measured") wraps inside its card.
  const s = size * (size > 20 ? 0.95 : 1);
  const rows = b.lines.length > 1 ? wrap(painter, segs, 118 / s, rtl) : [painter.shape(segs, rtl)];
  let fits = true;
  let [x0, x1] = [width, 0];
  rows.forEach((r, k) => {
    const w = r.width * s;
    const x = align === 'r' || (align === 'h' && size > 14) ? right - w : align === 'c' ? (left + right) / 2 - w / 2 : left;
    if (x < 5 || x + w > width - 5) fits = false;
    [x0, x1] = [Math.min(x0, x), Math.max(x1, x + w)];
    painter.draw(page, r, x, top - k * s * 1.45, s, b.color);
  });
  return { fits, box: { x0, x1, y0: top - (rows.length - 1) * s * 1.45 - s * 0.5, y1: top + s, size: s, block: false } };
}

const contentsOf = (doc, page) => {
  const c = page.node.Contents();
  const streams = c instanceof PDFArray ? c.asArray().map((r) => doc.context.lookup(r)) : c ? [c] : [];
  return Buffer.concat(streams.flatMap((s) => [Buffer.from(s.getUnencodedContents ? s.getUnencodedContents() : decodePDFRawStream(s).decode()), Buffer.from('\n')]));
};

function setContents(doc, page, bytes, ops) {
  const stream = doc.context.flateStream(Buffer.concat([Buffer.from('q\n'), withoutText(bytes, ops), Buffer.from('\nQ\n')]));
  page.node.set(PDFName.of('Contents'), doc.context.obj([doc.context.register(stream)]));
  page.contentStream = undefined; // pdf-lib remembers the stream it appended to; that one is part of `bytes` now
}

async function drawCover(doc, painter, cover) {
  const src = await PDFDocument.load(asset('cover-LBM-TRC-RPT-COV-v1.0.pdf'));
  const [page] = await doc.copyPages(src, [0]);
  doc.addPage(page);
  const helv = await doc.embedFont(StandardFonts.Helvetica);
  const latin = (s) => /^[\x20-\x7e\u00a0-\u00ff]*$/.test(s);
  const put = (value, y, { x, center, max }) => {
    const s = (value ?? '').trim() || '-';
    if (!latin(s) && !painter.supports(s)) throw new Error('unsupported_characters');
    const line = latin(s) ? null : painter.shape([{ text: s }], /[\u0600-\u06ff]/.test(s));
    const w = line ? line.width : helv.widthOfTextAtSize(s, 1);
    const size = Math.min(9.1, max / w);
    const at = center ? center - (w * size) / 2 : x;
    if (line) painter.draw(page, line, at, y, size, [0.2, 0.2, 0.2]);
    else page.drawText(s, { x: at, y, size, font: helv, color: rgb(0.2, 0.2, 0.2) });
  };
  put(cover.fullName, 587.3, { center: 306, max: 480 });
  put(cover.phone, 552.2, { x: 64.1, max: 212 });
  put(cover.birth, 552.2, { x: 304.3, max: 242 });
  put(cover.email, 517.2, { center: 306, max: 480 });
  put(cover.kitId, 482.2, { x: 64.1, max: 212 });
  put(cover.labTestId, 482.2, { x: 304.3, max: 242 });
  put(cover.collectionDate, 447.1, { x: 64.1, max: 212 });
  put(cover.reportDate, 447.1, { x: 304.3, max: 242 });
}

/** Writes the customer's name where the laboratory printed its own (coded) name. */
function replaceNames(doc, painter, page, lines, name) {
  let bytes;
  let ops;
  try { bytes = contentsOf(doc, page); ops = textOperators(bytes); } catch { return false; }
  const found = lines.map((l) => ops.filter((o) => Math.abs(o.y - l.y) < 1 && o.x >= l.x - 1.5 && o.x < l.right));
  if (found.some((x) => !x.length)) return false;
  setContents(doc, page, bytes, found.flat());
  const line = painter.shape([{ text: name }], /[\u0600-\u06ff]/.test(name));
  lines.forEach((l, k) => { const size = Math.min(l.size, 130 / line.width); painter.draw(page, line, l.x, l.y, size, found[k][0].color ?? INK); });
  return true;
}

async function compose({ laboratory, cover, wording = [], includePending = PENDING_APPROVED }) {
  const learned = buildLearned(wording);
  const lab = await PDFDocument.load(laboratory, { updateMetadata: false });
  const reader = await getDocument({ data: new Uint8Array(laboratory), verbosity: 0, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, isOffscreenCanvasSupported: false }).promise;
  const doc = await PDFDocument.create();
  const painter = textPainter(doc, 'TrG');
  await drawCover(doc, painter, cover);
  const indices = lab.getPageIndices();
  const english = await doc.copyPages(lab, indices);
  // The Arabic pages share the laboratory's images and fonts, so the file does not store them twice.
  const copies = english.map((p) => { const leaf = p.node.clone(); return PDFPage.of(leaf, doc.context.register(leaf), doc); });
  for (const p of english) doc.addPage(p);

  const report = { translated: 0, untranslated: [], pagesInEnglish: [], printed: {}, texts: [], notFitting: [], regions: [] };
  const PRINTED = { NAME: 'name', 'TEST ID': 'testId', 'COLLECTION DATE': 'collectionDate', 'BIRTH DATE': 'birthDate', SEX: 'sex' };
  const arabic = [];
  for (const i of indices) {
    const lines = await pageLines(await reader.getPage(i + 1));
    // What the laboratory printed next to its own labels: shown to the reviewer, and the coded name becomes the customer's.
    const names = [];
    for (const label of lines) {
      const field = PRINTED[label.text.trim()];
      const value = field && lines.find((l) => Math.abs(l.x - label.x) < 2 && l.y < label.y && label.y - l.y < label.size * 1.8);
      if (!value || PRINTED[value.text.trim()]) continue;
      const seen = (report.printed[field] ??= []);
      if (!seen.includes(value.text.trim())) seen.push(value.text.trim());
      if (field === 'name' && value.text.trim() !== cover.fullName) names.push(value);
    }
    if (names.length && replaceNames(doc, painter, english[i], names, cover.fullName)) names.forEach((n) => { n.replaced = true; });
    arabic.push({ i, names, lines, ...matchBlocks(lines, includePending, learned) });
  }
  // Everything the reviewer may read and correct, once per different sentence. Names, dates and codes are not wording.
  const listed = new Map();
  for (const { i, names, blocks, rest } of arabic) {
    const values = new Set([...names.map((n) => n.text.trim()), ...Object.values(report.printed).flat(), ...Object.keys(PRINTED), cover.fullName]);
    const add = (b, hit) => {
      const text = textOf(b).trim();
      if (values.has(text) || !/[A-Za-z]{3}/.test(text) || /^\d{4}-[A-Z][a-z]{2}-\d{2}$/.test(text) || /HIGHWAY/.test(text)) return;
      if (!hit && text.split(/\s+/).length < 5 && !/^[A-Za-z][A-Za-z ,'’&()/-]*$/.test(text)) return;
      b.units = [];
      for (const u of describeUnits(text, hit, learned, includePending)) {
        const k = key(u.source);
        if (!listed.has(k)) { listed.set(k, { ...u, pages: [] }); report.texts.push(listed.get(k)); }
        b.units.push(report.texts.indexOf(listed.get(k)));
        if (!listed.get(k).pages.includes(i + 1)) listed.get(k).pages.push(i + 1);
      }
    };
    const order = [...blocks.map((b) => [b, b.hit]), ...rest.map((b) => [b, null])].sort(([p], [q]) => q.lines[0].y - p.lines[0].y || p.lines[0].x - q.lines[0].x);
    order.forEach(([b, hit]) => add(b, hit));
  }

  const notFitting = (b, lang) => { for (const u of unitsOf(textOf(b))) if (learned[lang].has(key(u.text))) report.notFitting.push({ lang, source: u.text }); };
  for (const [lang, texts] of [['en', learned.en], ['ar', learned.ar]]) {
    for (const [k, text] of texts) if (listed.has(k) && !painter.supports(text.replaceAll('**', ''))) throw new Error(`unsupported_characters:${lang}`);
  }
  /** For editing on the page: which texts stand where in the finished report (points, from the bottom left). */
  const region = (page, lang, b, box) => { if (b.units?.length) report.regions.push({ page, lang, units: b.units, ...box }); };
  const englishBoxes = new Map();
  const located = (ops, b) => {
    const found = b.lines.map((l) => ops.filter((o) => Math.abs(o.y - l.y) < 1 && o.x >= l.x - 1.5 && o.x < l.right));
    return found.some((x) => !x.length) ? null : found;
  };
  const layout = (lines) => ({ all: lines, margin: Math.min(...lines.filter((l) => l.x > 10).map((l) => l.x)) });

  // The reviewer's corrected English, on the laboratory's page and wherever that block stays in English on the Arabic page.
  const corrected = new Map();
  for (const { i, blocks, rest } of arabic) {
    const todo = [...blocks, ...rest].map((b) => ({ b, text: resolveEnglish(textOf(b), learned) })).filter((x) => x.text);
    if (!todo.length) continue;
    const page = await reader.getPage(i + 1);
    await page.getOperatorList(); // loads the font names, to keep a bold heading bold
    const bold = (b) => b.lines.every((l) => [...l.fonts].every((id) => { try { return /bold|semibold|black|heavy/i.test(page.commonObjs.get(id)?.name ?? ''); } catch { return false; } }));
    corrected.set(i, todo.map(({ b, text }) => ({ b, text: bold(b) && !text.includes('**') ? `**${text}**` : text })));
  }
  const drawEnglish = (page, items, lines) => {
    let bytes;
    let ops;
    try { bytes = contentsOf(doc, page); ops = textOperators(bytes); } catch { throw new Error('english_not_editable'); }
    const found = items.map(({ b }) => located(ops, b));
    if (found.some((x) => !x)) throw new Error('english_not_editable');
    setContents(doc, page, bytes, found.flat(2));
    items.forEach(({ b, text }, n) => {
      const { fits, box } = drawBlock(painter, page, { ...b, color: found[n][0][0].color ?? INK }, text, 'p', false, layout(lines));
      englishBoxes.set(b, box);
      if (!fits) notFitting(b, 'en');
    });
  };
  for (const { i, lines } of arabic) if (corrected.has(i)) drawEnglish(english[i], corrected.get(i), lines);

  for (const { i, blocks, rest } of arabic) for (const b of [...blocks, ...rest]) region(i + 2, 'en', b, englishBoxes.get(b) ?? placeOf(b));

  const recognised = arabic.reduce((n, p) => n + p.blocks.length, 0);
  if (recognised) {
    for (const { i, names, lines, blocks, rest } of arabic) {
      const page = doc.addPage(copies[i]);
      if (names.length) replaceNames(doc, painter, page, names, cover.fullName);
      const inEnglish = (corrected.get(i) ?? []).filter(({ b }) => rest.includes(b));
      if (inEnglish.length) drawEnglish(page, inEnglish, lines);
      let bytes;
      let ops;
      try { bytes = contentsOf(doc, page); ops = textOperators(bytes); } catch { report.pagesInEnglish.push(i + 1); continue; }
      const painted = [];
      const drop = new Set();
      for (const b of blocks) {
        const found = located(ops, b);
        // Text we cannot locate in the page itself (for example inside a nested form) stays as it is.
        if (!found) { report.untranslated.push({ page: i + 1, text: textOf(b) }); continue; }
        found.flat().forEach((o) => drop.add(o));
        painted.push({ ...b, color: found[0][0].color ?? INK });
        report.translated += 1;
      }
      // Sentences outside the known wording (short labels, numbers, names and axis dates are not sentences).
      for (const b of rest) report.untranslated.push({ page: i + 1, text: textOf(b) });
      setContents(doc, page, bytes, [...drop]);
      for (const b of painted) {
        const { fits, box } = drawBlock(painter, page, b, b.hit.ar, b.hit.align, true, layout(lines));
        region(doc.getPageCount(), 'ar', b, box);
        if (!fits) notFitting(b, 'ar');
      }
      for (const b of rest) region(doc.getPageCount(), 'ar', b, englishBoxes.get(b) ?? placeOf(b));
    }
  }
  report.untranslated = report.untranslated.filter((u) => u.text.trim().split(/\s+/).filter((w) => /[A-Za-z]{2}/.test(w)).length >= 5 && !/HIGHWAY/.test(u.text)).map((u) => ({ page: u.page, text: u.text.slice(0, 300) }));
  doc.setTitle('Your Traced Report');
  doc.setAuthor('LinusBio MENA');
  doc.setProducer('TRACED MENA');
  doc.setCreator('TRACED MENA');
  const stamp = new Date(cover.stamp);
  doc.setCreationDate(stamp);
  doc.setModificationDate(stamp);
  const pdf = await doc.save();
  return { pdf, pages: doc.getPageCount(), arabic: recognised > 0, ...report };
}

compose(workerData).then((r) => parentPort.postMessage({ ok: true, ...r }), (err) => parentPort.postMessage({ ok: false, error: String(err?.message ?? err).slice(0, 200) }));
