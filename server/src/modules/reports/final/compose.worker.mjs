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
import { MAX_KEY, arabicFor } from './arabic.mjs';
import { PENDING_APPROVED } from './arabic-pending.mjs';
import { textOperators, withoutText } from './content-stream.mjs';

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
function wrap(painter, segments, width) {
  const words = segments.flatMap((s) => s.text.split(/(?<= )/).map((text) => ({ text, bold: s.bold }))).filter((w) => w.text);
  const lines = [];
  let cur = [];
  const trimmed = (ws) => ws.map((w, i) => (i === ws.length - 1 ? { ...w, text: w.text.trimEnd() } : w));
  for (const w of words) {
    if (cur.length && painter.shape(trimmed([...cur, w]), true).width > width) { lines.push(painter.shape(trimmed(cur), true)); cur = []; }
    cur.push(w);
  }
  if (cur.length) lines.push(painter.shape(trimmed(cur), true));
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
    } else lines.push({ text: it.str, x, y, size: a, right: x + it.width });
  }
  return lines;
}

/** Finds approved wording: the longest run of consecutive lines in one column that has an Arabic text. */
function matchBlocks(lines, pending) {
  const rows = [...lines].sort((p, q) => q.y - p.y || p.x - q.x);
  const used = new Set();
  const blocks = [];
  for (const start of rows) {
    if (used.has(start)) continue;
    const chain = [start];
    let best = null;
    for (;;) {
      const text = chain.map((l) => l.text).join(' ');
      const hit = arabicFor(text, pending);
      if (hit) best = { hit, lines: [...chain] };
      if (text.replace(/\s/g, '').length > MAX_KEY) break;
      const tail = chain.at(-1);
      const next = rows.find((l) => !used.has(l) && l.y < tail.y - 1 && tail.y - l.y < tail.size * 1.75 && Math.abs(l.x - start.x) < 2 && Math.abs(l.size - start.size) < 0.5);
      if (!next) break;
      chain.push(next);
    }
    if (best) { best.lines.forEach((l) => used.add(l)); blocks.push(best); }
  }
  return { blocks, rest: rows.filter((l) => !used.has(l)) };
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

async function compose({ laboratory, cover, includePending = PENDING_APPROVED }) {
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

  const report = { translated: 0, untranslated: [], pagesInEnglish: [], printed: {} };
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
    arabic.push({ i, names, ...matchBlocks(lines, includePending) });
  }
  const recognised = arabic.reduce((n, p) => n + p.blocks.length, 0);
  if (recognised) {
    for (const { i, names, blocks, rest } of arabic) {
      const page = doc.addPage(copies[i]);
      if (names.length) replaceNames(doc, painter, page, names, cover.fullName);
      let bytes;
      let ops;
      try { bytes = contentsOf(doc, page); ops = textOperators(bytes); } catch { report.pagesInEnglish.push(i + 1); continue; }
      const painted = [];
      const drop = new Set();
      for (const b of blocks) {
        const found = b.lines.map((l) => ops.filter((o) => Math.abs(o.y - l.y) < 1 && o.x >= l.x - 1.5 && o.x < l.right));
        // Text we cannot locate in the page itself (for example inside a nested form) stays as it is.
        if (found.some((x) => !x.length)) { report.untranslated.push({ page: i + 1, text: b.lines.map((l) => l.text).join(' ').slice(0, 300) }); continue; }
        found.flat().forEach((o) => drop.add(o));
        painted.push({ ...b, color: found[0][0].color ?? INK });
        report.translated += 1;
      }
      // Sentences outside the approved wording (short labels, numbers, names and axis dates are not sentences).
      let para = null;
      for (const l of rest) {
        const joined = para && Math.abs(para.x - l.x) < 2 && para.y - l.y < l.size * 1.75 && para.y - l.y > 0;
        if (joined) { para.text += ` ${l.text}`; para.y = l.y; } else { para = { page: i + 1, text: l.text, x: l.x, y: l.y }; report.untranslated.push(para); }
      }
      setContents(doc, page, bytes, [...drop]);
      const allY = [...blocks.flatMap((b) => b.lines), ...rest];
      const width = page.getWidth();
      const margin = Math.min(...allY.filter((l) => l.x > 10).map((l) => l.x));
      for (const b of painted) {
        const left = Math.min(...b.lines.map((l) => l.x));
        const right = Math.max(...b.lines.map((l) => l.right));
        const { size, y: top } = b.lines[0];
        const bottom = b.lines.at(-1).y;
        const segs = parseBold(b.hit.ar);
        if (b.hit.align === 'p') {
          // Right edge: the page margin, the score card, a tip card, or the column beside a side panel.
          const beside = allY.some((l) => l.x > right + 5 && l.x > width / 2 && l.y <= top && l.y >= bottom);
          const edge = beside ? right : left <= margin + 20 ? width - left : width - margin - 22;
          const below = Math.max(60, ...allY.filter((l) => l.y < bottom - 1 && l.x < edge && l.right > left).map((l) => l.y + l.size * 0.95));
          const lead = b.lines.length > 1 ? (top - bottom) / (b.lines.length - 1) : size * 1.2;
          let s = size * 0.95;
          let rows;
          let gap;
          for (; ; s *= 0.96) {
            rows = wrap(painter, segs, (edge - left) / s);
            gap = Math.min(s * 1.6, Math.max(lead * 1.25, s * 1.3));
            const room = top - below;
            if (rows.length > 1 && (rows.length - 1) * gap + s * 0.45 > room) gap = Math.max(s * 1.28, (room - s * 0.45) / (rows.length - 1));
            if ((rows.length - 1) * gap + s * 0.4 <= room || s < size * 0.7) break;
          }
          rows.forEach((r, k) => painter.draw(page, r, edge - r.width * s, top - k * gap, s, b.color));
        } else {
          // A label that wraps in English ("Environmental / exposures measured") wraps inside its card.
          const s = size * (size > 20 ? 0.95 : 1);
          const rows = b.lines.length > 1 ? wrap(painter, segs, 118 / s) : [painter.shape(segs, true)];
          rows.forEach((r, k) => {
            const w = r.width * s;
            const x = b.hit.align === 'r' || (b.hit.align === 'h' && size > 14) ? right - w : b.hit.align === 'c' ? (left + right) / 2 - w / 2 : left;
            painter.draw(page, r, x, top - k * s * 1.45, s, b.color);
          });
        }
      }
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
