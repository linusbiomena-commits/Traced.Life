// Owner, 8 Dec 2026: every image the public site shows is served from tracedmena.life, not from the US store
// (traced.life), Shopify's CDN or the review/video widget hosts. Images are copied once into dist/media/ (Vercel,
// public marketing images, no personal data) and every reference in the pages is rewritten to the copy.
//
//   node scripts/localize-external-images.mjs           download missing copies, rewrite references
//   node scripts/localize-external-images.mjs --check   exit 1 if an external image reference or a copy is missing
//
// Copies are named by the SHA-256 of their source URL; scripts/external-images.json records source → copy with the
// content hash and size. A download is accepted only with HTTP 200, an image content type and matching file magic.
// Not images and deliberately left alone: the Reelup tracking pixel and the Okendo widget's icon FONT (.svg font).
// Videos and widget scripts are not images and stay where they are.

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { setDefaultResultOrder } from 'node:dns';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const MEDIA = path.join(DIST, 'media');
const MANIFEST = path.join(ROOT, 'scripts', 'external-images.json');
const ORIGIN = 'https://www.tracedmena.life';
const check = process.argv.includes('--check');

const SKIP = [/^https:\/\/cdn-v2\.reelup\.io\/track\.png$/, /^https:\/\/cdn-static\.okendo\.io\/reviews-widget-plus\/fonts?\//, /oke-widget-icons\.[0-9a-f]+\.svg$/];
// Absolute or protocol-relative URL, plain or JSON-escaped, ending in an image extension (optional query).
const RE = /(?:https?:)?(?:\\?\/){2}([a-z0-9.-]+\.[a-z]{2,})((?:\\?\/[^\s"'()<>,\\]*)*?\.(?:png|jpe?g|webp|svg|gif|avif))(\?(?:[^\s"'()<>,\\]|\\u0026)*)?/gi;
const MAGIC = {
  jpg: (b) => b[0] === 0xff && b[1] === 0xd8,
  png: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  gif: (b) => b.subarray(0, 4).toString('latin1') === 'GIF8',
  webp: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  svg: (b) => /<svg[\s>]/i.test(b.subarray(0, 4096).toString('utf8')) && !/<script|on[a-z]+\s*=|javascript:/i.test(b.toString('utf8')),
  avif: (b) => b.subarray(4, 12).toString('latin1').startsWith('ftypavi'),
};

const files = [];
(function walk(d) {
  for (const e of readdirSync(d)) {
    const p = path.join(d, e);
    if (statSync(p).isDirectory()) { if (p !== path.join(DIST, 'portal') && p !== MEDIA) walk(p); } else if (/\.(html|css|js)$/.test(e)) files.push(p);
  }
})(DIST);
for (const e of readdirSync(MEDIA)) if (/\.(css|js)$/.test(e)) files.push(path.join(MEDIA, e));

// Okendo serves review photos only with a size (?d=WxH): its query is part of the image. Other hosts' queries are
// cache keys or resize hints and are dropped (the original is copied).
const SIZED = /^media-dynamic\.okendo\.io$/i;
const source = (host, p, q) => `https://${host.toLowerCase()}${p.replace(/\\\//g, '/')}${SIZED.test(host) && q ? q.replace(/\\u0026/g, '&') : ''}`;
setDefaultResultOrder('ipv4first'); // the Okendo image host times out over IPv6 from some networks
const skipped = (u) => SKIP.some((re) => re.test(u)) || /(^|\.)tracedmena\.life$/.test(new URL(u).hostname);
const localName = (u) => `${createHash('sha256').update(u).digest('hex').slice(0, 20)}.${new URL(u).pathname.split('.').pop().toLowerCase().replace('jpeg', 'jpg')}`;

/** fetch() with retries; falls back to curl over IPv4 (some image hosts time out from Node on some networks). */
async function download(u) {
  let lastError = 'unknown';
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const r = await fetch(u, { redirect: 'follow', headers: { 'user-agent': 'tracedmena-site-build' }, signal: AbortSignal.timeout(30_000) });
      return { status: r.status, type: r.headers.get('content-type') ?? '', body: Buffer.from(await r.arrayBuffer()) };
    } catch (err) { lastError = err.cause?.code ?? err.message; }
  }
  const tmp = path.join(tmpdir(), `traced-img-${process.pid}-${Date.now()}`);
  try {
    const meta = execFileSync('curl', ['-4', '-sS', '-L', '--max-time', '60', '-A', 'tracedmena-site-build', '-o', tmp, '-w', '%{http_code} %{content_type}', u], { encoding: 'utf8' });
    const [code, type = ''] = meta.trim().split(' ');
    return { status: Number(code), type, body: readFileSync(tmp) };
  } catch (err) { return { error: `${lastError}; curl: ${err.message.split('\n')[0]}` }; } finally { rmSync(tmp, { force: true }); }
}

const manifest = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, 'utf8')) : {};
const wanted = new Set();
for (const f of files) for (const m of readFileSync(f, 'utf8').matchAll(RE)) { const u = source(m[1], m[2], m[3]); if (!skipped(u)) wanted.add(u); }

const problems = [];
for (const u of [...wanted].sort()) {
  const name = manifest[u]?.file ?? localName(u);
  if (existsSync(path.join(MEDIA, name))) { manifest[u] ??= { file: name }; continue; }
  if (check) { problems.push(`no copy for ${u}`); continue; }
  const got = await download(u);
  if (got.error) { problems.push(`could not download ${u}: ${got.error}`); continue; }
  const { status, type, body } = got;
  const res = { status };
  // The store can deliver a ".png" URL as JPEG (format negotiation): the copy is named by its real format.
  const ext = Object.keys(MAGIC).find((k) => MAGIC[k](body));
  if (res.status !== 200 || !/^image\//.test(type) || body.length > 20 * 1024 * 1024 || !ext) {
    problems.push(`refused ${u}: HTTP ${res.status}, ${type}, ${body.length} bytes`); continue;
  }
  const file = name.replace(/\.[a-z]+$/, `.${ext}`);
  writeFileSync(path.join(MEDIA, file), body);
  manifest[u] = { file, sha256: createHash('sha256').update(body).digest('hex'), bytes: body.length };
  console.log(`copied ${u} → /media/${file} (${(body.length / 1024).toFixed(0)} KB)`);
}

let changed = 0; let remaining = 0;
for (const f of files) {
  const before = readFileSync(f, 'utf8');
  const after = before.replace(RE, (all, host, p, _q, offset, str) => {
    const u = source(host, p, _q);
    if (skipped(u) || !manifest[u] || !existsSync(path.join(MEDIA, manifest[u].file))) { if (!skipped(u)) remaining++; return all; }
    const local = `/media/${manifest[u].file}`;
    if (all.includes('\\/')) return `${ORIGIN}${local}`.replace(/\//g, '\\/'); // JSON-escaped (schema.org, widget data)
    const lead = str.slice(Math.max(0, offset - 40), offset);
    // Page images and CSS load from this origin; meta tags and JSON data need an absolute URL.
    return /(?:\b(?:src|srcset|href)=["']|url\(["']?|,\s*)$/i.test(lead) ? local : `${ORIGIN}${local}`;
  });
  if (after !== before) { changed++; if (!check) writeFileSync(f, after); }
}
if (!check) writeFileSync(MANIFEST, JSON.stringify(Object.fromEntries(Object.entries(manifest).sort()), null, 2) + '\n');

if (check && (changed || problems.length)) {
  for (const p of problems) console.error(p);
  if (changed) console.error(`${changed} file(s) still reference external images`);
  process.exit(1);
}
if (problems.length) { for (const p of problems) console.error(p); process.exit(1); }
console.log(check ? `All images are served from tracedmena.life (${Object.keys(manifest).length} copies).`
  : `${wanted.size} image(s) localized; ${changed} file(s) rewritten; ${remaining} reference(s) left.`);
