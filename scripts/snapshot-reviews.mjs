// Owner, 8 Dec 2026: the product page's reviews must not be fetched live from Okendo (a US-store app) by visitors.
// This copies the store's existing published reviews ONCE into dist/media/traced-reviews.json; traced-reviews.js
// then reads that file for "Show More". Text fields only (no review photos, no reviewer email or location).
// Nothing is invented: every entry is a review returned by Okendo for the same product the page already shows.
//
//   node scripts/snapshot-reviews.mjs            refresh the snapshot (sequential requests, 1 s apart)
//   node scripts/snapshot-reviews.mjs --check    exit 1 if the snapshot is missing or malformed

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'dist', 'media', 'traced-reviews.json');
const PAGE = path.join(ROOT, 'dist', 'sa', 'en', 'products', 'test', 'index.html');
const API = 'https://api.okendo.io/v1';
const FIELDS = (r) => ({
  reviewId: r.reviewId, rating: r.rating, title: r.title ?? '', body: r.body ?? '', dateCreated: r.dateCreated,
  isRecommended: !!r.isRecommended, helpfulCount: r.helpfulCount ?? 0, unhelpfulCount: r.unhelpfulCount ?? 0,
  reviewer: { displayName: r.reviewer?.displayName ?? '', isVerified: !!r.reviewer?.isVerified },
});

if (process.argv.includes('--check')) {
  const ok = existsSync(OUT) && (() => { const j = JSON.parse(readFileSync(OUT, 'utf8')); return Array.isArray(j.reviews) && j.reviews.length > 0 && j.reviews.every((r) => r.reviewId && r.rating >= 0 && r.rating <= 5); })();
  if (!ok) { console.error('dist/media/traced-reviews.json is missing or malformed (run node scripts/snapshot-reviews.mjs)'); process.exit(1); }
  console.log(`Review snapshot present (${JSON.parse(readFileSync(OUT, 'utf8')).reviews.length} reviews, no live Okendo calls).`);
  process.exit(0);
}

// The page's embedded Okendo data names the product's review feed; start from its first page.
const html = readFileSync(PAGE, 'utf8');
const data = JSON.parse(html.match(/data-oke-metafield-data="">([\s\S]*?)<\/script>/)[1]);
let next = String(data.reviewsNextUrl).startsWith('/media/') ? null : String(data.reviewsNextUrl).replace(/&lastEvaluated=[^&]*/, '');
if (!next) { const prev = JSON.parse(readFileSync(OUT, 'utf8')); next = prev.source; }
const source = next;
const reviews = []; const seen = new Set();
for (let page = 0; next && page < 50; page++) {
  // curl over IPv4: the Okendo hosts time out from Node over IPv6 on some networks.
  const body = execFileSync('curl', ['-4', '-sS', '-f', '--max-time', '30', '-A', 'tracedmena-site-build', next], { encoding: 'utf8' });
  const j = JSON.parse(body);
  for (const r of j.reviews ?? []) if (!seen.has(r.reviewId)) { seen.add(r.reviewId); reviews.push(FIELDS(r)); }
  next = j.nextUrl ? (/^https?:/.test(j.nextUrl) ? j.nextUrl : API + j.nextUrl) : null;
  await new Promise((r) => setTimeout(r, 1000));
}
writeFileSync(OUT, JSON.stringify({ source, copiedAt: new Date().toISOString().slice(0, 10), reviews }, null, 1) + '\n');
console.log(`Saved ${reviews.length} reviews to dist/media/traced-reviews.json`);
