// Owner, 8 Dec 2026: "Remove Legacy US Shopify Dependencies and Trackers". The public pages were copied from the US
// Shopify store (traced.life) and still carried its storefront code: cart/checkout, Shop Pay, Shopify analytics
// (Trekkie, Monorail, web-pixels), Microsoft Clarity, Klaviyo stubs, Seal Subscriptions, GoAffPro, ReelUp, a form
// hijack left by the copy tool and the Okendo widget bootstrap. This removes them from every public page and keeps
// what the pages show:
//   - Okendo review styling, icon font and the policy-page stylesheet are copied to /media (scripts/external-assets.json);
//   - reviews come from /media/traced-reviews.json (scripts/snapshot-reviews.mjs), not live from Okendo;
//   - the YouTube video becomes a click-to-play facade (/youtube-embed.js): nothing loads from YouTube until a visitor
//     presses play, then the privacy-enhanced youtube-nocookie.com player is used;
//   - the theme script reads window.Shopify.routes.root and .currency.active: a local stub keeps those two values
//     (no shop name, IDs or tokens).
//
//   node scripts/remove-legacy-store.mjs           apply (downloads the few assets above once)
//   node scripts/remove-legacy-store.mjs --check   exit 1 if any page still carries a removed service

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const MEDIA = path.join(DIST, 'media');
const MANIFEST = path.join(ROOT, 'scripts', 'external-assets.json');
const check = process.argv.includes('--check');

// ---- pages: every HTML page outside the portal app and /media
const PORTAL = /^sa[\\/](?:en|ar)[\\/](?:account|staff|admin|lab|c|s|k)(?:[\\/]|$)|^portal(?:[\\/]|$)|^media(?:[\\/]|$)/;
const pages = [];
(function walk(d) {
  for (const e of readdirSync(d)) {
    const p = path.join(d, e); const rel = path.relative(DIST, p);
    if (statSync(p).isDirectory()) { if (!PORTAL.test(rel + path.sep)) walk(p); } else if (e.endsWith('.html')) pages.push(p);
  }
})(DIST);

// ---- assets the pages still need, copied once
const ASSETS = {
  'https://cdn-static.okendo.io/reviews-widget-plus-css-bundles/0-98-0/reviews-widget.e9fc3ba6212332c757f0c4b488a032e8.css': 'okendo-reviews-widget-0-98-0.css',
  'https://cdn-static.okendo.io/reviews-widget-plus/fonts/oke-widget-icons.ttf': 'oke-widget-icons.ttf',
  'https://cdn-static.okendo.io/reviews-widget-plus/fonts/oke-widget-icons.woff': 'oke-widget-icons.woff',
  'https://cdn-static.okendo.io/reviews-widget-plus/img/oke-widget-icons.bc0d6b0a.svg': 'oke-widget-icons.bc0d6b0a.svg',
  'https://traced.life/cdn/shopifycloud/storefront/assets/storefront/policy-0e156355.css': 'shopify-policy-0e156355.css',
  'https://i.ytimg.com/vi/SmSiFu1V3ts/hqdefault.jpg': 'youtube-SmSiFu1V3ts.jpg',
};
const TYPES = { css: /^text\/css/, ttf: /font|octet-stream/, woff: /font|octet-stream/, svg: /^image\/svg/, jpg: /^image\/jpeg/ };
const manifest = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, 'utf8')) : {};
const problems = [];
for (const [url, file] of Object.entries(ASSETS)) {
  if (existsSync(path.join(MEDIA, file))) { manifest[url] ??= { file }; continue; }
  if (check) { problems.push(`no copy of ${url}`); continue; }
  const tmp = path.join(tmpdir(), `traced-asset-${process.pid}-${Date.now()}`);
  try {
    const meta = execFileSync('curl', ['-4', '-sS', '-L', '--max-time', '60', '-A', 'tracedmena-site-build', '-o', tmp, '-w', '%{http_code} %{content_type}', url], { encoding: 'utf8' });
    const [code, type = ''] = meta.trim().split(' ');
    const body = readFileSync(tmp);
    const ext = file.split('.').pop();
    if (code !== '200' || !TYPES[ext].test(type) || body.length > 5 * 1024 * 1024 || (ext === 'svg' && /<script|\son[a-z]+\s*=|javascript:/i.test(body.toString('utf8')))) {
      problems.push(`refused ${url}: HTTP ${code}, ${type}, ${body.length} bytes`); continue;
    }
    writeFileSync(path.join(MEDIA, file), body);
    manifest[url] = { file, sha256: createHash('sha256').update(body).digest('hex'), bytes: body.length };
    console.log(`copied ${url} → /media/${file}`);
  } finally { rmSync(tmp, { force: true }); }
}
if (problems.length) { for (const p of problems) console.error(p); process.exit(1); }
if (!check) writeFileSync(MANIFEST, JSON.stringify(Object.fromEntries(Object.entries(manifest).sort()), null, 2) + '\n');

// ---- what goes
const STORE_HOST = /^(?:https?:)?\/\/(?:www\.)?(?:traced\.life|cdn\.shopify\.com|shop\.app|monorail-edge\.shopifysvc\.com|[a-z0-9-]+\.myshopify\.com)\b/i;
const SCRIPT_IDS = /\bid=["'](?:shopify-features|shop-js-analytics|captcha-bootstrap|shopify-cfh-end|okeReferralSettings|oke-reviews-settings|viewed_product)["']/i;
const SCRIPT_MARKERS = [
  'shopify.content_for_header', 'Shopify.shop =', '(o.Shopify=o.Shopify||{}).modules', 't.loadFeatures=n()', 'window.ShopifyPay',
  'SignInWithShop', 'shopifycloud/shop-js', 'featureAssets', 'sealsubscriptions', 'ShopifyPaypalV4VisibilityTracking',
  'sf_private_access_tokens', 'Shopify.MCP', 'webmcp_adapter', 'Video commerce powered by ReelUp', 'reelup.io', 'window.REELUP',
  '_klOnsite', 'klaviyoReviewsProductDesignMode', 'clarity.ms', 'monorail-edge', '__TREKKIE_SHIM_QUEUE', 'wpmLoader',
  'ShopifyAnalytics', 'gfp_customer', 'goaffpro', '__replicaOriginal',
];
const STUB_ID = 'traced-theme-config';
const STUB = `<script id="${STUB_ID}">window.Shopify={routes:{root:"/"},currency:{active:"USD",rate:"1.0"}};</script>`;

const YT = /<iframe\b[^>]*\bsrc="https:\/\/www\.youtube(?:-nocookie)?\.com\/embed\/([A-Za-z0-9_-]{11})[^"]*"[^>]*><\/iframe>/g;
const ytFacade = (id, ar) => `<span class="traced-yt" data-yt-id="${id}" style="display:block;position:relative;max-width:560px;aspect-ratio:16/9;background:#000;border-radius:8px;overflow:hidden">` +
  `<button type="button" aria-label="${ar ? 'تشغيل الفيديو (يُحمَّل من YouTube)' : 'Play video (loads from YouTube)'}" style="all:unset;cursor:pointer;display:block;width:100%;height:100%">` +
  `<img src="/media/youtube-${id}.jpg" alt="" loading="lazy" style="width:100%;height:100%;object-fit:cover;display:block;margin:0">` +
  `<span aria-hidden="true" style="position:absolute;left:50%;top:50%;width:68px;height:48px;margin:-24px 0 0 -34px;background:#212121cc;border-radius:12px"><span style="position:absolute;left:27px;top:14px;border-style:solid;border-width:10px 0 10px 18px;border-color:transparent transparent transparent #fff"></span></span>` +
  `</button></span>`;

function clean(html, rel) {
  const ar = /^sa[\\/]ar[\\/]/.test(rel);
  let out = html;
  // scripts
  out = out.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>\s*/gi, (all, attrs, body) => {
    if (new RegExp(`id="${STUB_ID}"`).test(attrs)) return all;
    const src = attrs.match(/\bsrc=["']([^"']+)/i)?.[1] ?? '';
    if (src && (STORE_HOST.test(src) || /widgets\.goaffpro\.app|clarity\.ms|reelup\.io|sealsubscriptions|cloudfront\.net/i.test(src))) return '';
    if (/data-source-attribution=["']shopify\./i.test(attrs) || /\bclass=["']analytics["']/i.test(attrs) || SCRIPT_IDS.test(attrs)) return '';
    if (!src && SCRIPT_MARKERS.some((m) => body.includes(m))) return '';
    return all;
  });
  // links and metas
  out = out.replace(/<link\b[^>]*>\s*/gi, (all) => {
    const href = all.match(/\bhref=["']([^"']+)/i)?.[1] ?? '';
    if (/id=["']shopify-accelerated-checkout-styles/i.test(all)) return '';
    if (STORE_HOST.test(href) && /rel=["'](?:preconnect|dns-prefetch|preload|prefetch|modulepreload|sitemap|ucp|buy|alternate)["']/i.test(all) && !/hreflang=/i.test(all)) return '';
    if (/monorail-edge\.shopifysvc\.com/i.test(href)) return '';
    return all;
  });
  out = out.replace(/<meta\b[^>]*(?:id=["']shopify-digital-wallet["']|name=["']shopify-[ys]["'])[^>]*>\s*/gi, '');
  // styles that only served removed code
  out = out.replace(/<style\b([^>]*)>([\s\S]*?)<\/style>\s*/gi, (all, attrs, body) => {
    if (/id=["'](?:shopify-accelerated-checkout-cart|reelUp_customCSS)["']/i.test(attrs)) return '';
    if (/data-href=["']https:\/\/cdn-static\.okendo\.io/i.test(attrs) && !body.trim()) return '';
    if (/^\s*\[id\*='reelup'\]\.shopify-app-block\s*\{[^}]*\}\s*$/.test(body)) return '';
    return all;
  });
  // the hidden ReelUp tracking pixel
  out = out.replace(/<div style='position:absolute; width:1px; height:1px; margin:-1px; overflow:hidden; clip:rect\(0 0 0 0\);'>\s*<img\s+src='https:\/\/cdn-v2\.reelup\.io\/track\.png[^>]*>\s*(?:<a href='https:\/\/reelup\.io\/pages\/privacy-policy'>[^<]*<\/a>\s*)?<\/div>\s*/g, '');
  out = out.replace(/<script>\s*eval\(``\);\s*<\/script>/g, ''); // empty ReelUp app-block script
  // copies of what the pages still show
  for (const [url, { file }] of Object.entries(manifest)) out = out.split(url).join(`/media/${file}`);
  out = out.replace(/(<link\b[^>]*href="\/media\/shopify-policy-0e156355\.css")\s+crossorigin="anonymous"/g, '$1');
  out = out.replace(/("reviewsNextUrl":)"https:\/\/api\.okendo\.io[^"]*"/g, '$1"/media/traced-reviews.json"');
  out = out.replace(/\/traced-reviews\.js\?v=\d+/g, '/traced-reviews.js?v=20261208');
  // The review photo was copied before Okendo's script filled in its <img src>, so it showed a spinner for ever.
  // Its local copy (from the page's own review data) is filled in; no Okendo script is needed to show it.
  const media = out.match(/data-oke-metafield-data="">[\s\S]*?"largeUrl":"(?:https:\/\/www\.tracedmena\.life)?(\/media\/[0-9a-f]{20}\.jpg)"/)?.[1];
  if (media) {
    out = out.replace(/(<div class="oke-media(?: [a-zA-Z-]+)*?) oke-is-loading"/g, '$1"');
    out = out.replace(/<img (alt="[^"]*") draggable="false" class="oke-media-image" style="opacity: 0;">/g, `<img src="${media}" $1 draggable="false" class="oke-media-image" loading="lazy">`);
  }
  // YouTube: click-to-play facade
  if (YT.test(out)) {
    YT.lastIndex = 0;
    out = out.replace(YT, (_, id) => ytFacade(id, ar));
    if (!out.includes('/youtube-embed.js')) out = out.replace(/<\/body>/i, '<script src="/youtube-embed.js" defer></script>\n</body>');
  }
  // theme config stub, right before the theme script (only where the theme script is used)
  if (!out.includes(`id="${STUB_ID}"`) && /<script src="\/media\/11666534931891397cfd\.js"/.test(out)) {
    out = out.replace(/(\s*)(<script src="\/media\/11666534931891397cfd\.js")/, `$1${STUB}$1$2`);
  }
  return out;
}

// ---- what must not remain (checked on every page)
const FORBIDDEN = [
  [/(?:src|href)=["'](?:https?:)?\/\/(?:www\.)?(?:traced\.life|cdn\.shopify\.com|shop\.app)\/[^"']*\.(?:js|css)/i, 'US store script/stylesheet'],
  [/shopify\.content_for_header|ShopifyAnalytics|__TREKKIE|wpmLoader|monorail-edge|shopify-features/i, 'Shopify analytics/storefront bootstrap'],
  [/clarity\.ms/i, 'Microsoft Clarity'], [/sealsubscriptions/i, 'Seal Subscriptions'], [/goaffpro|gfp_customer/i, 'GoAffPro'],
  [/reelup\.io|window\.REELUP/i, 'ReelUp'], [/_klOnsite|klaviyoReviewsProductDesignMode|_learnq/i, 'Klaviyo'],
  [/cloudfront\.net/i, 'unidentified CloudFront script'], [/__replicaOriginal/i, 'copy-tool form hijack'],
  [/cdn-static\.okendo\.io|api\.okendo\.io\/v1\/stores/i, 'Okendo live dependency'],
  [/<iframe\b[^>]*youtube\.com/i, 'YouTube iframe loading on page load'],
];

let changed = 0; const left = [];
for (const f of pages) {
  const rel = path.relative(DIST, f);
  const before = readFileSync(f, 'utf8');
  const after = clean(before, rel);
  if (after !== before) { changed++; if (!check) writeFileSync(f, after); }
  for (const [re, what] of FORBIDDEN) if (re.test(after)) left.push(`${rel}: ${what}`);
}
if (check) {
  if (changed || left.length) { for (const l of left) console.error(l); if (changed) console.error(`${changed} page(s) still carry legacy US-store code`); process.exit(1); }
  console.log(`No legacy US-store code or trackers on ${pages.length} pages.`);
} else {
  console.log(`${changed} of ${pages.length} pages cleaned.`);
  if (left.length) { for (const l of left) console.error(l); process.exit(1); }
}
