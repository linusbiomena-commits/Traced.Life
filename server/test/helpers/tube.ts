// 9 Dec 2026: simulated camera view of a kit label wrapped round the 15 mm sample tube (radius 7.5 mm, circumference
// ~47.12 mm). The 45 mm label width goes round the tube; the 25 mm height runs along its axis. A camera looking straight
// at the tube (orthographic) sees label position u = s0 + r·asin(X / r) at horizontal offset X from the tube's centre
// line, so modules are compressed towards the tube's edges, as on the real tube. Shading falls off with the angle.
// Used by the label unit tests (geometry from the PDF operators) and the portal camera tests (browser-rendered SVG).
export const TUBE_RADIUS_MM = 7.5;
export const TUBE_CIRCUMFERENCE_MM = 2 * Math.PI * TUBE_RADIUS_MM;

/** sample(u, v) → grey level 0–255 of the flat label at (u, v) mm from its top-left. */
export type LabelSampler = (uMm: number, vMm: number) => number;

/**
 * Greyscale camera frame (one byte per pixel) of the label on the tube. s0Mm: label position facing the camera;
 * pxPerMm: camera pixels per millimetre at the tube; the label's 25 mm height is centred vertically.
 */
export function tubeFrame(sample: LabelSampler, s0Mm: number, pxPerMm: number, W = 640, H = 480, labelW = 45, labelH = 25): Uint8Array {
  const out = new Uint8Array(W * H);
  const SS = 3; // 3 × 3 supersampling per camera pixel (lens/sensor averaging)
  const r = TUBE_RADIUS_MM;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let acc = 0;
    for (let a = 0; a < SS; a++) for (let b = 0; b < SS; b++) {
      const X = (x + (a + 0.5) / SS - W / 2) / pxPerMm, Y = (y + (b + 0.5) / SS - H / 2) / pxPerMm;
      if (Math.abs(X) >= r) { acc += 70; continue; } // background beside the tube
      const th = Math.asin(X / r);
      const u = (((s0Mm + r * th) % TUBE_CIRCUMFERENCE_MM) + TUBE_CIRCUMFERENCE_MM) % TUBE_CIRCUMFERENCE_MM;
      const v = Y + labelH / 2;
      const g = u < labelW && v >= 0 && v < labelH ? sample(u, v) : 200; // bare tube where there is no label
      acc += g * (0.7 + 0.3 * Math.cos(th));
    }
    out[y * W + x] = Math.round(acc / (SS * SS));
  }
  return out;
}

/** RGBA copy of a greyscale frame (for jsQR / PNG). */
export function greyToRgba(g: Uint8Array): Uint8ClampedArray {
  const o = new Uint8ClampedArray(g.length * 4);
  for (let i = 0; i < g.length; i++) { o[i * 4] = o[i * 4 + 1] = o[i * 4 + 2] = g[i]!; o[i * 4 + 3] = 255; }
  return o;
}
