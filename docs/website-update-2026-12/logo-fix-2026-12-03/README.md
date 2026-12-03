# Public website: header logo navigation fix (3 Dec 2026)

**Owner report:** on every public page, clicking the TRACED header logo opened the Store packages. My Account was fine.

## Root cause (confirmed)

The Store-navigation step in `scripts/patch-public-update-2026-12.mjs` (`storeNav`, commit `dd20c8c`, 1 Dec) searched for an anchor followed by the word "Shop"/"المتجر". It allowed **any** tags in between (`(?:<[^>]+>\s*)*`).

The match therefore started at the header **logo** anchor (`href="/traced/"`), crossed the logo image, its `</a>`, `<nav>`, `<ul>`, `<li>` and the next `<a>`, and reached the word "Shop". It then rewrote the **logo's** href to `/traced/products/test/#traced-packages`.

My Account uses the portal's own header, which this script never touches, so it kept working.

- **Affected:** all 55 public TRACED pages (27 EN, 28 AR), one header logo each.
- **Not affected:** the Shop link itself, footer links, the portal (My Account / ERP).

## Fix — commit `60f1b6c`, Vercel `dpl_7pYQzLHpiicjC6Ph5geCiPNk6ogG`

- **`storeNav`:** the gap between the anchor and the word can no longer cross `<a>` or `</a>` (`(?:<(?!\/?a\b)[^>]+>\s*)*`).
- **New `homeLogo` step:** the anchor wrapping `/media/traced-mena-logo.png` always points to the home page of the page's language: `/traced/` (EN) or `/ar/traced/` (AR). This repairs the pages and keeps every re-run correct (idempotent).
- **Page diff:** exactly 55 lines. `href="/traced/products/test/#traced-packages"` → `href="/traced/"` (27), and the AR equivalent → `href="/ar/traced/"` (28).
- **Logo destination:**

  | Language | Before | After |
  |---|---|---|
  | EN | `/traced/products/test/#traced-packages` | `/traced/`, which then follows the existing English landing → Arabic redirect to `/ar/traced/` |
  | AR | `/ar/traced/products/test/#traced-packages` | `/ar/traced/` |

## Regression tests (`server/test/frontend.test.ts`, "public website navigation")

1. The header logo returns to the home page of the page's language on every public page (at least 55 pages).
2. Only the Shop / المتجر link opens `#traced-packages` (exactly 55 links, one per page).
3. The public-update patch is idempotent (`--check`).

- With the fix: 10/10. On the unfixed pages the three new tests fail, so they catch this defect.
- `check:portal` passes; typecheck clean; e2e "existing TRACED site" 2/2.

## Live verification (www.tracedmena.life, 3 Dec)

- **Fetched all live public pages:** 53 have the logo going home plus exactly one Shop link. 6 pages without the main menu have a correct logo and no Shop link. `/traced/` (the English landing) shows the Arabic home by design.
- **Real clicks at 1366 × 768:**
  - EN logo: FAQ, What we test, Science, Report, Store → home (`/traced/` → `/ar/traced/`).
  - AR logo: FAQ, Science, Store → `/ar/traced/`.
  - Sticky (scrolled) header logo → `/ar/traced/`.
  - Shop (EN and AR) → `/…/products/test/#traced-packages`, scrolled to the three packages (Single 2,499 / Duo 4,799 / Care membership 8,999 SAR).
- **Simulated mobile (390 × 844):** EN and AR logo → home.
- **My Account / portal header:** unchanged — EN `/traced/`, AR `/ar/traced/`.

## Separate findings (not caused by this fix; not changed)

1. **Mobile Shop scroll** (simulated 390 px, EN and AR): the packages page opens but stays at the top. The packages start about 1,170 px down, while desktop scrolls to them correctly. This existed before (from the 1 Dec Shop change). **Fixed as a follow-up, see below.**
2. **Broken press article link:** `/traced/blogs/press/linusbio-launches-traced%E2%84%A2-…/` (EN and AR) returns 404 from the site's own link, and the raw-UTF-8 path answers 303. The "™" in the folder name is not served under its encoded URL. **Fixed, see below.**
3. **Mobile header icons:** the Shop and My Account icon links have no accessible name. **Retracted (false positive), see below.**

Screenshots in this folder (synthetic, public pages, desktop 1366 px): `01`–`04`.

## Follow-up: Shop opens at the packages on phones (3 Dec 2026) — commit `cf79f6f`

**Diagnosis (simulated 390 × 844):** the browser's own scroll to `#traced-packages` did arrive, but only after 1.5–3 s (6 of 6 test loads, EN and AR), and in one top-level load it never came. The Store page is long and image-heavy and also loads slow external preload scripts left over from the original scrape. No site script reset the scroll.

**Fix:**
- New self-hosted `dist/traced-anchor-scroll.js` (no network, storage or cookies). When the address ends in an anchor that exists on the page, it scrolls to it as soon as the HTML is parsed, and again after images and fonts load, unless the visitor has already started scrolling.
- Loaded only on the two pages with the packages section (`/traced/products/test/`, `/ar/traced/products/test/`), inserted once by step 8 of `scripts/patch-public-update-2026-12.mjs` (idempotent).
- Nothing else changed: no package cards, prices, links or other pages.

**Tests:** new regression test "every page with the packages section loads the self-hosted anchor-scroll script exactly once"; frontend suite 10/10; `check:portal` and typecheck pass.

**Local check (static server, 375 × 812):** EN at the packages 0.7 s after opening (before the page finished loading), AR at 0.5 s; both still there after full load. Desktop (AR) also lands at the packages.

**Production (owner-authorised):** first version Vercel `dpl_D2H9uxfBgY7Q5Cv8sLJNWHXNJ6Yn` (build of `bf2d073`).

**Second live check found it was not reliable yet:** on a later round the packages arrived only at about 3 s again. Cause: deferred scripts run in document order, and two third-party deferred scripts in `<head>` (sealsubscriptions, left over from the scrape) arrived late, so the deferred anchor script waited behind them. In the first round they happened to be fast.

**Final fix — commit `5326d7a`, Vercel `dpl_14WHWJMN44YAkDxHoUfdqSTA5rRc`:**
- The code now lives in `scripts/public-snippets/anchor-scroll.js` and patch step 8 **inlines** it right after the enquiry script on the two Store pages (the public pages have no CSP and already carry 22 inline scripts). It runs as soon as the parser reaches it, with no download and no wait for other scripts.
- A `ResizeObserver` keeps the packages in place while images above them load, until the load event + 600 ms or the visitor's first wheel/touch/key/mouse action. After a real visitor scroll it never moves the page again (tested).
- `dist/traced-anchor-scroll.js` removed. Re-running the patch replaces the inline copy, so the pages always match the snippet file (idempotent; `--check`).
- Regression test: the inline code is present exactly once, after the packages section, identical to the snippet file, with no network, storage, cookie or HTML-writing calls, and the old external tag is gone.

**Live verification of the final build (www.tracedmena.life, 3 Dec):**

| Test | Result |
|---|---|
| Fresh loads in a 375 × 812 frame (4 EN + 4 AR, cache-busted) | 8/8 at the packages in 0.49–0.93 s; never moved away afterwards |
| Fresh loads at 768 × 1024 (2 EN + 2 AR) | 4/4 at the packages in 0.58–0.69 s, each before DOMContentLoaded |
| Fresh loads at 1366 × 768 (2 EN + 2 AR) | 4/4 at the packages in 0.49–0.58 s, each before DOMContentLoaded |
| Full-page loads with phone emulation (2 EN + 1 AR) and a real Arabic Shop tap from the home page | 4/4 at the packages |
| Store page opened without `#traced-packages` | stays at the top (no side effect) |
| Store content | 2,499 / 4,799 / 8,999 SAR (+ per-test 2,399 / 2,249), comparison table, 3 enquiry buttons; the Duo enquiry button scrolls to the form (checked on the first build, not submitted) |
| Logo (phone, Store page) | → `/ar/traced/`; all 55 live menu pages: logo home + exactly one Shop link |
| My Account | → portal; the signed-in owner lands on the Admin ERP dashboard with live counts and the full admin menu (incl. Central Inventory, Shipments) |
| Pilot gate (signed out) | portal pages 303 → pilot access; portal JS and `/api/v1` 401; public pages 200 |

Screenshot: `05-live-mobile-ar-shop-lands-on-packages.jpg` (phone, Arabic, packages at the top of the screen; first build).

## Follow-up: press article link (3 Dec 2026) — commits `62d5f1c` + `93c98c8`, Vercel `dpl_Cdva25bVUr1WXAZP9mVvoeDc59Wt` (and later builds)

- **Root cause:** the article folder was named `linusbio-launches-traced™-the-first-…` (EN and AR). Both press pages link to it with the encoded `traced%E2%84%A2`, which Vercel does not map to the "™" folder → 404.
- **Fix:** both folders renamed to the ASCII slug `linusbio-launches-traced-the-first-consumer-wellness-test-to-track-environmental-exposures-over-time` (file content unchanged); the two press-page links updated; permanent redirects in `vercel.json` from the old "™" address (EN and AR) to the new one, so existing outside links keep working.
- **Tests:** "no published file path contains non-ASCII characters" (fails on the old folder name) and "every internal TRACED link on the public pages resolves" (56 pages, 0 broken).
- **Redirect pattern:** Vercel rejected `…(.+)…/?`; the accepted form is `…traced:tm(.+)-the-first-…-over-time{/}?` (checked with Vercel's own path-to-regexp 6.3.0: matches the old encoded and raw addresses, with or without the slash, and never the new slug, so no loop).
- **Live:** new address 200 (EN, AR); old `%E2%84%A2` / `%e2%84%a2` addresses, with and without the slash → 308 to the new one; clicking the article on the Arabic press page opens it (930 words).
- **Not changed (observation):** the Arabic press page links to the English article (`/traced/…`), as in the original scrape; the site's language preference script moves Arabic-preference visitors to `/ar/…`.

## Retracted finding: mobile header icon names

Re-checked against Chromium's own accessibility tree (Microsoft Edge via Playwright/CDP), EN and AR, at 375 px and 1366 px: Shop = link "Shop" / "المتجر"; My Account = link "My Account" / "حسابي" (its text is visually hidden with the standard 1-px clip pattern, which screen readers read). The original finding came from the audit browser tool's simplified tree, which shows link names only for text placed directly in the link. No change made.
