// TRACED Phase 9 Package 1: PDF inspection, run in a worker thread with a time and memory limit so a
// hostile file cannot stall or exhaust the API process. Plain JavaScript (no TypeScript loader needed).
//
// Input  (workerData): { bytes: Uint8Array, identifiers: { names: [[first, last]...], fullNames: [...],
//                        emails: [...], phones: [...], dates: [...] }, maxPages }
// Output (postMessage): { ok, rejects: string[], findings: string[], pages, textChars, imagePages, scannedPages }
//
// Only reason CODES leave this worker. Extracted text, metadata and matched values never do.
// Nothing here talks to the network; no external service ever sees report content.
import Module from 'node:module';
import { parentPort, workerData } from 'node:worker_threads';
import { inflateSync } from 'node:zlib';

// pdf.js optionally loads the native "@napi-rs/canvas" addon (only needed for rendering pages to images).
// Native addons in worker threads are unsafe (it crashed the process on Windows), and rendering is never
// needed here: refuse to load it so pdf.js runs in pure JavaScript.
const originalLoad = Module._load;
Module._load = function load(request, ...rest) {
  if (request === '@napi-rs/canvas' || request.startsWith('@napi-rs/canvas-')) throw new Error('canvas disabled in the inspection worker');
  return originalLoad.call(this, request, ...rest);
};

const FORBIDDEN = /\/(JavaScript|JS|Launch|EmbeddedFiles?|RichMedia|XFA|AA|SubmitForm|ImportData|GoToR|GoToE|Sound|Movie|Rendition)(?![A-Za-z0-9])/g;
const FORBIDDEN_CODE = {
  JavaScript: 'javascript', JS: 'javascript', Launch: 'launch_action', EmbeddedFile: 'embedded_file', EmbeddedFiles: 'embedded_file',
  RichMedia: 'rich_media', XFA: 'xfa_form', AA: 'auto_action', SubmitForm: 'submit_form', ImportData: 'import_data',
  GoToR: 'remote_goto', GoToE: 'remote_goto', Sound: 'multimedia', Movie: 'multimedia', Rendition: 'multimedia',
};

/** "#xx" escapes in PDF names (e.g. /J#61vaScript) are decoded before matching. */
const unescapeNames = (s) => s.replace(/#([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

/** Raw structural pass over the bytes (independent of pdf.js), including compressed object streams. */
function rawScan(bytes, rejects, findings) {
  const head = Buffer.from(bytes.subarray(0, 16)).toString('latin1');
  if (!/^%PDF-[12]\.\d/.test(head)) { rejects.add('not_pdf'); return; }
  const tail = Buffer.from(bytes.subarray(Math.max(0, bytes.length - 2048))).toString('latin1');
  if (!tail.includes('%%EOF')) rejects.add('truncated');
  const raw = Buffer.from(bytes).toString('latin1');
  if (!raw.includes('startxref')) rejects.add('no_xref');

  const dicts = [];
  const objRe = /\d+\s+\d+\s+obj\b([\s\S]*?)endobj/g;
  let m; let objects = 0; let inflated = 0;
  while ((m = objRe.exec(raw)) !== null) {
    objects += 1;
    const body = m[1];
    const si = body.search(/\bstream\r?\n/);
    const dict = si >= 0 ? body.slice(0, si) : body;
    dicts.push(dict);
    if (si >= 0 && /\/FlateDecode/.test(dict) && !/\/(DCTDecode|JPXDecode|CCITTFaxDecode|JBIG2Decode)/.test(dict)) {
      const start = body.indexOf('\n', si) + 1;
      const end = body.lastIndexOf('endstream');
      if (end > start) {
        try {
          const out = inflateSync(Buffer.from(body.slice(start, end), 'latin1'), { maxOutputLength: 32 * 1024 * 1024 });
          inflated += out.length;
          if (inflated > 256 * 1024 * 1024) { rejects.add('decompression_limit'); return; }
          // Object streams hold dictionaries too; content streams are scanned only for actions below.
          if (/\/Type\s*\/ObjStm/.test(dict) || /\/Type\s*\/XRef/.test(dict)) dicts.push(out.toString('latin1'));
        } catch (err) {
          if (String(err?.code) === 'ERR_BUFFER_TOO_LARGE' || /maxOutputLength|too large/i.test(String(err))) rejects.add('decompression_limit');
          else findings.add('stream_decode_error');
        }
      }
    }
  }
  // The trailer dictionary sits outside any object.
  const trailerIdx = raw.lastIndexOf('trailer');
  if (trailerIdx >= 0) dicts.push(raw.slice(trailerIdx, trailerIdx + 4096));
  if (objects === 0) rejects.add('no_objects');
  const all = unescapeNames(dicts.join('\n'));
  if (/\/Encrypt(?![A-Za-z0-9])/.test(all)) rejects.add('encrypted');
  for (const f of all.matchAll(FORBIDDEN)) rejects.add(FORBIDDEN_CODE[f[1]] ?? 'active_content');
  if (/\/Subtype\s*\/FileAttachment/.test(all)) rejects.add('embedded_file');
}

// ---- Identifier matching (Arabic and English) -------------------------------------------------
const AR_DIACRITICS = /[ؐ-ًؚ-ٰٟۖ-ۭـ]/g; // harakat, Quranic marks, tatweel
export function normalise(s) {
  return String(s ?? '')
    .normalize('NFKC')
    .replace(AR_DIACRITICS, '')
    .replace(/[أإآٱ]/g, 'ا') // alef forms → ا
    .replace(/ى/g, 'ي') // ى → ي
    .replace(/ة/g, 'ه') // ة → ه
    .replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06F0))
    .toLowerCase()
    .replace(/[^\p{L}\p{N}@.+]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
const reversed = (s) => [...s].reverse().join('');
const hasWord = (hay, word) => word.length > 0 && (` ${hay} `.includes(` ${word} `));

function matchIdentifiers(texts, ids, findings) {
  const text = normalise(texts.join(' \n '));
  // Names are matched as whole words, so "@", "." and "+" (kept for e-mail matching) separate words here.
  const words = text.replace(/[@.+]/g, ' ').replace(/\s+/g, ' ');
  // Some PDF producers store Arabic in visual (reversed) order; check that form too.
  const variants = [words, reversed(words)];
  const digits = texts.join(' ').replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[^0-9]/g, '');
  const any = (fn) => variants.some(fn);

  for (const [first, last] of ids.names ?? []) {
    const f = normalise(first); const l = normalise(last);
    if (!f || !l) continue;
    if (any((v) => hasWord(v, f) && hasWord(v, l))) findings.add('patient_name');
    else if (l.length >= 4 && any((v) => hasWord(v, l))) findings.add('possible_patient_name');
  }
  for (const full of ids.fullNames ?? []) {
    const parts = normalise(full).split(' ').filter((p) => p.length >= 2);
    if (parts.length >= 2 && any((v) => parts.every((p) => hasWord(v, p)))) findings.add('contact_name');
  }
  for (const e of ids.emails ?? []) if (e && text.includes(normalise(e))) findings.add('email');
  for (const p of ids.phones ?? []) {
    const local = String(p).replace(/[^0-9]/g, '').replace(/^966/, '0').replace(/^5/, '05');
    if (local.length >= 9 && (digits.includes(local) || digits.includes(`966${local.slice(1)}`))) findings.add('phone');
  }
  for (const d of ids.dates ?? []) {
    const [y, mo, da] = String(d).split('-');
    if (!y || !mo || !da) continue;
    const forms = [`${y}-${mo}-${da}`, `${da}/${mo}/${y}`, `${da}-${mo}-${y}`, `${da}.${mo}.${y}`, `${y}/${mo}/${da}`, `${Number(da)}/${Number(mo)}/${y}`];
    if (forms.some((f) => texts.join(' ').includes(f))) findings.add('birth_date');
  }
  // Generic identifiers that a coded report should not need: inconclusive, so a person reviews them.
  if (/\b[12]\d{9}\b/.test(text)) findings.add('national_id_like');
  if (/(?:^|[^0-9])(?:05\d{8}|9665\d{8})(?:[^0-9]|$)/.test(text.replace(/ /g, ''))) findings.add('phone_like');
  if (/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/.test(text)) findings.add('email_like');
}

async function inspect({ bytes, identifiers, maxPages, extraTexts }) {
  const rejects = new Set();
  const findings = new Set();
  rawScan(bytes, rejects, findings);
  if (rejects.has('not_pdf')) return { ok: false, rejects: [...rejects], findings: [], pages: 0, textChars: 0, imagePages: 0, scannedPages: 0 };

  await import('pdfjs-dist/legacy/build/pdf.worker.mjs'); // in-thread "fake worker": no extra process
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  let doc;
  try {
    doc = await pdfjs.getDocument({
      data: bytes.slice(), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, enableXfa: false,
      stopAtErrors: false, verbosity: 0, isOffscreenCanvasSupported: false,
    }).promise;
  } catch (err) {
    rejects.add(err?.name === 'PasswordException' ? 'encrypted' : 'corrupt');
    return { ok: false, rejects: [...rejects], findings: [...findings], pages: 0, textChars: 0, imagePages: 0, scannedPages: 0 };
  }
  if (doc.isPureXfa) rejects.add('xfa_form');
  if (doc.numPages > maxPages) rejects.add('too_many_pages');
  const attachments = await doc.getAttachments().catch(() => null);
  if (attachments && Object.keys(attachments).length) rejects.add('embedded_file');
  const js = await doc.getJSActions().catch(() => null);
  if (js && Object.keys(js).length) rejects.add('javascript');

  const texts = [...(extraTexts ?? [])]; // e.g. the file name the laboratory chose
  // Metadata: document information dictionary and XMP.
  const meta = await doc.getMetadata().catch(() => null);
  if (meta?.info) for (const [k, v] of Object.entries(meta.info)) if (typeof v === 'string' && !['PDFFormatVersion', 'Producer', 'Creator'].includes(k)) texts.push(v);
  if (meta?.info?.Custom) for (const v of Object.values(meta.info.Custom)) if (typeof v === 'string') texts.push(v);
  if (meta?.metadata) for (const v of Object.values(meta.metadata.getAll?.() ?? {})) if (typeof v === 'string') texts.push(v);
  const outline = await doc.getOutline().catch(() => null);
  const walk = (items) => { for (const it of items ?? []) { if (it.title) texts.push(it.title); walk(it.items); } };
  walk(outline);
  const fields = await doc.getFieldObjects().catch(() => null);
  if (fields && Object.keys(fields).length) {
    findings.add('form_fields');
    for (const arr of Object.values(fields)) for (const f of arr ?? []) if (typeof f?.value === 'string') texts.push(f.value);
  }

  const { OPS } = pdfjs;
  const IMAGE_OPS = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintImageXObjectRepeat,
    OPS.paintInlineImageXObjectGroup, OPS.paintImageMaskXObjectGroup, OPS.paintImageMaskXObjectRepeat, OPS.paintSolidColorImageMask].filter((x) => x !== undefined));
  let textChars = 0; let imagePages = 0; let scannedPages = 0;
  const pages = Math.min(doc.numPages, maxPages);
  for (let i = 1; i <= pages; i++) {
    const page = await doc.getPage(i);
    // Includes text drawn invisibly (render mode 3), white-on-white or off-page: pdf.js returns all text items.
    const tc = await page.getTextContent({ includeMarkedContent: false });
    const pageText = tc.items.map((it) => it.str ?? '').join(' ');
    texts.push(pageText);
    const chars = pageText.replace(/\s/g, '').length;
    textChars += chars;
    const ops = await page.getOperatorList();
    const hasImage = ops.fnArray.some((fn) => IMAGE_OPS.has(fn));
    if (hasImage) imagePages += 1;
    if (hasImage && chars < 50) scannedPages += 1;
    const annots = await page.getAnnotations().catch(() => []);
    for (const a of annots) {
      if (a.subtype === 'FileAttachment') rejects.add('embedded_file');
      if (a.subtype === 'Widget') continue;
      if (a.subtype && a.subtype !== 'Link') findings.add('annotations');
      for (const k of ['contentsObj', 'titleObj']) if (a[k]?.str) texts.push(a[k].str);
      if (a.action === 'JavaScript' || a.actions) rejects.add('javascript');
      if (a.url && /^javascript:/i.test(a.url)) rejects.add('javascript');
    }
    page.cleanup();
  }
  await doc.destroy();

  if (imagePages > 0) findings.add('images_present');   // pictures can carry identity; a person reviews them
  if (scannedPages > 0) findings.add('scanned_pages');  // no text layer to check at all
  if (textChars === 0) findings.add('no_text_layer');
  matchIdentifiers(texts, identifiers ?? {}, findings);
  return { ok: rejects.size === 0, rejects: [...rejects], findings: [...findings], pages: doc.numPages, textChars, imagePages, scannedPages };
}

if (parentPort && workerData) {
  inspect(workerData).then((r) => parentPort.postMessage(r), (err) => parentPort.postMessage({ ok: false, rejects: ['inspection_failed'], findings: [], error: String(err?.message ?? err).slice(0, 200) }));
}
