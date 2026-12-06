import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import QRCode from 'qrcode';

// Builds a .y4m video (the format Chromium/Edge accept for --use-file-for-fake-video-capture)
// so browser tests exercise the real camera → decode path with a known QR code.

export const FAKE_CAMERA_FILE = 'test-results/fake-camera.y4m';
const W = 640;
const H = 480;

type Rgb = [number, number, number];

/** Encodes one 4:2:0 frame from a pixel function. */
function yuvFrame(rgba: (x: number, y: number) => Rgb): Buffer {
  const y = Buffer.alloc(W * H);
  const u = Buffer.alloc((W / 2) * (H / 2));
  const v = Buffer.alloc((W / 2) * (H / 2));
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const [r, g, b] = rgba(i, j);
      y[j * W + i] = Math.max(0, Math.min(255, Math.round(0.299 * r + 0.587 * g + 0.114 * b)));
      if (i % 2 === 0 && j % 2 === 0) {
        const k = (j / 2) * (W / 2) + i / 2;
        u[k] = Math.max(0, Math.min(255, Math.round(-0.169 * r - 0.331 * g + 0.5 * b + 128)));
        v[k] = Math.max(0, Math.min(255, Math.round(0.5 * r - 0.419 * g - 0.081 * b + 128)));
      }
    }
  }
  return Buffer.concat([Buffer.from('FRAME\n'), y, u, v]);
}

function y4m(frames: Buffer[]): Buffer {
  return Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`), ...frames]);
}

/** A plain grey frame (no QR) — what the fake camera shows until a test sets a code. */
export function writeBlankCamera(file = FAKE_CAMERA_FILE): void {
  const grey = yuvFrame(() => [200, 200, 200]);
  writeFileSync(file, y4m([grey, grey]));
}

// A phone held up to the camera is never perfectly still or square. A perfectly axis-aligned, noise-free frame of
// some codes (about 6% of random customer tokens, measured with the same ZXing decoder the page loads) is never
// decoded, and a video repeating that one frame then fails every attempt: the source of the intermittent camera
// test failures. The video therefore shows the card at small tilts, like a hand; every frame is the same code.
// With these angles every one of 600 random tokens (English and Arabic links) decoded in at least one frame.
const HAND_TILT_DEGREES = [0, 3, -2, 5, -4, 1.5, -6, 4];

/** Writes a camera video showing `text` as a QR code on a white card, held at small tilts. */
export async function writeQrCamera(text: string, file = FAKE_CAMERA_FILE): Promise<void> {
  const png = PNG.sync.read(await QRCode.toBuffer(text, { errorCorrectionLevel: 'M', margin: 4, width: 360 }));
  const frames = HAND_TILT_DEGREES.map((deg) => {
    const ca = Math.cos((deg * Math.PI) / 180);
    const sa = Math.sin((deg * Math.PI) / 180);
    return yuvFrame((x, y) => {
      // rotate about the frame centre, sample the card image (nearest pixel)
      const px = Math.floor(ca * (x - W / 2) + sa * (y - H / 2) + png.width / 2);
      const py = Math.floor(-sa * (x - W / 2) + ca * (y - H / 2) + png.height / 2);
      if (px < 0 || py < 0 || px >= png.width || py >= png.height) return [255, 255, 255];
      const k = (py * png.width + px) * 4;
      return [png.data[k]!, png.data[k + 1]!, png.data[k + 2]!];
    });
  });
  writeFileSync(file, y4m(frames));
}

/**
 * Phase 7 (root cause of the intermittent camera failures): Edge opens the fake-capture file once
 * per browser process and keeps reading the copy it opened, so rewriting the shared file between
 * tests raced with the device already running in the shared browser. Each camera step now gets
 * its own Edge instance whose camera file is written before launch and never changed, with the
 * signed-in session carried over (cookies and local storage). Call close() when done.
 */
export async function cameraPage(from: Page, text: string | null, url: string, opts: { headers?: Record<string, string>; mobile?: boolean } = {}) {
  const file = path.resolve('test-results/cameras', `${randomUUID()}.y4m`);
  mkdirSync(path.dirname(file), { recursive: true });
  if (text === null) writeBlankCamera(file);
  else await writeQrCamera(text, file);
  const browser = await chromium.launch({ channel: 'msedge', args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${file}`] });
  const origin = new URL(from.url()).origin;
  const viewport = from.viewportSize();
  const ctx = await browser.newContext({
    baseURL: origin, permissions: ['camera'], storageState: await from.context().storageState(),
    ...(viewport ? { viewport } : {}), ...(opts.headers ? { extraHTTPHeaders: opts.headers } : {}), ...(opts.mobile ? { isMobile: true, hasTouch: true } : {}),
  });
  const page = await ctx.newPage();
  await page.goto(url);
  return {
    page,
    close: async () => {
      await browser.close().catch(() => {});
      rmSync(file, { force: true });
    },
  };
}
