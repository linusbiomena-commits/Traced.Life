// Phase 9 Milestone 4: actual-size kit label PDF (one page per label) for download and printing without scaling.
// The QR is the kit's OWN permanent QR (opaque k1_ reference URL, decrypted from the kit row), drawn as vector modules
// with a 4-module quiet zone; the only text is the Kit ID and "TRACED MENA". No personal, medical or consent data.
// The 45 × 25 mm size is for the owner's 1.7 mL tube trial and is NOT physically validated.
//
// 7 Dec 2026 (physical tube test): the full-height QR (22.6 mm) scanned flat but not on the curved tube. Optional
// layout settings below produce SMALLER-QR TEST VARIANTS (18 / 15 / 12 mm including the quiet zone) and a fold-over
// FLAG label. They change only the drawing: same QR content, same Kit ID, same 45 × 25 mm page. The default layout
// (no options) is unchanged byte for byte, and no variant is offered in the admin portal until the owner confirms
// a size by physical scanning.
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
  layout?: 'standard' | 'flag';
  /** Flag only: width of the panel that sticks to the tube (8–15 mm, default 13); the rest is split between the two
   *  flag panels, so a narrower tube panel allows a larger flat QR. */
  flagTubeMm?: number;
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
  const box = layout.qrMm ?? (layout.layout === 'flag' ? 15 : dims[1] - 2 * MARGIN);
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
