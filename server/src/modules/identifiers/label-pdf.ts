// Phase 9 Milestone 4: actual-size kit label PDF (one page per label) for download and printing without scaling.
// The QR is the kit's OWN permanent QR (opaque k1_ reference URL, decrypted from the kit row), drawn as vector modules
// with a 4-module quiet zone; the only text is the Kit ID and "TRACED MENA". No personal, medical or consent data.
// The 45 × 25 mm size is for the owner's 1.7 mL tube trial and is NOT physically validated.
//
// 7 Dec 2026 (physical tube test): the full-height QR (22.6 mm) scanned flat but not on the curved tube. Optional
// layout settings below produce SMALLER-QR TEST VARIANTS (18 / 15 / 12 mm including the quiet zone) and a fold-over
// FLAG label. They change only the drawing: same QR content, same Kit ID, same 45 × 25 mm page. The default layout
// (no options) is unchanged byte for byte. Since 7 Dec 2026 the admin portal offers every variant for physical testing
// (KIT_LABEL_LAYOUTS × KIT_LABEL_RESOLUTIONS, 45 × 25 mm only); "original" + "exact" stays the default.
// 9 Dec 2026: 8 mm and 6 mm WRAP-AROUND test layouts for the 15 mm tube (circumference ~47.1 mm): the 45 mm label
// width goes round the tube, so the QR (with its Kit ID running ALONG the tube axis, which does not curve) is printed
// three times, ~115° apart. Each copy spans only ~61° (8 mm) or ~46° (6 mm) of the tube, so it stays nearly flat, and
// one copy faces the scanner wherever the tube is turned. Same QR content and Kit ID; quiet zone of 4 modules kept.
import QRCode from 'qrcode';

const MM = 72 / 25.4; // PDF points per millimetre
const SIZES: Record<string, [number, number]> = { '45x25': [45, 25], '50x30': [50, 30], '50x25': [50, 25], '62x29': [62, 29] };
const QUIET = 4; // quiet-zone modules on every side (ISO/IEC 18004 minimum)
const MARGIN = 1.2; // mm from the label edge

export type KitLabelLayout = {
  /** Side of the QR square INCLUDING the 4-module quiet zone, in mm. Default: label height − 2 × 1.2 mm. */
  qrMm?: number;
  /** Printer resolution: snaps the module size down to a whole number of printer dots and the QR to the dot grid,
   *  so every module prints with the same width (the QR then ends up at most one dot per module smaller). */
  dpi?: number;
  /** 'flag': the strip is [tube panel | flag front | flag back]; the two flag panels fold together back to back and
   *  stand off the tube, so the QR stays flat. Each flag panel carries the same QR and Kit ID. 45 × 25 mm only. */
  layout?: 'standard' | 'flag' | 'wrap';
  /** Flag only: width of the panel that sticks to the tube (8–15 mm, default 13); the rest is split between the two
   *  flag panels, so a narrower tube panel allows a larger flat QR. */
  flagTubeMm?: number;
  /** Wrap only: how many times the QR and Kit ID repeat across the label width (default 3). */
  copies?: number;
};

function esc(s: string) {
  return s.replace(/[\\()]/g, (c) => `\\${c}`);
}

/** Vector QR modules in a box whose top-left corner is (xMm, yTopMm) from the label's top-left. */
function qrOps(qrText: string, xMm: number, yTopMm: number, boxMm: number, hMm: number, dpi?: number) {
  const qr = QRCode.create(qrText, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size;
  let mod = boxMm / (n + 2 * QUIET);
  let ox = xMm, oy = yTopMm;
  if (dpi) {
    const dot = 25.4 / dpi;
    mod = Math.max(1, Math.floor(mod / dot + 1e-9)) * dot;
    const drawn = mod * (n + 2 * QUIET);
    ox = Math.round((xMm + (boxMm - drawn) / 2) / dot) * dot; // centred in the box, on the dot grid
    oy = Math.round((yTopMm + (boxMm - drawn) / 2) / dot) * dot;
  }
  const ops: string[] = ['0 0 0 rg'];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!qr.modules.get(y, x)) continue;
      const px = (ox + (x + QUIET) * mod) * MM;
      const py = (hMm - oy - (y + QUIET + 1) * mod) * MM; // PDF origin is bottom-left
      ops.push(`${px.toFixed(3)} ${py.toFixed(3)} ${(mod * MM).toFixed(3)} ${(mod * MM).toFixed(3)} re`);
    }
  }
  ops.push('f');
  return { ops, modules: n, moduleMm: mod, drawnMm: mod * (n + 2 * QUIET) };
}

/** Kit ID (Helvetica-Bold) and brand (Helvetica) at the existing proportions. */
function textOps(kitId: string, xMm: number, baselineMm: number, availMm: number, hMm: number, gapMm = 4) {
  const size = Math.min(9, (availMm * MM) / (kitId.length * 0.6)); // Helvetica-Bold ~0.6 em per character
  return [
    'BT', `/F1 ${size.toFixed(2)} Tf`, `${(xMm * MM).toFixed(2)} ${((hMm - baselineMm) * MM).toFixed(2)} Td`, `(${esc(kitId)}) Tj`, 'ET',
    'BT', `/F2 ${(size * 0.62).toFixed(2)} Tf`, `${(xMm * MM).toFixed(2)} ${((hMm - baselineMm - gapMm) * MM).toFixed(2)} Td`, '(TRACED MENA) Tj', 'ET',
  ];
}

/** One label: QR on the left (quiet zone included), Kit ID and brand on the right. */
function labelContent(qrText: string, kitId: string, wMm: number, hMm: number, layout: KitLabelLayout = {}): string {
  if (layout.layout === 'flag') return flagContent(qrText, kitId, wMm, hMm, layout);
  if (layout.layout === 'wrap') return wrapContent(qrText, kitId, wMm, hMm, layout);
  const full = hMm - 2 * MARGIN;
  if (layout.qrMm === undefined && layout.dpi === undefined) {
    // Unchanged production layout (byte-identical to the Milestone 4 output).
    const ops = qrOps(qrText, MARGIN, MARGIN, full, hMm).ops;
    const textX = (MARGIN + full + 1.2) * MM;
    const avail = wMm - (MARGIN + full + 1.2) - MARGIN;
    const size = Math.min(9, (avail * MM) / (kitId.length * 0.6));
    ops.push('BT', `/F1 ${size.toFixed(2)} Tf`, `${textX.toFixed(2)} ${((hMm / 2) * MM).toFixed(2)} Td`, `(${esc(kitId)}) Tj`, 'ET');
    ops.push('BT', `/F2 ${(size * 0.62).toFixed(2)} Tf`, `${textX.toFixed(2)} ${((hMm / 2 - 4) * MM).toFixed(2)} Td`, '(TRACED MENA) Tj', 'ET');
    return ops.join('\n');
  }
  const box = layout.qrMm ?? full;
  if (!(box >= 8 && box <= full)) throw new Error(`QR size must be 8–${full.toFixed(1)} mm on this label`);
  const ops = qrOps(qrText, MARGIN, (hMm - box) / 2, box, hMm, layout.dpi).ops; // QR vertically centred
  const textX = MARGIN + box + 1.2;
  ops.push(...textOps(kitId, textX, hMm / 2, wMm - textX - MARGIN, hMm));
  return ops.join('\n');
}

// Flag label on 45 × 25 mm media: [tube panel | flag front | flag back], default 13 | 16 | 16 mm.
export const flagPanelsMm = (tube = 13) => ({ tube, front: (45 - tube) / 2, back: (45 - tube) / 2 });

function flagContent(qrText: string, kitId: string, wMm: number, hMm: number, layout: KitLabelLayout): string {
  if (wMm !== 45 || hMm !== 25) throw new Error('the flag layout is defined for 45 x 25 mm labels');
  if (layout.flagTubeMm !== undefined && !(layout.flagTubeMm >= 8 && layout.flagTubeMm <= 15)) throw new Error('flag tube panel must be 8–15 mm');
  const { tube, front } = flagPanelsMm(layout.flagTubeMm);
  const box = layout.qrMm ?? 15;
  if (!(box >= 8 && box <= front - 1)) throw new Error(`flag QR size must be 8–${front - 1} mm`);
  const ops: string[] = [];
  // Tube panel: Kit ID and brand rotated 90° (reading bottom to top), so the ID stays legible on the tube.
  const rot = Math.min(9, ((hMm - 2 * MARGIN) * MM) / (kitId.length * 0.6));
  ops.push('BT', `/F1 ${rot.toFixed(2)} Tf`, `0 1 -1 0 ${((tube / 2 - 0.4) * MM).toFixed(2)} ${(MARGIN * MM).toFixed(2)} Tm`, `(${esc(kitId)}) Tj`, 'ET');
  ops.push('BT', `/F2 ${(rot * 0.62).toFixed(2)} Tf`, `0 1 -1 0 ${((tube / 2 + 3.4) * MM).toFixed(2)} ${(MARGIN * MM).toFixed(2)} Tm`, '(TRACED MENA) Tj', 'ET');
  // Both flag panels: the same QR (top, centred) with the Kit ID and brand underneath, so either side scans.
  for (const left of [tube, tube + front]) {
    ops.push(...qrOps(qrText, left + (front - box) / 2, 0.8, box, hMm, layout.dpi).ops);
    ops.push(...textOps(kitId, left + 0.9, 0.8 + box + 3.0, front - 1.8, hMm, 2.6));
  }
  // Fold guides: short ticks at the top and bottom edges of each panel boundary (outside the quiet zones).
  ops.push('0 0 0 RG', '0.25 w');
  for (const x of [tube, tube + front]) {
    ops.push(`${(x * MM).toFixed(2)} 0 m ${(x * MM).toFixed(2)} ${(1.0 * MM).toFixed(2)} l S`);
    ops.push(`${(x * MM).toFixed(2)} ${((hMm - 0.6) * MM).toFixed(2)} m ${(x * MM).toFixed(2)} ${(hMm * MM).toFixed(2)} l S`);
  }
  return ops.join('\n');
}

// Wrap-around label on 45 × 25 mm media: `copies` equal cells across the width; each cell holds the Kit ID and brand
// rotated 90° (reading bottom to top, along the tube) and the QR to their right, vertically centred.
const WRAP_MIN_QR = 6;
function wrapContent(qrText: string, kitId: string, wMm: number, hMm: number, layout: KitLabelLayout): string {
  if (wMm !== 45 || hMm !== 25) throw new Error('the wrap layout is defined for 45 x 25 mm labels');
  const box = layout.qrMm ?? 8, copies = layout.copies ?? 3;
  const kitPt = Math.min(8, ((hMm - 2 * MARGIN) * MM) / (kitId.length * 0.6));
  const brandPt = kitPt * 0.62;
  const kitCap = (kitPt * 0.72) / MM, brandCap = (brandPt * 0.72) / MM, gap = 0.9; // Helvetica cap height ~0.72 em
  const colW = kitCap + gap + brandCap, groupW = colW + 0.8 + box, cell = wMm / copies;
  if (!(Number.isInteger(copies) && copies >= 1 && box >= WRAP_MIN_QR && groupW <= cell - 1.6)) throw new Error(`wrap QR size must be ${WRAP_MIN_QR}–${(cell - 1.6 - colW - 0.8).toFixed(1)} mm with ${copies} copies`);
  const kitLen = (kitId.length * 0.6 * kitPt) / MM;
  const yStart = (hMm - kitLen) / 2; // text centred along the tube axis (PDF y, from the bottom)
  const ops: string[] = [];
  for (let i = 0; i < copies; i++) {
    const gx = i * cell + (cell - groupW) / 2;
    ops.push(...qrOps(qrText, gx + colW + 0.8, (hMm - box) / 2, box, hMm, layout.dpi).ops);
    ops.push('BT', `/F1 ${kitPt.toFixed(2)} Tf`, `0 1 -1 0 ${((gx + kitCap) * MM).toFixed(2)} ${(yStart * MM).toFixed(2)} Tm`, `(${esc(kitId)}) Tj`, 'ET');
    ops.push('BT', `/F2 ${brandPt.toFixed(2)} Tf`, `0 1 -1 0 ${((gx + colW) * MM).toFixed(2)} ${(yStart * MM).toFixed(2)} Tm`, '(TRACED MENA) Tj', 'ET');
  }
  return ops.join('\n');
}

/** Raw drawing operators of one label (for composing test sheets); the page is wMm × hMm, origin bottom-left. */
export function kitLabelContent(label: { kitId: string; qrText: string }, size: string, layout: KitLabelLayout = {}) {
  const dims = SIZES[size];
  if (!dims) throw new Error(`unknown label size ${size}`);
  return { ops: labelContent(label.qrText, label.kitId, dims[0], dims[1], layout), wMm: dims[0], hMm: dims[1] };
}

/** QR geometry a layout produces (module count, printed module size and QR size incl. quiet zone). */
export function kitLabelQrGeometry(qrText: string, size: string, layout: KitLabelLayout = {}) {
  const dims = SIZES[size];
  if (!dims) throw new Error(`unknown label size ${size}`);
  const box = layout.qrMm ?? (layout.layout === 'flag' ? 15 : layout.layout === 'wrap' ? 8 : dims[1] - 2 * MARGIN);
  const g = qrOps(qrText, 0, 0, box, dims[1], layout.dpi);
  return { modules: g.modules, quietModules: QUIET, boxMm: box, moduleMm: g.moduleMm, drawnMm: g.drawnMm };
}

/** Builds a minimal PDF 1.4 with one page per label at the exact label size (fonts: built-in Helvetica). */
export function kitLabelsPdf(labels: { kitId: string; qrText: string }[], size: string, layout?: KitLabelLayout): Buffer {
  const dims = SIZES[size];
  if (!dims) throw new Error(`unknown label size ${size}`);
  const [w, h] = dims;
  const objects: string[] = [];
  const add = (body: string) => { objects.push(body); return objects.length; };
  const catalog = add(''); // placeholder, filled below
  const pages = add('');
  const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const kids: number[] = [];
  for (const l of labels) {
    const content = labelContent(l.qrText, l.kitId, w, h, layout);
    const stream = add(`<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${(w * MM).toFixed(3)} ${(h * MM).toFixed(3)}] `
      + `/Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${stream} 0 R >>`));
  }
  // No scaling hint for print dialogs ("Actual size").
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pages} 0 R /ViewerPreferences << /PrintScaling /None >> >>`;
  objects[pages - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n%âãÏÓ\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => { offsets.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

// ---- Admin portal options (7 Dec 2026): named layouts and printer resolutions for the 45 x 25 mm label ----------
export const KIT_LABEL_LAYOUTS = ['original', 'qr18', 'qr15', 'qr12', 'qr8', 'qr6', 'flagA', 'flagB'] as const;
export const KIT_LABEL_RESOLUTIONS = ['exact', '203', '300'] as const;
export type KitLabelLayoutId = (typeof KIT_LABEL_LAYOUTS)[number];
export type KitLabelResolution = (typeof KIT_LABEL_RESOLUTIONS)[number];
/** The sizes a named layout applies to (the variants are defined for 45 x 25 mm media only). */
export const LAYOUT_SIZES = ['45x25'] as const;

const NAMED: Record<KitLabelLayoutId, { nominalMm: number; flag: boolean; wrap?: boolean; opts: KitLabelLayout }> = {
  original: { nominalMm: 22.6, flag: false, opts: {} },
  qr18: { nominalMm: 18, flag: false, opts: { qrMm: 18 } },
  qr15: { nominalMm: 15, flag: false, opts: { qrMm: 15 } },
  qr12: { nominalMm: 12, flag: false, opts: { qrMm: 12 } },
  qr8: { nominalMm: 8, flag: false, wrap: true, opts: { layout: 'wrap', qrMm: 8 } },
  qr6: { nominalMm: 6, flag: false, wrap: true, opts: { layout: 'wrap', qrMm: 6 } },
  flagA: { nominalMm: 15, flag: true, opts: { layout: 'flag', qrMm: 15 } },
  flagB: { nominalMm: 17, flag: true, opts: { layout: 'flag', flagTubeMm: 9, qrMm: 17 } },
};

/** Renderer options of a named layout at a resolution. "original" + "exact" is {} (the unchanged default layout). */
export function kitLabelLayoutOptions(layout: KitLabelLayoutId = 'original', resolution: KitLabelResolution = 'exact'): KitLabelLayout {
  const base = NAMED[layout];
  if (!base) throw new Error(`unknown layout ${layout}`);
  return resolution === 'exact' ? { ...base.opts } : { ...base.opts, dpi: Number(resolution) };
}

/** True when the selection is the unchanged default (what every size printed before 7 Dec 2026). */
export const isDefaultKitLabelLayout = (layout?: string, resolution?: string) => (layout ?? 'original') === 'original' && (resolution ?? 'exact') === 'exact';

/** Every named layout with its actual QR geometry at every resolution, for the admin portal to show. */
export function kitLabelLayoutCatalog(qrText: string, size = '45x25') {
  return KIT_LABEL_LAYOUTS.map((id) => ({
    id, nominalMm: NAMED[id].nominalMm, flag: NAMED[id].flag,
    ...(NAMED[id].wrap ? { wrap: true, copies: NAMED[id].opts.copies ?? 3 } : {}),
    ...(NAMED[id].flag ? { tubePanelMm: NAMED[id].opts.flagTubeMm ?? 13, flagPanelMm: flagPanelsMm(NAMED[id].opts.flagTubeMm).front } : {}),
    resolutions: Object.fromEntries(KIT_LABEL_RESOLUTIONS.map((r) => {
      const g = kitLabelQrGeometry(qrText, size, kitLabelLayoutOptions(id, r));
      return [r, { drawnMm: +g.drawnMm.toFixed(2), moduleMm: +g.moduleMm.toFixed(4), dotsPerModule: r === 'exact' ? null : Math.round(g.moduleMm / (25.4 / Number(r))) }];
    })),
  }));
}

/** The same label as an SVG at its physical size (for the on-screen preview and browser printing). It is converted from
 *  the PDF drawing operators, so the preview, the browser print and the PDF share one geometry. */
export function kitLabelSvg(label: { kitId: string; qrText: string }, size: string, layout: KitLabelLayout = {}): string {
  const { ops, wMm, hMm } = kitLabelContent(label, size, layout);
  const W = wMm * MM, H = hMm * MM;
  const n = (v: number) => +v.toFixed(3);
  const xmlEsc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  const rects: string[] = [], out: string[] = [];
  let font = 'F1', fs = 9, tm: number[] | null = null;
  for (const line of ops.split('\n')) {
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^(-?[\d.]+) (-?[\d.]+) ([\d.]+) ([\d.]+) re$/))) {
      const [x, y, w, h] = m.slice(1).map(Number) as [number, number, number, number];
      rects.push(`M${n(x)} ${n(H - y - h)}h${n(w)}v${n(h)}h${n(-w)}z`);
    } else if ((m = line.match(/^\/(F[12]) ([\d.]+) Tf$/))) { font = m[1]!; fs = Number(m[2]); }
    else if ((m = line.match(/^(-?[\d.]+) (-?[\d.]+) Td$/))) tm = [1, 0, 0, 1, Number(m[1]), Number(m[2])];
    else if ((m = line.match(/^(-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) Tm$/))) tm = m.slice(1).map(Number);
    else if ((m = line.match(/^\((.*)\) Tj$/)) && tm) {
      const text = m[1]!.replace(/\\([\\()])/g, '$1');
      const [a, b, , , e, f] = tm as [number, number, number, number, number, number];
      const angle = Math.round((Math.atan2(b, a) * 180) / Math.PI);
      out.push(`<text x="${n(e)}" y="${n(H - f)}"${angle ? ` transform="rotate(${-angle} ${n(e)} ${n(H - f)})"` : ''} font-family="Helvetica, Arial, sans-serif" font-size="${fs}"${font === 'F1' ? ' font-weight="700"' : ''}>${xmlEsc(text)}</text>`);
    } else if ((m = line.match(/^(-?[\d.]+) (-?[\d.]+) m (-?[\d.]+) (-?[\d.]+) l S$/))) {
      const [x1, y1, x2, y2] = m.slice(1).map(Number) as [number, number, number, number];
      out.push(`<line x1="${n(x1)}" y1="${n(H - y1)}" x2="${n(x2)}" y2="${n(H - y2)}" stroke="#000" stroke-width="0.25"/>`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${wMm}mm" height="${hMm}mm" viewBox="0 0 ${n(W)} ${n(H)}" shape-rendering="crispEdges">`
    + `<rect width="100%" height="100%" fill="#fff"/><path fill="#000" d="${rects.join('')}"/>${out.join('')}</svg>`;
}
