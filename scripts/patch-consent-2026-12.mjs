#!/usr/bin/env node
// Cookie consent on the PUBLIC website only (owner, 13 Dec 2026). Idempotent; `--check` fails when a page is out of date.
//   1. <head>: /traced-consent.css + /traced-consent.js (deferred) between <!-- traced-consent --> markers, on the
//      root selector and every public page under dist/sa/{ar,en} (portal pages are never touched: they are built by
//      build-portal-pages.mjs with a strict CSP and must never load analytics).
//   2. Footer: a "Cookie Settings" button next to the Privacy Policy link, `hidden` in the HTML; traced-consent.js
//      reveals it only where consent is active, so it never shows on hosts where analytics is not approved.
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const check = process.argv.includes('--check');
export const CONSENT_VERSION_TAG = '20261214b';
const PORTAL_TOP = new Set(['account', 'staff', 'admin', 'lab', 'c', 's', 'k']);

const HEAD = `<!-- traced-consent --><meta name="referrer" content="strict-origin"><link rel="stylesheet" href="/traced-consent.css?v=${CONSENT_VERSION_TAG}"><script src="/traced-consent.js?v=${CONSENT_VERSION_TAG}" defer></script><!-- /traced-consent -->`;
const LABEL = { en: 'Cookie Settings', ar: 'إعدادات ملفات تعريف الارتباط' };
const FOOTER_OPEN = '<div class="order-3 flex items-center flex-wrap gap-10">';
const LINK_CLASS = 'body3 tracking-[0.01em] text-[#737375] no-underline hover:underline hover:text-dark-primary underline-offset-2 py-4 transition-colors';
const footerButton = (lang) => `<button type="button" data-traced-cookie-settings hidden class="${LINK_CLASS}">${LABEL[lang]}</button>`;

export function publicPages() {
  const out = [path.join(DIST, 'index.html')];
  for (const lang of ['ar', 'en']) {
    const base = path.join(DIST, 'sa', lang);
    const walk = (dir, top) => {
      for (const n of readdirSync(dir)) {
        const p = path.join(dir, n);
        if (statSync(p).isDirectory()) { if (!(top && PORTAL_TOP.has(n))) walk(p, false); }
        else if (n === 'index.html') out.push(p);
      }
    };
    walk(base, true);
  }
  return out;
}

function patch(html, lang) {
  // Keep a current block wherever it sits (patch-seo-2026-12.mjs re-orders the head); replace stale ones.
  const blocks = html.match(/<!-- traced-consent -->[\s\S]*?<!-- \/traced-consent -->/g) || [];
  if (!(blocks.length === 1 && blocks[0] === HEAD)) {
    html = html.replace(/<!-- traced-consent -->[\s\S]*?<!-- \/traced-consent -->\n?/g, '');
    html = html.replace('</head>', `${HEAD}\n</head>`);
  }
  html = html.replace(/\t<button type="button" data-traced-cookie-settings[^>]*>[^<]*<\/button>\n\t{5}/g, '');
  const i = html.indexOf(FOOTER_OPEN);
  if (i >= 0) {
    const end = html.indexOf('</div>', i);
    html = `${html.slice(0, end)}\t${footerButton(lang)}\n\t\t\t\t\t${html.slice(end)}`;
  }
  return html;
}

let changed = 0; let stale = 0; let pages = 0; let footers = 0;
for (const f of publicPages()) {
  const rel = path.relative(ROOT, f);
  const lang = /[\\/]sa[\\/]ar[\\/]/.test(rel) ? 'ar' : 'en';
  const before = readFileSync(f, 'utf8');
  const after = patch(before, lang);
  pages++;
  if (after.includes('data-traced-cookie-settings')) footers++;
  if (after !== before) {
    if (check) { stale++; console.error(`out of date: ${rel}`); } else { writeFileSync(f, after); changed++; }
  }
}
if (check && stale) process.exit(1);
console.log(check ? `Cookie consent current on ${pages} public pages (${footers} with the footer link).` : `Cookie consent: ${changed} of ${pages} public pages updated (${footers} with the footer link).`);
