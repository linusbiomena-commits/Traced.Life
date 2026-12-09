// 7 Dec 2026: smaller-QR test layouts and the flag label for the permanent kit label (45 × 25 mm). The default
// layout must stay byte-identical; the variants change only the drawing (same QR content, same Kit ID, same page).
import { createHash } from 'node:crypto';
import QRCode from 'qrcode';
import jsQRModule from 'jsqr';
import { describe, expect, it } from 'vitest';
import {
  KIT_LABEL_LAYOUTS, KIT_LABEL_RESOLUTIONS, kitLabelContent, kitLabelLayoutOptions, kitLabelQrGeometry, kitLabelSvg, kitLabelsPdf,
} from '../src/modules/identifiers/label-pdf.ts';
import { greyToRgba, TUBE_CIRCUMFERENCE_MM, tubeFrame } from './helpers/tube.ts';

const MM = 72 / 25.4;
// jsqr is CommonJS; under NodeNext its default export arrives as the module object (as in helpers/registration.ts).
type JsQr = (data: Uint8ClampedArray, width: number, height: number) => { data: string } | null;
const jsQR: JsQr = ((jsQRModule as unknown as { default?: JsQr }).default ?? (jsQRModule as unknown as JsQr));
// Synthetic, real-format content (84 characters => QR version 5, 37 × 37 modules), matching no kit.
const label = { kitId: 'TRC-SA-00000', qrText: 'https://www.tracedmena.life/traced/k/#k1_' + 'B'.repeat(43) };

/** Every filled module rectangle of the label (x, y from the top-left, in mm). */
function modules(ops: string, hMm = 25) {
  return [...ops.matchAll(/^(-?[\d.]+) (-?[\d.]+) ([\d.]+) ([\d.]+) re$/gm)].map((m) => {
    const [x, y, w] = [+m[1]! / MM, +m[2]! / MM, +m[3]! / MM];
    return { x, top: hMm - y - w, w };
  });
}
const bbox = (r: { x: number; top: number; w: number }[]) => ({
  x0: Math.min(...r.map((m) => m.x)), y0: Math.min(...r.map((m) => m.top)),
  x1: Math.max(...r.map((m) => m.x + m.w)), y1: Math.max(...r.map((m) => m.top + m.w)),
});

describe('permanent kit label layouts', () => {
  it('the default layout of every size is unchanged byte for byte', () => {
    const expected: Record<string, string> = {
      '45x25': '901981682f18c1fef0a4e6122a65e97782e7d964a7bd650166c27d3460a0fab1',
      '50x30': '81223f760295e10df1e5b098e734bee130d90f3f9fd3054bbea6f3c6a34fed75',
      '50x25': '321044a735b7abb2852f34ea5064d3e0d7b017b6790afd880f76c324a5c73350',
      '62x29': '4abaee4d8da2c1446b8ac441a0c5530a04a6b3650871dd80619e2c327be5c75f',
    };
    for (const [size, hash] of Object.entries(expected)) {
      expect(createHash('sha256').update(kitLabelsPdf([label], size)).digest('hex')).toBe(hash);
      expect(createHash('sha256').update(kitLabelsPdf([label], size, {})).digest('hex')).toBe(hash);
    }
  });

  it.each([18, 15, 12])('a %i mm QR (quiet zone included) on the same 45 x 25 mm page, same modules, vector, black', (s) => {
    const pdf = kitLabelsPdf([label], '45x25', { qrMm: s }).toString('latin1');
    expect(pdf).toContain('/MediaBox [0 0 127.559 70.866]'); // 45 x 25 mm
    expect(pdf).toContain('/PrintScaling /None');
    expect(pdf).not.toMatch(/\/Image|\/XObject/); // vectors only, no bitmap
    const { ops } = kitLabelContent(label, '45x25', { qrMm: s });
    expect(ops.startsWith('0 0 0 rg')).toBe(true); // black modules on the white label
    const qr = QRCode.create(label.qrText, { errorCorrectionLevel: 'M' });
    const rects = modules(ops);
    let dark = 0; for (let i = 0; i < qr.modules.size ** 2; i++) dark += qr.modules.data[i] ? 1 : 0;
    expect(rects).toHaveLength(dark); // exactly the same QR symbol
    const mod = s / (37 + 8);
    const b = bbox(rects);
    expect(b.x1 - b.x0).toBeCloseTo(37 * mod, 2);
    expect(b.x0 - 1.2).toBeCloseTo(4 * mod, 2); // 4-module quiet zone inside the stated size
    expect(b.y0 - (25 - s) / 2).toBeCloseTo(4 * mod, 2); // vertically centred
    expect(ops).toContain('(TRC-SA-00000) Tj');
    expect(ops).toContain('(TRACED MENA) Tj');
    expect(ops.match(/\) Tj/g)).toHaveLength(2); // no other text
  });

  it('dpi alignment prints every module with the same whole number of printer dots and never exceeds the stated size', () => {
    for (const dpi of [203, 300]) for (const s of [18, 15, 12]) {
      const g = kitLabelQrGeometry(label.qrText, '45x25', { qrMm: s, dpi });
      const dots = g.moduleMm / (25.4 / dpi);
      expect(Math.abs(dots - Math.round(dots))).toBeLessThan(1e-9);
      expect(g.drawnMm).toBeLessThanOrEqual(s + 1e-9);
      const rects = modules(kitLabelContent(label, '45x25', { qrMm: s, dpi }).ops);
      for (const r of rects) {
        expect(Math.abs(r.x / (25.4 / dpi) - Math.round(r.x / (25.4 / dpi)))).toBeLessThan(0.01); // on the dot grid
        expect(Math.abs(r.top / (25.4 / dpi) - Math.round(r.top / (25.4 / dpi)))).toBeLessThan(0.01);
      }
    }
    // 203 dpi: the only even-module sizes are 2/3/4 dots => 11.3 / 16.9 / 22.5 mm
    expect(kitLabelQrGeometry(label.qrText, '45x25', { qrMm: 18, dpi: 203 }).drawnMm).toBeCloseTo(16.89, 2);
    expect(kitLabelQrGeometry(label.qrText, '45x25', { qrMm: 12, dpi: 203 }).drawnMm).toBeCloseTo(11.26, 2);
  });

  it('the flag label carries the same QR on both flag panels, the Kit ID three times, and fold ticks', () => {
    for (const opts of [{ layout: 'flag' as const, qrMm: 15 }, { layout: 'flag' as const, flagTubeMm: 9, qrMm: 17 }]) {
      const { ops } = kitLabelContent(label, '45x25', opts);
      const rects = modules(ops);
      const tube = opts.flagTubeMm ?? 13, panel = (45 - tube) / 2;
      const front = rects.filter((r) => r.x < tube + panel), back = rects.filter((r) => r.x >= tube + panel);
      expect(front.length).toBe(back.length);
      expect(bbox(front).x0).toBeGreaterThan(tube); // nothing of the QR on the tube panel
      expect(bbox(back).x1).toBeLessThan(45);
      expect(bbox(front).x1 - bbox(front).x0).toBeCloseTo((opts.qrMm * 37) / 45, 2);
      expect(ops.match(/\(TRC-SA-00000\) Tj/g)).toHaveLength(3);
      expect(ops.match(/ l S/g)).toHaveLength(4);
    }
  });

  it('rejects sizes that do not fit and layouts it does not define', () => {
    expect(() => kitLabelContent(label, '45x25', { qrMm: 23 })).toThrow();
    expect(() => kitLabelContent(label, '45x25', { qrMm: 5 })).toThrow();
    expect(() => kitLabelContent(label, '45x25', { layout: 'flag', qrMm: 16 })).toThrow();
    expect(() => kitLabelContent(label, '50x30', { layout: 'flag' })).toThrow();
    expect(() => kitLabelContent(label, '45x25', { layout: 'flag', flagTubeMm: 20 })).toThrow();
    expect(() => kitLabelContent(label, '45x25', { layout: 'wrap', qrMm: 5 })).toThrow(); // below 6 mm
    expect(() => kitLabelContent(label, '45x25', { layout: 'wrap', qrMm: 10 })).toThrow(); // three copies no longer fit
    expect(() => kitLabelContent(label, '50x30', { layout: 'wrap', qrMm: 8 })).toThrow();
  });
});

describe('named layouts for the admin portal', () => {
  it('maps every named layout and resolution to the renderer options, original + exact to the unchanged default', () => {
    expect(kitLabelLayoutOptions('original', 'exact')).toEqual({});
    expect(kitLabelLayoutOptions('original', '203')).toEqual({ dpi: 203 });
    expect(kitLabelLayoutOptions('qr18', 'exact')).toEqual({ qrMm: 18 });
    expect(kitLabelLayoutOptions('qr12', '300')).toEqual({ qrMm: 12, dpi: 300 });
    expect(kitLabelLayoutOptions('qr8', 'exact')).toEqual({ layout: 'wrap', qrMm: 8 });
    expect(kitLabelLayoutOptions('qr6', '203')).toEqual({ layout: 'wrap', qrMm: 6, dpi: 203 });
    expect(kitLabelLayoutOptions('flagA', 'exact')).toEqual({ layout: 'flag', qrMm: 15 });
    expect(kitLabelLayoutOptions('flagB', '203')).toEqual({ layout: 'flag', flagTubeMm: 9, qrMm: 17, dpi: 203 });
    expect(createHash('sha256').update(kitLabelsPdf([label], '45x25', kitLabelLayoutOptions('original', 'exact'))).digest('hex'))
      .toBe('901981682f18c1fef0a4e6122a65e97782e7d964a7bd650166c27d3460a0fab1');
    for (const l of KIT_LABEL_LAYOUTS) for (const r of KIT_LABEL_RESOLUTIONS) expect(() => kitLabelsPdf([label], '45x25', kitLabelLayoutOptions(l, r))).not.toThrow();
  });

  it('the SVG preview draws exactly the PDF modules and text, at the physical size', () => {
    for (const l of KIT_LABEL_LAYOUTS) for (const r of KIT_LABEL_RESOLUTIONS) {
      const opts = kitLabelLayoutOptions(l, r);
      const svg = kitLabelSvg(label, '45x25', opts);
      expect(svg).toContain('width="45mm" height="25mm" viewBox="0 0 127.559 70.866"');
      const pdfRects = modules(kitLabelContent(label, '45x25', opts).ops);
      const svgRects = [...svg.matchAll(/M(-?[\d.]+) (-?[\d.]+)h([\d.]+)/g)].map((m) => ({ x: +m[1]! / MM, top: +m[2]! / MM, w: +m[3]! / MM }));
      expect(svgRects).toHaveLength(pdfRects.length);
      svgRects.forEach((s, i) => { // same module, same place, within 0.001 mm (3-decimal point rounding)
        const p = pdfRects[i]!;
        expect(Math.max(Math.abs(s.x - p.x), Math.abs(s.top - p.top), Math.abs(s.w - p.w))).toBeLessThan(0.001);
      });
      const flag = l.startsWith('flag'), wrap = l === 'qr8' || l === 'qr6';
      expect(svg.match(/>TRC-SA-00000<\/text>/g)).toHaveLength(flag || wrap ? 3 : 1);
      expect(svg.match(/>TRACED MENA<\/text>/g)).toHaveLength(flag || wrap ? 3 : 1);
      expect(svg.match(/<line /g) ?? []).toHaveLength(flag ? 4 : 0);
    }
    expect(kitLabelSvg({ kitId: 'A<&>', qrText: label.qrText }, '45x25')).toContain('>A&lt;&amp;&gt;</text>');
  });
});

describe('kit label URL (URL structure of 8 Dec 2026)', () => {
  it('new labels carry /sa/en/k/ and keep the same QR size as the earlier /traced/k/ labels (version 5, 37 x 37 at M)', async () => {
    const { kitQrUrl } = await import('../src/modules/identifiers/kits.ts');
    const text = kitQrUrl('https://www.tracedmena.life', 'k1_' + 'B'.repeat(43));
    expect(text).toBe('https://www.tracedmena.life/sa/en/k/#k1_' + 'B'.repeat(43));
    for (const t of [text, label.qrText]) expect(QRCode.create(t, { errorCorrectionLevel: 'M' }).modules.size).toBe(37);
  });
});

// 9 Dec 2026: 8 mm and 6 mm wrap-around layouts for the 15 mm tube (circumference ~47.12 mm).
describe('8 mm and 6 mm wrap-around layouts', () => {
  const qr = QRCode.create(label.qrText, { errorCorrectionLevel: 'M' });
  let dark = 0; for (let i = 0; i < qr.modules.size ** 2; i++) dark += qr.modules.data[i] ? 1 : 0;
  const text = (ops: string) => [...ops.matchAll(/^\/(F[12]) ([\d.]+) Tf\n0 1 -1 0 ([\d.]+) ([\d.]+) Tm\n\((.*)\) Tj$/gm)]
    .map((m) => ({ font: m[1]!, pt: +m[2]!, x: +m[3]! / MM, y: +m[4]! / MM, s: m[5]! }));
  /** Flat label as a sampler (modules only; 0.01 mm grid). */
  const sampler = (ops: string) => {
    const G = 0.01, gw = 4500, grid = new Uint8Array(gw * 2500);
    for (const r of modules(ops)) for (let i = Math.round(r.x / G); i < Math.round((r.x + r.w) / G); i++) for (let j = Math.round(r.top / G); j < Math.round((r.top + r.w) / G); j++) grid[j * gw + i] = 1;
    return (u: number, v: number) => (grid[Math.floor(v / G) * gw + Math.floor(u / G)] ? 25 : 245);
  };

  it.each([[8, 'qr8'], [6, 'qr6']] as const)('%i mm: the same QR three times round the tube, each with its 4-module quiet zone, and the Kit ID along the tube', (s, id) => {
    for (const r of KIT_LABEL_RESOLUTIONS) {
      const opts = kitLabelLayoutOptions(id, r);
      const { ops } = kitLabelContent(label, '45x25', opts);
      const pdf = kitLabelsPdf([label], '45x25', opts).toString('latin1');
      expect(pdf).toContain('/MediaBox [0 0 127.559 70.866]');
      expect(pdf).not.toMatch(/\/Image|\/XObject/);
      const g = kitLabelQrGeometry(label.qrText, '45x25', opts);
      expect(g.drawnMm).toBeLessThanOrEqual(s + 1e-9);
      if (r !== 'exact') expect(Math.abs(g.moduleMm / (25.4 / +r) - Math.round(g.moduleMm / (25.4 / +r)))).toBeLessThan(1e-9);
      const rects = modules(ops);
      expect(rects).toHaveLength(3 * dark); // exactly three copies of the same symbol
      const copies = [0, 1, 2].map((i) => rects.slice(i * dark, (i + 1) * dark));
      const t = text(ops);
      expect(t.filter((x) => x.s === 'TRC-SA-00000')).toHaveLength(3);
      expect(t.filter((x) => x.s === 'TRACED MENA')).toHaveLength(3);
      expect(ops.match(/\) Tj/g)).toHaveLength(6); // nothing else printed
      copies.forEach((c, i) => {
        const b = bbox(c);
        expect(b.x1 - b.x0).toBeCloseTo(37 * g.moduleMm, 3); // same size, same symbol (relative to the first copy)
        c.forEach((m, k) => { expect(m.x - b.x0).toBeCloseTo(copies[0]![k]!.x - bbox(copies[0]!).x0, 3); expect(m.top).toBeCloseTo(copies[0]![k]!.top, 3); });
        expect(Math.abs(b.y0 + b.y1 - 25)).toBeLessThan(0.2); // vertically centred (within half a printer dot each way)
        const quiet = 4 * g.moduleMm;
        const kit = t.filter((x) => x.s === 'TRC-SA-00000')[i]!, brand = t.filter((x) => x.s === 'TRACED MENA')[i]!;
        expect(b.x0 - quiet).toBeGreaterThan(brand.x + 0.3); // own text column ends before the quiet zone
        const next = t.filter((x) => x.s === 'TRC-SA-00000')[i + 1];
        if (next) expect(b.x1 + quiet).toBeLessThan(next.x - (next.pt * 0.72) / MM); // next copy's Kit ID after the quiet zone
        expect(kit.pt).toBe(8); // Kit ID 8 pt bold (cap height ~2 mm), running along the tube axis
        expect(kit.y).toBeGreaterThanOrEqual(1.2);
        expect(kit.y + (12 * 0.6 * kit.pt) / MM).toBeLessThanOrEqual(25 - 1.2);
        expect(kit.x - (kit.pt * 0.72) / MM).toBeGreaterThan(0.8); // inside the label
        expect(b.x1 + quiet).toBeLessThan(45 - 0.8);
      });
      // Copies about a third of the tube apart (115° at 15 mm), so one faces the camera wherever the tube is turned.
      const centres = copies.map((c) => (bbox(c).x0 + bbox(c).x1) / 2);
      expect(Math.abs(centres[1]! - centres[0]! - 15)).toBeLessThan(0.15);
      expect(((centres[1]! - centres[0]!) / TUBE_CIRCUMFERENCE_MM) * 360).toBeGreaterThan(110);
    }
  });

  it.each(['qr8', 'qr6'] as const)('%s decodes flat and wrapped round the 15 mm tube, at every printer resolution', (id) => {
    for (const r of KIT_LABEL_RESOLUTIONS) {
      const { ops } = kitLabelContent(label, '45x25', kitLabelLayoutOptions(id, r));
      const sample = sampler(ops);
      const mid = bbox(modules(ops).slice(dark, 2 * dark));
      const centre = (mid.x0 + mid.x1) / 2;
      // 28 camera pixels per mm at the tube (e.g. a 640-pixel frame 23 mm wide: a phone camera close to the tube).
      const curved = tubeFrame(sample, centre, 28);
      expect(jsQR(greyToRgba(curved), 640, 480)?.data, `${id} ${r} on the tube`).toBe(label.qrText);
    }
  });
});
