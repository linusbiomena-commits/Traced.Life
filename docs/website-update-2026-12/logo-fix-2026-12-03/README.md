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
2. **Broken press article link:** `/traced/blogs/press/linusbio-launches-traced%E2%84%A2-…/` (EN and AR) returns 404 from the site's own link, and the raw-UTF-8 path answers 303. The "™" in the folder name is not served under its encoded URL.
3. **Mobile header icons:** the Shop and My Account icon links have no accessible name.

Screenshots in this folder (synthetic, public pages, desktop 1366 px): `01`–`04`.

## Follow-up: Shop opens at the packages on phones (3 Dec 2026) — commit `cf79f6f`

**Diagnosis (simulated 390 × 844):** the browser's own scroll to `#traced-packages` did arrive, but only after 1.5–3 s (6 of 6 test loads, EN and AR), and in one top-level load it never came. The Store page is long and image-heavy and also loads slow external preload scripts left over from the original scrape. No site script reset the scroll.

**Fix:**
- New self-hosted `dist/traced-anchor-scroll.js` (no network, storage or cookies). When the address ends in an anchor that exists on the page, it scrolls to it as soon as the HTML is parsed, and again after images and fonts load, unless the visitor has already started scrolling.
- Loaded only on the two pages with the packages section (`/traced/products/test/`, `/ar/traced/products/test/`), inserted once by step 8 of `scripts/patch-public-update-2026-12.mjs` (idempotent).
- Nothing else changed: no package cards, prices, links or other pages.

**Tests:** new regression test "every page with the packages section loads the self-hosted anchor-scroll script exactly once"; frontend suite 10/10; `check:portal` and typecheck pass.

**Local check (static server, 375 × 812):** EN at the packages 0.7 s after opening (before the page finished loading), AR at 0.5 s; both still there after full load. Desktop (AR) also lands at the packages.

**Production:** not yet deployed — waiting for the owner's go-ahead.
