// Phase 9 Milestone 4: actual-size kit label PDF (one page per label) for download and printing without scaling.
// The QR is the kit's OWN permanent QR (opaque k1_ reference URL, decrypted from the kit row), drawn as vector modules
// with a 4-module quiet zone; the only text is the Kit ID and "TRACED MENA". No personal, medical or consent data.
// The 45 × 25 mm size is for the owner's 1.7 mL tube trial and is NOT physically validated.
import QRCode from 'qrcode';

const MM = 72 / 25.4; // PDF points per millimetre
const SIZES: Record<string, [number, number]> = { '45x25': [45, 25], '50x30': [50, 30], '50x25': [50, 25], '62x29': [62, 29] };

function esc(s: string) {
  return s.replace(/[\\()]/g, (c) => `\\${c}`);
}

/** One label: QR on the left (quiet zone included), Kit ID and brand on the right. */
function labelContent(qrText: string, kitId: string, wMm: number, hMm: number): string {
  const qr = QRCode.create(qrText, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size;
  const quiet = 4;
  const margin = 1.2; // mm from the label edge
  const box = hMm - 2 * margin; // QR square incl. quiet zone
  const mod = box / (n + 2 * quiet);
  const ops: string[] = ['0 0 0 rg'];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!qr.modules.get(y, x)) continue;
      const px = (margin + (x + quiet) * mod) * MM;
      const py = (hMm - margin - (y + quiet + 1) * mod) * MM; // PDF origin is bottom-left
      ops.push(`${px.toFixed(3)} ${py.toFixed(3)} ${(mod * MM).toFixed(3)} ${(mod * MM).toFixed(3)} re`);
    }
  }
  ops.push('f');
  const textX = (margin + box + 1.2) * MM;
  const avail = wMm - (margin + box + 1.2) - margin;
  const size = Math.min(9, (avail * MM) / (kitId.length * 0.6)); // Helvetica-Bold ~0.6 em per character
  ops.push('BT', `/F1 ${size.toFixed(2)} Tf`, `${textX.toFixed(2)} ${((hMm / 2) * MM).toFixed(2)} Td`, `(${esc(kitId)}) Tj`, 'ET');
  ops.push('BT', `/F2 ${(size * 0.62).toFixed(2)} Tf`, `${textX.toFixed(2)} ${((hMm / 2 - 4) * MM).toFixed(2)} Td`, '(TRACED MENA) Tj', 'ET');
  return ops.join('\n');
}

/** Builds a minimal PDF 1.4 with one page per label at the exact label size (fonts: built-in Helvetica). */
export function kitLabelsPdf(labels: { kitId: string; qrText: string }[], size: string): Buffer {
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
    const content = labelContent(l.qrText, l.kitId, w, h);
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
