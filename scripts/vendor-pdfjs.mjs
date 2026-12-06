// Copies the pdf.js viewer build (pdfjs-dist, Apache-2.0) into dist/portal/vendor/pdfjs so the portal serves it from
// its own origin (CSP script-src/worker-src 'self'). Run after changing the pdfjs-dist version: node scripts/vendor-pdfjs.mjs
import { copyFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
const from = path.resolve('node_modules/pdfjs-dist');
const to = path.resolve('dist/portal/vendor/pdfjs');
mkdirSync(to, { recursive: true });
for (const f of ['build/pdf.min.mjs', 'build/pdf.worker.min.mjs', 'LICENSE']) copyFileSync(path.join(from, f), path.join(to, path.basename(f)));
console.log('pdf.js vendored into dist/portal/vendor/pdfjs');
