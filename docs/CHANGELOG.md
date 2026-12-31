# TRACED: Changelog

## 2026-12-31: Reviewer edits the text on the report page itself (owner request; LIVE from `0266c97`)
- "Open & edit report" opens the report like a document. The reviewer clicks any text on the page and types; after saving, the page is drawn again with the correction. The separate list of texts is gone.
- Bold is shown as bold (Ctrl+B), no more ** stars. "Go to Arabic pages" and "Next text without Arabic" jump to the right place. Closing with unsaved text asks first.
- Same rules as before: results stay locked in English, the server checks every text, and nothing is sent until the reviewer confirms. API + website, no migration.

## 2026-12-31: Reviewer can update a report the customer already has (owner request)
- **Live:** API `traced-api:b737960` (`vm_74 ref` 0 failures, migration 0045), website `tracedlife-k83sewge5` (`dpl_EmxNcDDdaEJ1aKtxwcqgM7KCXRQg`).
- Report review → a released report → "Update the report the customer already has". It is built again from the same laboratory file with today's Arabic wording and corrections. The reviewer sees it, can correct the text, and confirms with a code or password.
- My Reports then shows the new version at once and the customer gets the normal report email. The old file and its history are kept, but customers can no longer open it.
- Refused: a report a physician approved, a cancelled order, withdrawn consent, an old laboratory version, or when nothing has changed. If the scanner or storage fails, the customer keeps the old version.
- Migration 0045 changes one database rule: release evidence can move only to a newer, current file of the same report. API + website + migration.

## 2026-12-30: Arabic part of the customer's report fully in Arabic (owner request)
- **Live:** API `traced-api:20a1497` (`vm_74 ref` 0 failures, 0 migrations); website unchanged.
- The laboratory's newer sentences (element cards, averages, score text, exposure guidance) were in English on the Arabic pages because their Arabic was a draft that was switched off. It is now on. The US sample report has no English sentence left on its 14 Arabic pages.
- The "Your average over the entire period" sentence is covered for every level. A test checks element, level and days for all 15 elements.
- Still in English: a sentence the laboratory has never used before (the reviewer is told before sending), the laboratory's address and names such as CDC, and the small chart labels, which are part of the laboratory's pictures.
- **Open:** the Arabic was written by Claude and has not been checked by a qualified Arabic reviewer or the Medical Director. Reports already sent do not change. API only, no migration.

## 2026-12-29: Kit ID copy and paste in every portal (owner request; LIVE)
- **Live:** website `tracedlife-r3f1vyxjk` (`dpl_ABqYbnbokNzsYz3uXWR9bFG1ttEZ`) from `8bde62a`; API unchanged (`traced-api:5810be5`).
- Copy button beside every displayed Kit ID (customer, staff, laboratory, admin; EN/AR), and one click selects the whole ID. Before, a double click selected only "TRC" and IDs shown as links were hard to select.
- Pasting a Kit ID with extra text ("KIT TRC-SA-00001"), spaces, other dashes, Arabic digits or invisible direction marks now enters the clean Kit ID. Other pasted text is unchanged.
- One shared module: `dist/portal/js/core/kit-id.js`, installed by `boot()`. Website only: no API change, no migration.
- Not changed: the search on the admin Registrations page and the staff Collection history accepts an Order ID, not a Kit ID.

## 2026-12-29: US laboratory sees the patient's initials (owner request; LIVE)
- **Live:** API `traced-api:5810be5` (`vm_74 ref` 0 failures, 0 migrations), website `tracedlife-3f80iafaf` (`dpl_GG4GXYNZ4BqBrfX5yjbx5F3UFwc8`).
- Production returned no initials to the laboratory, because consent C3 and Privacy Notice §5.1 (v1.0 and v1.1) list exactly what is sent and initials are not in the list. The laboratory sample page now shows them ("M. A."). Page note updated in English and Arabic. No migration.
- Still hidden from the laboratory in production: full name, contacts, ID number, Customer ID, Partner ID, lifestyle answers.
- **Open:** the signed consent wording does not mention initials or the Order ID (`trackingId`, already shown to the laboratory before this release). A wording change needs a new consent version with DPO and Medical Director approval.

## 2026-12-29: Reviewer's journey tested end to end; gaps fixed (owner request; LIVE)
- **Live:** API `traced-api:82f344a` (`vm_74 ref` 0 failures, 0 migrations), website `tracedlife-dp71t1h8v` (`dpl_4DrhPMSwMe1RA2JMEtouPWBB9bV1`).
- New browser test on the real local stack (`server/test/e2e/reviewer-journey.spec.ts`): laboratory upload, reviewer sign-in, text corrections, one confirmation, customer email, customer opens and downloads, next report reuses the corrections. `E2E_LAB_SAMPLE=<path>` runs it with a laboratory PDF kept outside the repository.
- Fixed: reviewers were not told when a laboratory report arrived. Every active report reviewer now gets the existing generic `review_task` email (no patient or report data). Quarantined reports send nothing until a later virus scan clears them.
- Fixed: the Open link in the review queue was cut off at the right edge; it is now the first column. The actions come directly after the laboratory report.
- Corrected texts: the queue no longer says a second person must release; the privacy confirmation lists what must not be in the file (name, phone, email, address, ID number) because the laboratory's report prints the birth date.
- The browser test stack now has report release on, as in production. No migration.

## 2026-12-24: Reviewer can correct the report text; corrections are reused (owner request; LIVE)
- **Live:** API `traced-api:56781cd` (`vm_74 ref` 0 failures, migration 0044 applied), website `tracedlife-oh5na85x4` (`dpl_GbV17W6gfdadQ39M5dUDcQa77TMz`).
- On the review page the reviewer reads and edits the English and Arabic text of the customer's report. Saved corrections are used in every later report with the same laboratory sentence, unless the reviewer keeps them to one report. Migration 0044. Detail: `docs/phase-9/report-text-corrections.md`.
- Measured results cannot be reworded: their English is locked, and the Arabic must keep the same numbers, levels and elements.
- Drafted Arabic is offered one text at a time; it is used only after the reviewer accepts and saves it.
- The report that is sent must be the one the reviewer had on screen; otherwise nothing is sent.

## 2026-12-24: Automatic customer report, sent by the reviewer's confirmation (owner request; LIVE)
- **Live:** API `traced-api:7fac3d3` (`vm_74 ref` 0 failures, migration 0043 applied), website `tracedlife-r4595m583` (`dpl_Akdo5JJEtVPFAVJyaDp4iJXn3upc`).
- The "Upload final report" step is gone. When the reviewer confirms QA, the system builds the customer's report from the US laboratory PDF (cover with the customer's details, the laboratory's English pages, the same pages in Arabic), scans and stores it, puts it in My Reports and sends one report-ready email. The reviewer sees the exact report first.
- One reviewer is enough (new policy `reviewer_confirmed`, migration 0043). Physician review is unchanged: the report goes out when the reviewer accepts the physician's approval.
- If creating, scanning or storing fails, the approval is kept, nothing is sent, the page says why and offers "Create & Send Report to Customer".
- Fixed: a final report over 32 KB was refused with "The request is too large" (the size limit only allowed laboratory uploads).
- Laboratory sentences without approved Arabic stay in English on the Arabic pages and are listed for the reviewer. Draft Arabic for the laboratory's newer wording awaits approval: `docs/phase-9/arabic-report-wording-draft.md`.
- New libraries: `pdf-lib`, `@pdf-lib/fontkit`, `bidi-js`; font IBM Plex Sans Arabic (OFL). No external service.

## 2026-12-24: Full date of birth for the US laboratory and collection staff (owner request; LIVE)
- The laboratory sample view and the staff portal (QR check, sample page, history, recent collections) show the date of birth (day, month, year) next to the age. API field `patientDateOfBirth`; the laboratory questionnaire's date-of-birth line now shows it too. Old month-only records show month and year; no day is invented.
- Unchanged: no names, contacts or ID numbers; laboratory lists and the LinusBio MENA logistics portal carry no patient data. Sample and QR scans log `patient.date_of_birth` in the audit trail. No migration.
- **Live:** API `traced-api:aae2e5c` (`vm_74 ref` 0 failures, 0 migrations), website `tracedlife-m57yz4obn` (`dpl_8YRg7THuGkHrDM8kUdzs1aherKGk`).

## 2026-12-15: Dashboard social media pages 10-13 + integration assessment (dashboard and docs only)
- Same report `bd514969-2c41-4f1c-9b9d-6fb821dede6a`; pages 1-9 unchanged. New pages: 10 Social Media Executive Overview, 11 Instagram Performance, 12 Facebook Performance, 13 TikTok Performance (official MENA accounts only). X and LinkedIn deferred by management.
- Account analytics are NOT connected yet; each page says followers, reach, views and engagement are unavailable (not zero) and lists the planned metrics and source. Today the pages show GA4 website visits referred by each platform (consented, aggregate), all regions labelled GCC / North Africa / Middle East / Non-MENA; currently 0 / No data (valid).
- GA4 calculated field "Social platform"; resource filters "Social referrals - GA4 (Instagram, Facebook, TikTok)", "Instagram / Facebook / TikTok referrals - GA4" (Session source RegExp). Filter validated with a temporary `|google` test, then reverted.
- New `docs/website/SOCIAL-MEDIA-INTEGRATION.md`: APIs, connectors, costs in SAR (free route 0 SAR/month for the 3 platforms; Windsor Basic 71.25 SAR/month annual as a paid option), privacy, owner actions, UTM convention. Screenshots `10-…` to `13-…` added. Nothing purchased, no trial, no app or account created, no pixel, ads, GA4/GTM/Search Console/consent/website or sharing change.

## 2026-12-15: Dashboard geographic filtering correction (dashboard only)
- Fixed page-level filters per data source: "MENA only - GA4", "MENA only - Search Console Site", "MENA only - Search Console Pages" (Include the 20 MENA countries) on Executive Summary, Full MENA, Organic Search and SEO, and Content and Language; "Non-MENA only" (Exclude, same lists) on all three sources of the Non-MENA page. GCC / North Africa / Middle East filters unchanged.
- Non-MENA organic search (US impression, query, landing page, device, map, trend, scorecards) moved to the Non-MENA Traffic Monitoring page; MENA Search Console charts now show No data until Google records MENA impressions. No US substitution, no dummy data.
- Executive table renamed "MENA visitors (GA4)"; notes on Executive, Organic and Content pages and the Non-MENA header updated. Country drop-downs on MENA pages now list only MENA countries with data.
- All 9 pages re-checked in view mode; screenshots in `docs/website/dashboard-screenshots/` replaced (new `08-non-mena-search-console-*`, removed `07-content-language-pages.jpg`). `DASHBOARD.md` has a new "Geographic scope" section. No change to the website, GA4, Search Console, GTM, consent, Google Ads or sharing.

## 2026-12-15: Old TRACED pages on linusbiomena.vercel.app: redirects prepared (other repository, not published)
- 301 from each of the 56 old pages to the same page on www.tracedmena.life; details in the LinusBio MENA repository, `docs/traced-retirement/REPORT.md`. Nothing changed on this website.

## 2026-12-15: Footer: LinusBio and New Jersey, USA are links (EN/AR, website only, LIVE)
- Owner's request. In the footer credit of the 56 public pages, "LinusBio" opens https://www.linusbio.com/ and "New Jersey, USA" opens https://maps.app.goo.gl/DyYFXNd53mdSL9VZ6, both in a new tab with `rel="noopener noreferrer"`. Wording unchanged. Portal footers stay plain text (no external links there).
- `server/test/frontend.test.ts` now requires both links. Screenshots `docs/website/footer-screenshots/links-2026-12-15-*`.
- Deployed 15 Dec ~09:27: `5a0d59f` → Vercel `tracedlife-4ziml12e2` (`dpl_2iv38knvGJ8TLnTB7de5xppxGYe1`, www alias); both links checked on the live public pages. Rollback `dpl_HJ9XLcyA6FL6DJpDUWFJLVxf3xFr`.

## 2026-12-14: Data Studio dashboard completed: 9 pages, GA4 + Search Console (dashboard only)
- Report `bd514969-2c41-4f1c-9b9d-6fb821dede6a` (private, owner info@tracedmena.life, link Restricted). Pages in order: Executive Summary; Full MENA Performance Overview; GCC; North Africa; Middle East; Organic Search and SEO Performance; Website Content and Language Performance; Non-MENA Traffic Monitoring; Advertising Performance — Not Active.
- Executive Summary: separate labelled GA4 and Search Console sections (never added), MENA vs Non-MENA, advertising status text. Regional pages: fixed page filters on GA4 Country lists. Content page: EN /sa/en/, AR /sa/ar/, Other by real URL path; Search Console landing pages by Page language.
- Fixes: North Africa / Middle East Google Maps "can't get latitude-longitude" warnings (empty region) replaced by Geo charts; unused filter removed. Theme #201F1A / #413F32 / #C7D2AC, sage header bands on every page.
- All 9 pages checked in view mode; screenshots `docs/website/dashboard-screenshots/01-…09-…` (old 01-04 replaced). Spec `docs/website/DASHBOARD.md` rewritten.
- No change to the website, GA4, GTM, Search Console, Google Ads, consent or Privacy Policy. No advertising, no spend, no sharing.

## 2026-12-14: Footer: operator statement replaces the US test-platform credit and lab address (EN/AR, website only)
- Owner's request (explicitly authorised website change). In the footer credit of every public page (`scripts/attribution.mjs`), "Test platform, developed & analyzed by LinusBio" and "Lab: 675 US-1, North Brunswick Township, NJ 08902" (with its Google Maps link) are replaced by the owner's exact text: "Traced in Saudi Arabia is sold and operated by LinusBio MENA, the authorized operator of Traced in the Kingdom of Saudi Arabia." / "Traced is developed by LinusBio, Inc., New Jersey, USA. Customers in the United States can visit traced.life." and the owner's Arabic equivalent. traced.life links to https://traced.life/ in a new tab (`rel="noopener noreferrer"`); portal footers show the same text without links (strict CSP).
- That link is the only link to the US site: it carries `data-traced-us-site`, which `scripts/patch-seo-2026-12.mjs` leaves in place (every other traced.life link is still mapped to the local page or removed) and the SEO test allows. Credit lines are capped at 30rem so the longer text wraps before the centred LinusBio MENA logo (≥ 1280 px). "LinusBio, Inc." is isolated with `<bdi>` in Arabic.
- Unchanged: the rest of the footer (copyright, KaRama IT / KaRama VS credits, contact details, social links, Terms, Privacy Policy, Cookie Settings), US laboratory references elsewhere on the site (e.g. FAQs), GA4 / GTM / consent / Privacy Policy, no new scripts.
- Tests: `server/test/frontend.test.ts` (owner wording EN/AR in the footer credit, exactly one traced.life link opening in a new tab, no US address or map link in the credit block; SEO test allows only that link). `check:portal`, frontend 39/39, typecheck.

## 2026-12-14: 2SV on, US contact audit, full MENA advertising strategy, dashboard started
- info@tracedmena.life: 2-Step Verification ON (owner), recovery email added.
- US contact audit (EN/AR): ET hours, US SMS STOP/HELP number, wrong lab entity in FAQ/Report, footer lab address, DPO phone, US press-release price. Proposals in `docs/website/US-CONTACT-AUDIT.md`; nothing changed on the site.
- Management decision: full MENA advertising (supersedes Saudi-only). `docs/website/MENA-ADVERTISING-STRATEGY.md`.
- Data Studio dashboard built (report `bd514969-2c41-4f1c-9b9d-6fb821dede6a`, private, owner info@tracedmena.life): page 1 MENA overview (Region/Country/Site language/MENA filters, scorecards, time series day/week/month, tables by country, channel, source/medium, new vs returning, pages, devices, AR vs EN), page 2 Non-MENA traffic, page 3 Advertising (not active). Search Console pages wait for the owner to authorise the Search Console connector. `docs/website/DASHBOARD.md`, screenshots `docs/website/dashboard-screenshots/`.

## 2026-12-14: Google Ads account created (no campaign, no billing); Business Profile eligibility reviewed; Clarity excluded
- Google Ads 758-007-3615 "TRACED MENA" (info@tracedmena.life; Saudi Arabia, GMT+3, SAR). "Set up an account only"; GA4 import switched off and skipped; stopped at the required payments profile. 0 campaigns, SAR 0.
- Google Business Profile: no existing profile; not created (no eligible staffed customer-facing location on record; Wareed branches are partners).
- Findings: 2-Step Verification off on info@tracedmena.life; SFDA prior advertising approval may apply if the kit is a medical device/IVD (classification not established); contact page US remnants (ET hours, US SMS number).
- Microsoft Clarity excluded by management decision. Docs: `docs/website/GOOGLE-ADS-SETUP.md`, `docs/website/GOOGLE-BUSINESS-PROFILE.md`.

## 2026-12-14 (after go-live): Search Console linked to GA4
- GA4 "Traced MENA" ↔ Search Console `tracedmena.life` (Domain), web stream 16539139888 / G-WX8FDHWF1B; first link (none existed). Search Console association confirmed.
- Search Console report collection "Published to all"; Queries and Google organic search traffic reports open with data.
- Sitemap Success (57 pages), ownership verified. No website, GTM or GA4 privacy setting changes. Screenshots `docs/website/search-console-screenshots/`.

## 2026-12-14 (go-live): Cookie consent + LinusBio MENA GA4 live; Privacy Policy v1.1 published
- Legal confirmed (via the owner) the final values as written: 2-month retention, Google service provider designation, transfer basis.
- GTM-PGWWG4K9 version 2 published: consent template tag (Consent Initialization), GA4 – TRACED MENA (G-WX8FDHWF1B) on `mena_analytics_consent_granted` with analytics_storage required, once per page, page_location/referrer/title from data layer, allow_google_signals and allow_ad_personalization_signals false. Consent overview enabled. GTM-WMTHWXZ9 is the GA4 stream's own Google tag ID, not loaded by the site.
- Website: `LIVE_HOSTS` = www.tracedmena.life, tracedmena.life; consent assets `20261214c`; Privacy Policy section 15 (EN/AR) effective 14 December 2026, section 14 version 1.1. `publish-privacy-notice --check` now compares the notice without the approved section 15.
- Tag Assistant: default denied x4, update analytics only; GA4 hit gcs=G101, gcd=13q3r3q3q5l1, npa=1, no query in dl, origin-only dr. Screenshots `docs/website/consent-screenshots/8-*, 9-*, live-*`.
- Live: new `scripts/verify-consent-live.cjs` 39/39 on www.tracedmena.life; GA4 Realtime receives the live page view. Note: on later pages of a session GA4 sends its hit ~5 s after load (batching).
- Commit `78a6d2d`; production `tracedlife-r5humn36h` (`dpl_EpxdTqqJwddhhLDve22tUCvXXZ1k`). npm test 644/644, check:portal clean. No advertising integrations.

## 2026-12-14 (later): GA4 request checked; query strings removed before Google loads; GTM consent template (preview only)
- Actual GA4 request (simulated GTM tag, aborted): gcs=G101, gcd=13q3r3q3q5 (default denied x4, only analytics updated to granted), npa=1. Consent enforced; Tag Assistant "Consent not configured" is a reporting limitation of late-loaded GTM (its consent record only fills from container-set or in-sequence consent).
- Fixed a real leak path: Google's tag uses the browser address for its first page_view and ignores page_location. The query string is now removed from the address before GTM loads (fragment kept); public pages send origin-only referrers (meta referrer strict-origin).
- GTM consent template `docs/website/gtm/traced-mena-consent-mode.tpl` (setDefaultConsentState / updateConsentState, analytics only from the saved choice, never ads) and `GTM-SETUP.md` with exact steps.
- verify-consent 84/84 (incl. GA4 request parameters); npm test 644/644. Commit `1e60753`; preview `tracedlife-rek6j8mo3` (`dpl_4pstrxuVPgab2QhJNwWbtUtbX47j`). Production unchanged; analytics off.

## 2026-12-14: Consent Mode order corrected; policy links open in a new tab (preview only)
- Tag Assistant "Consent not configured": the consent update was queued before `gtm.js`, so GTM processed default and update together before Consent Initialization. Now default -> `gtm.js` -> update -> `mena_analytics_consent_granted` (Google's documented order). GTM still loads only after consent; no cookieless requests.
- Cookie card Privacy Policy link and Manage Preferences open the official `/sa/{en,ar}/policies/privacy-policy/` in a new tab; card design, choice storage and approved policy text unchanged.
- verify-consent: 76/76 (no consent, reject, close, accept, returning, withdraw, portals, GTM's own consent state, links EN/AR desktop/tablet/mobile). npm test 644/644.
- Commit `2397374`; protected preview `tracedlife-hkhvzn5hj` (`dpl_2xDWAco6QfQ3qTPyvC1wVNmjybNe`). Production unchanged; analytics off (`LIVE_HOSTS = []`).

## 2026-12-13 (late): Privacy disclosures approved by Legal; approved policy section prepared, NOT published
- Approval register A20 (banner, owner) and A21 (Privacy Policy section 15, Legal via the owner). Approved version: `docs/website/PRIVACY-COOKIE-DISCLOSURE-DRAFT.md` at `e910230` (blob `288d6a0`), including the GA4 / GTM and cookie disclosures.
- `scripts/patch-privacy-cookies-2026-12.mjs`: approved EN/AR section 15 (`id="cookies"`) and version 1.1 wording for section 14; `PUBLISH = false`; `--check` in `check:portal` keeps it off the live pages until analytics go-live; a test requires the policy and analytics to be switched on together.
- Analytics still off (`LIVE_HOSTS = []`); waiting for the owner's GA4 settings, Tag Assistant check and GTM publication.

## 2026-12-13 (night): Cookie banner restyled to the owner's reference, still NOT live
- Commit `e910230`; protected preview `tracedlife-co4adwwpp` (`dpl_9xZochdEna2BW4Fef5c2SSsdYN3y`). No heading, text with inline Privacy Policy link, three equal outlined buttons, round close button, no bold. Category panel removed: Manage Preferences opens the Privacy Policy cookie section (`#cookies`); footer Cookie Settings reopens the banner. Production unchanged. Tests 643/643; browser checks 57/57.

## 2026-12-13 (evening): Cookie consent + LinusBio MENA GA4/GTM built, NOT live
- Commit `62ef8dc`; protected preview `tracedlife-gkgdkw054` (`dpl_J5ehHKrCs43nJ5PphxfUpx9wkSYh`). Production unchanged (`tracedlife-k0krt6p9m`); API `52b807e` and database untouched.
- Bottom-right floating consent panel (EN/AR, brand palette, no bold), preferences panel, close = essential only, footer Cookie Settings, withdrawal.
- Consent Mode defaults denied; GTM-PGWWG4K9 loads only after analytics consent, then `mena_analytics_consent_granted`; sanitised URLs; ads always denied; public-page allow-list only; portals excluded.
- Off on www.tracedmena.life (`LIVE_HOSTS` empty) until the owner approves wording, the Privacy Policy draft is reviewed and the GTM container is published.
- Guards: only the two MENA IDs anywhere in `dist`; loaders only in `traced-consent.js`. Tests 643/643, typecheck clean, check:portal pass, browser verification 55/55.
- Docs: `docs/website/COOKIE-CONSENT.md`, `PRIVACY-COOKIE-DISCLOSURE-DRAFT.md`, `WEBSITE-SECURITY.md`, screenshots in `docs/website/consent-screenshots/`.

## 2026-12-13 (latest): US review attribution, owner decisions recorded (LIVE)
- **Live:** website `tracedlife-k0krt6p9m` (`dpl_43M78EFfBcJQFNYoR1K9fuFxfKM6`) from `2926b08`. Website only; API `52b807e`, database and portals unchanged.
- **Reviews:** the US customer reviews stay on the product page (static copy, no Okendo). A note above them (EN/AR) says they were written by Traced customers in the United States on traced.life and are not reviews from customers in Saudi Arabia.
- **Owner decisions:** Facebook link kept (verified: opens the "Tracedmena.life" page); sitemap submitted, Search Console status Success; `traced.sa` / `traced.com.sa` deferred; prices hidden and analytics off until the owner authorises.
- **Register:** `docs/website/REQUIREMENTS-REGISTER.md`: no website launch blockers.

## 2026-12-13 (later): Site icon for Google, LinusBio MENA LinkedIn, analytics and Search Console plans (LIVE)
- **Live:** website `tracedlife-n2iny7qmu` (`dpl_5ywVLcwYim3KZyh9WorjEkjkyJ3s`) from `1feb62e`. Website only; API `52b807e`, database and portals unchanged.
- **Site icon:** the Traced mark as `/favicon.ico` (16/32/48) and `/favicon-48|96|192|512.png`, linked on every public, portal and root page (Google search results show a crawlable square icon in a circle; `/favicon.ico` used to 404). Root page declares the site name "TRACED MENA" (WebSite structured data). Google updates the icon after recrawling `/`.
- **Social:** `scripts/social-links.mjs` is the only place to change social URLs (footer icons and structured data). LinkedIn → LinusBio MENA company page; Facebook stays the current share link until the page URL is provided.
- **Prices:** package prices stay hidden; a test now fails on any SAR / riyal / dollar amount or structured-data price on the Store page.
- **Docs:** `docs/website/INDEPENDENT-ANALYTICS-PREP.md` (GA4, GTM, Ads, EN/AR consent, privacy-friendly analytics; not active), `docs/website/SEARCH-CONSOLE.md` (DNS verification, sitemap, priority URLs for indexing).
- **Checks:** `npm test` 637/637, typecheck clean, `check:portal` pass; live 57/57 sitemap pages clean, icons 200, portals noindex, API health ok.

## 2026-12-13: Website independence from traced.life: SEO metadata, US store remnants, separation audit (LIVE, owner approved)
- **Live:** website `tracedlife-9ok4oy8xm` (`dpl_DSn9PVWRsPnpKCdxgFWkVgATbkd5`) from `8e9c830`; earlier today `tracedlife-6mors4771` (`dpl_GZ67UaCWhJGGjz2PwMYfPF5Gyqhn`, `8d5ceec`), `tracedlife-no70symew` (`704c18f`), `tracedlife-j13i7ss9r` (`0963e6b`). Website only: API `traced-api:52b807e`, database `traced` and all portals unchanged.
- **Account separation notice** (`37d6238`): portal footer "Traced Saudi Arabia is operated by LinusBio MENA. Accounts are separate from traced.life (United States)." and a sign-up notice, EN/AR.
- **SEO** (`704c18f`, `scripts/patch-seo-2026-12.mjs`): absolute self canonical and hreflang ar-SA / en-SA / x-default on every page (Arabic canonicals used to point at English); og:url self; JSON-LD names LinusBio MENA (Saudi Arabia) as organisation, Traced as brand, tracedmena.life as website (traced.life URLs mapped or dropped); `/sitemap.xml` (57 public URLs, same alternates, no portal) and `/robots.txt`; language switch remembers either choice, never redirects by location or browser language. SAR Offer emitted once `PRICE_SAR` is set.
- **US store remnants** (`8d5ceec`, `scripts/remove-store-remnants-2026-12.mjs`): Shopify analytics page state (`__st`, US shop id 70566805578, traced.life URLs), the US site's google-site-verification meta tag, PayPal metadata with the US shop id, empty Clarity / Klaviyo / ReelUp app blocks. The trackers themselves (GA G-LGE5Q9M6YR, Ads AW-18309390806, Clarity, Awin 130415, GoAffPro, Seal, Klaviyo, ReelUp, Shopify analytics) had been removed on 8 Dec and were not loading.
- **Separation audit** (`8e9c830`): reviews "Write a Review" button (US Okendo account) removed; contact-form consent links now open this site's Privacy Policy and Terms (were LinusBio US PDFs on S3); og:site_name "Traced Saudi Arabia" / "Traced السعودية", og:locale ar_SA / en_SA; no "in stock" claim while the product says Coming soon. `docs/website/INDEPENDENT-ANALYTICS-PREP.md`: conditions for future LinusBio MENA analytics (none active).
- **Kept on purpose:** links to LinusBio (US) home and the NJ laboratory address (attribution, authorised lab), scientific and government references, own social accounts (LinkedIn still the LinusBio US page, owner decision 5 Dec), the press release's quoted "www.traced.life" (plain text), US review snapshot (owner decision open).
- **Checks:** `npm test` 634/634, typecheck clean, `check:portal` (now also SEO and remnants checks); live: 57/57 sitemap pages 200, no US IDs, correct canonical/hreflang, all requests to www.tracedmena.life only; portal pages and `/portal` `X-Robots-Tag: noindex`; `/api/v1/health` ok.

## 2026-12-09: Kit labels: 8 mm and 6 mm wrap-around QR layouts for the 15 mm tube (LIVE 9 Dec ~12:45 Riyadh, owner: "go ahead deploy it": API traced-api:52b807e, website tracedlife-ct52q4mpe from 8079c24; physical print/scan test still pending)
- Owner's request: two more options in the Kit labels "QR size and layout" list, after 12 mm: **8 mm** and **6 mm** (45 × 25 mm label only). "22.6 mm — Original" stays the default (byte-identical test unchanged); existing layouts, Kit IDs, QR content and kit generation unchanged; no migration.
- Design for the 15 mm tube (circumference ~47.1 mm; the 45 mm label width goes round it): `label-pdf.ts` `layout: 'wrap'` prints the same QR **three times**, 15 mm apart (~115°), each with its 4-module quiet zone; each copy spans only ~61° (8 mm) / ~46° (6 mm) of the tube, so it stays nearly flat and one copy faces the scanner wherever the tube is turned. The Kit ID (8 pt bold) and "TRACED MENA" run **along** the tube (rotated 90°), which does not curve.
- Printer resolutions as for the other layouts (modules snapped down to whole dots, never enlarged): 8 mm → 8 / 5.63 (1 dot) / 7.62 mm (2 dots) at exact / 203 / 300 dpi; 6 mm → 6 / 5.63 (1 dot) / 3.81 mm (1 dot). 1-dot modules are at the printer's limit; 8 mm at 300 dpi is the strongest candidate. The admin page shows the actual size, plus a wrap-around hint (EN/AR).
- Audit: PDF download and browser print record `layout` (`qr8` / `qr6`) and `resolution` in the existing print audit metadata, as for the other layouts.
- Tests: `kit-label-layout.test.ts` (three identical copies, quiet zones clear of text, Kit ID along the axis, dot alignment, decode on a simulated 15 mm tube at every resolution); `kit-label-options.test.ts` (catalogue, audit for all six combinations, filenames, SVG); e2e: dropdown order and hints, and the label (server SVG, rendered) wrapped on a simulated 15 mm tube and filmed by the fake camera scans in the **Partner** (EN exact, AR 300 dpi), **Inventory** (MENA receive, 203 dpi) and **Laboratory** (300 dpi) portals (`test/helpers/tube.ts`, `tubeLabelVideo`). Physical print/scan NOT done.
- Test print PDFs (synthetic QR, A4 sheet with 50 mm and 47.1 mm bars) and instructions: private evidence folder `kit-qr-size-test-2026-12-09-8mm-6mm/`.

## 2026-12-08: US Shopify store code and third-party trackers removed from the public website (owner approved removal and deploy)
- Owner's request "Remove Legacy US Shopify Dependencies and Trackers". Before: every public page contacted 14 outside hosts on load (US store traced.life, Shopify CDN/Shop Pay/analytics/telemetry, Microsoft Clarity, Seal Subscriptions, Awin via CloudFront, GoAffPro, ReelUp, Okendo, YouTube). After: **none** on page load (runtime audit of all 57 pages: 0 outside requests, 985 images, 0 broken, 0 4xx, 0 JS errors, 0 font errors). YouTube loads only when a visitor presses play, from youtube-nocookie.com.
- `scripts/remove-legacy-store.mjs` (idempotent, `--check` in `check:portal`); copies kept on tracedmena.life: Okendo review CSS/icon font, policy CSS, YouTube thumbnail (`scripts/external-assets.json`). Reviews: `scripts/snapshot-reviews.mjs` → `/media/traced-reviews.json` (25 published reviews, text only); `traced-reviews.js` reads it. Review photo spinner fixed (local copy). Two-value theme config stub replaces the store config; static empty `/cart.js`; `/youtube-embed.js` click-to-play facade.
- Also removed: the copy tool's form hijack that offered to send any form submission to the US site.
- Visible text and page structure unchanged on all 56 pages (compared before/after). Portals untouched. Full audit: `docs/website/THIRD-PARTY-AUDIT-2026-12-08.md`. Tests: frontend suite gains 4 checks (no outside loads, idempotent cleanup, YouTube facade, local reviews).

## 2026-12-08: Every website image served from tracedmena.life (LIVE: website tracedlife-fn273az6w from 6a1281e, with the Privacy Notice v1.1 pages)
- Owner's request: "move all images to tracedmena.life". 33 images that the public pages loaded from traced.life, Shopify's CDN (cdn.shopify.com), Okendo review photos and Reelup video thumbnails are copied into `dist/media/` (Vercel, ~11 MB, public marketing images, no personal data); all 318 references in 56 public pages (EN + AR) are rewritten. Page images use `/media/<file>`; meta tags (og:image), schema.org and widget JSON use the absolute `https://www.tracedmena.life/media/<file>`.
- `scripts/localize-external-images.mjs`: copies are named by the SHA-256 of their source URL and by their real format (the store serves some ".png" URLs as JPEG); accepted only with HTTP 200, an image content type, ≤ 20 MB and matching file magic (SVG without scripts). `scripts/external-images.json` records source → copy, hash and size. `--check` (now part of `npm run check:portal`) fails if a page references an external image again.
- Deliberately left: the Reelup tracking pixel (`cdn-v2.reelup.io/track.png`, not a picture) and the Okendo widget's icon font (`oke-widget-icons.*.svg`). Videos and widget scripts are not images and still load from their providers.
- Verified locally: no broken image on `/`, `/sa/en/`, `/sa/ar/`, `/sa/en/products/test/`, `/sa/ar/products/test/` (50 rendered on the product page); only the tracking pixel loads from elsewhere. Website-only change: no API deploy, no QR or link change.

## 2026-12-08: URL structure by country, then language (LIVE: website tracedlife-3fb76v1p0, API traced-api:42b890f)
- Owner's request: tracedmena.life stays the regional domain. `/` is the country and language selector (Saudi Arabia only for now); pages live under `/sa/ar/` (Arabic) and `/sa/en/` (English); future markets follow the same pattern (`/ae/ar/`, `/ae/en/`). The `/traced/` segment is dropped (e.g. `/sa/ar/products/test/`).
- Files: `dist/traced/**` moved to `dist/sa/en/**`, `dist/ar/traced/**` to `dist/sa/ar/**` (git mv, history kept); all internal links, canonical/og/hreflang URLs, portal shells, header/footer links rewritten. `dist/index.html` is the selector (remembers the visitor's choice; `/?choose` shows it again). `dist/ar/index.html` removed.
- Redirects: `middleware.ts` `legacyPath()` sends every old URL with a permanent **301** to its new equivalent, query kept (browsers keep the #fragment): `/traced/<x>` → `/sa/en/<x>`, `/ar/traced/<x>` → `/sa/ar/<x>`, `/ar/` → `/sa/ar/`. Customer QR codes (`/traced/c/#c1_…`), printed kit labels (`/traced/k/#k1_…`), sample labels and links in emails already sent keep working. Former pilot-access links go to the new paths.
- Server (needs an API deploy): emailed links (`modules/auth/links.ts`), customer QR (`/sa/en|ar/c/#…`) and new kit labels (`/sa/en/k/#…`) use the new paths. Scanning is unchanged (the token after `#` is read; old and new codes both scan).
- Portal JS: `core/paths.js` derives country and language from `/<country>/<language>/` (`siteRoot()`, `countryOf()`); `safeNext` accepts only the new portal paths. `language-switch.js` switches `/sa/en/…` ↔ `/sa/ar/…`. Portal asset version `20261208-sa`.
- Build/patch scripts, `vercel.json` (portal no-store/noindex headers now `/sa/(en|ar)/(account|staff|admin|lab|c|s|k)/`; press-release redirects 301 to the new paths), tests (unit, middleware, frontend guard against old links, e2e) updated.

## 2026-12-08: Production pilot access gate REMOVED (owner-authorised)
- Owner's instruction: remove the Pilot Access password from the customer-facing portal completely (frontend, backend, deployment configuration), not just hide it; this supersedes "keep the website access password enabled".
- `middleware.ts`: no gate, no pilot cookie, no `/api/pilot/access`; only the same-origin API rewrite remains (a leftover pilot cookie is stripped before the API). Old links to `/traced/pilot-access/` get a 308 to the same-site page in `?next=`, else the TRACED home page.
- Removed: the access pages (EN/AR), `traced-pilot.css/js`, `scripts/build-pilot-pages.mjs`, API `POST /api/v1/pilot/attempt` and its test. `scripts/build-public-site.mjs` no longer needs a pilot password or launch switches for a production portal build (only `middleware.ts`).
- Vercel: `TRACED_PILOT_PASSWORD` to be removed from Production after the deploy (TRACED_PILOT_GATE / TRACED_LAUNCH_APPROVED were never set).
- Unchanged: each portal's own sign-in, roles and server-side permissions; two-step verification optional (owner policy); registration, consent pack v1.0, Kit ID/QR validation, the 101 authorised Wareed branches.
- Wareed production state (same day): 102 branches imported (vm_77), 101 activated and authorised for collection + drop-off by the owner's decision "All 101, not Hail 2" (vm_79, audited per branch); WAR-087 Hail Branch 2 inactive.
- Tests: `server/test/vercel-middleware.test.ts` rewritten (no gate; old-link redirect is same-site only).

## 2026-12-08: Wareed branch network, organisation-wide staff access, cross-branch collection, kit pool and transfers (LOCAL ONLY, not deployed)
- Owner's request (sections 1–15). Report: `docs/wareed/WAREED-INTEGRATION-REPORT.md`; deployment and rollback: `docs/wareed/DEPLOY-AND-ROLLBACK.md`; directory and verification: `docs/wareed/`.
- Migration 0038 (additive): branch directory fields, `staff_partner_assignments` (no delete; history kept), view `staff_effective_branches`, `kit_events.from_branch_id`, permission `branch.authorize`. Grants in `server/sql/production-roles.sql`.
- Directory import CLI `server/src/cli/import-branch-directory.ts` (dry run / import, one transaction, change report). New branches inactive and not authorised; earlier Phase 9 records adopted by map link or unambiguous name; missing branches flagged, never deleted.
- API: organisation access for staff; working branch validated per request; collection at any authorised branch of the same organisation (actual branch on the sample, preferred branch kept, audited); Wareed-only customer branch list; kits to "Wareed – All Branches", dispatch destination, audited transfers; branch authorisation, history and CSV export.
- Portal (EN/AR): Admin Branches, Kits, Staff; Staff working-branch picker and cross-branch notice; customer branch finder (region/city/search, map links, verified hours only).
- Tests: `server/test/wareed-network.test.ts` (8), `server/test/e2e/wareed.spec.ts`; existing tests updated for the new rules (cross-branch within an organisation now allowed; new branches need authorisation before customers see them).

## 2026-12-07: PRODUCTION TRANSITION: www.tracedmena.life and every portal now run on the production database `traced`
- Owner's instruction: permanent transition of the website and all portals together; access password kept for now; unfinished registration and clinical services stay off; no new database, website or paid infrastructure.
- `deploy/oci/vm/vm_74_production_cutover.sh` (new): `check` (read-only; renders the production environment with the current `vm_07` generator and validates it in a throwaway container), `switch` (backs up every server file `vm_07` rewrites, runs `vm_07 … production`, restores the pilot configuration automatically if production is unhealthy, then revokes CONNECT on `traced_preview` from the application roles), `verify` (read-only), `ref` (moves the production API to another image with automatic rollback) and `invite` (production account for an owner-named person). The first check stopped the switch: the server's installed env generator predated the production-key branch and would have given production the pilot's keys.
- Pilot Kit ID range for production: 197 (was 187). The closed pilot ended at TRC-SA-00197 (10 unprinted kits were generated after the 18:10 inventory); typed IDs up to 00197 need the production QR for identity-critical steps (`server/src/config.ts`; test updated). Backend 562/562, typecheck clean.
- Live: API `traced-api:fd9e0f3`, NODE_ENV=production, database `traced`, production keys; `vm_74 verify` 0 failures: 0 rows in every operational table, counters 0 (first IDs TRC-SA-00001, CUS-SA-00001, TRC-SA-12/26-00001), unknown/pilot session cookies 401, application roles cannot connect to `traced_preview`. Website `dpl_3AJCWzPoNqyAvvNiXUBFH96vdr4d` (gate unchanged: portal pages 303, `/api/v1` 401, API host direct 403).

## 2026-12-07: Store page: the copied US store price removed from metadata (website only)
- Owner's decision after the pricing removal. The Store page (EN/AR), copied from the US store, still carried the US product's price (USD 299, subscription USD 239) where only search engines and scripts see it: the `og:price` tags, `offers` in its two schema.org Product blocks, and the inline store and analytics data. `scripts/patch-public-update-2026-12.mjs` step 10 (`noStorePrice`, Store page only, idempotent) removes the tags and the `offers`, and sets the inline values to null / "" so the scripts stay valid (script parse results unchanged; JSON-LD still valid). Visible content unchanged.
- Test: `server/test/frontend.test.ts` "packages show no pricing…" now also asserts no price data in either Store page and valid JSON-LD.

## 2026-12-07: Public website: packages without pricing, Duo wording, US address labelled "Lab" (EN/AR; website only)
- Owner's request. Store page (`/traced/products/test/`, `/ar/traced/products/test/`), `scripts/packages-content.mjs`: the three packages (Traced Single (Essential), Traced Duo, Traced Care Membership) no longer show any price — total, annual and per-test prices, SAR amounts, the price labels and the VAT sentence ("All prices are in Saudi riyals (SAR) and include VAT." / "جميع الأسعار بالريال السعودي…") are removed from the cards and the comparison table, with no "contact for pricing" placeholder. The "Enquire about this package" buttons are unchanged.
- Traced Duo: "Two doctor reviews" / "مراجعتان طبيتان", "One blood panel" / "مجموعة واحدة من فحوصات الدم"; comparison "2" and "1" (no "partner doctors" / "confirmatory"). The comparison table keeps five rows: tests, frequency, doctor reviews, blood panels, care coordinator.
- Footer (`scripts/attribution.mjs`, all public and portal footers): the LinusBio New Jersey address is labelled "Lab:" / "المختبر:" (was "Office:" / "المكتب:"); address and link unchanged.
- `dist/traced-packages.css` (`?v=20261207b`): price styles removed, heading spacing adjusted, list items stay together and the enquiry buttons align at the bottom of each card; long facts wrap instead of overflowing.
- Checked: no package price remains in the pages or their metadata (the only structured price data is the copied US store's USD 299 product data, which is not a package price). The Arabic Terms and Conditions (§5-2) still say prices are shown on the website and include VAT; legal documents are only replaced with the owner's approved text, so it is unchanged.
- Test: `server/test/frontend.test.ts` "packages show no pricing…" (no price text in either language, 3 cards and 3 enquiry buttons, 5 comparison rows, Duo wording, "Lab" footer on every page with the credit). No backend, database, Kit ID, QR or workflow change.

## 2026-12-07: Production backend staging prepared (internal only; nothing activated)
- `deploy/oci/create-prod-secrets.sh`: production-only `TOKEN_HMAC_KEY`, `DATA_ENCRYPTION_KEY` and `AUDIT_CHECKPOINT_KEY` (`traced-prod-*` in the existing Vault; never printed; an existing secret is never replaced). The pilot keeps its own keys, so its archive and backups stay readable and nothing it signed or encrypted is valid in production.
- `deploy/oci/vm/vm_71_prod_backend_stage.sh`: runs `traced-api-prod` with `NODE_ENV=production` on `traced`, on the internal database network only (no host port, not reachable by Caddy, no timers), and verifies it read-only (production refusals, keys differ from the pilot, counters 0 so the first IDs stay TRC-SA-00001 / CUS-SA-00001 / TRC-SA-MM/YY-00001). `invite` creates an account for an owner-named person only (no defaults, synthetic addresses refused).
- `vm_07_api_install.sh` production mode: uses the `traced-prod-*` keys and keeps production audit checkpoints apart (`checkpoints/production`, bucket prefix `production/`). Preview mode unchanged.
- `vm_72_pilot_label_inventory.sh` (read-only): every pilot kit that may exist physically, with print history, for the retrieval and destruction record before production reuses TRC-SA-00001.
- `deploy/oci/vmrun.sh`: refuses a second concurrent run (lock), so two sessions can no longer overwrite each other's Run Command.
- `docs/deploy/production-go-live-runbook.md`: the current preparation, go-live and rollback procedure. No server code changed.

## 2026-12-07: Admin ERP: every kit QR size and label layout for physical testing (45 × 25 mm; default unchanged)
- Owner's request: test all sizes physically from the Admin ERP before choosing one. Admin Portal → Kits → Print labels (selected kits, a batch, or one kit's "Print label") → Label size **45 × 25 mm** → **QR size and layout**: 22.6 mm — Original (default), 18 mm, 15 mm, 12 mm, Flag A — 15 mm (13 mm tube panel), Flag B — 17 mm (9 mm tube panel); **Printer resolution**: Exact physical dimensions (default), 203 DPI, 300 DPI.
- The page shows the actual QR size including the quiet zone and, when printer alignment changes it, says so (e.g. "Printer-aligned QR: 16.9 mm instead of 18 mm (3 printer dots per module at 203 DPI)"). Alignment never enlarges the QR. The flag layouts show folding instructions.
- Preview, browser print and PDF download share one geometry: the new `GET /admin/kits/:id/label.svg?size&layout&resolution` (kit.manage, no-store, not recorded as a print) is converted from the PDF drawing operators. `POST /admin/kits/labels.pdf` and `/admin/kits/label-print` accept optional `layout` and `resolution` (45 × 25 mm only, otherwise 422 `LABEL_LAYOUT_INVALID`); the audit entry of a non-default print records them; the PDF file name carries them. `GET /admin/kits/labels` lists the layouts with their actual geometry (from a placeholder of the QR's length, never a token).
- Unchanged: the default selection (50 × 30 mm; on 45 × 25 mm "Original" + "Exact" is byte-identical to before, tested), Kit IDs, QR tokens and content, QR security, the reprint-reason rule, print records (`kit_label_prints`, no migration), chain of custody, the pilot gate, production (not activated).
- Tests: `server/test/kit-label-layout.test.ts` (+2: option mapping, SVG = PDF modules), `server/test/kit-label-options.test.ts` (new, 7 API tests), Playwright kit-inventory journey extended (layout, resolution, geometry text, SVG preview at 45 mm, PDF file name).

## 2026-12-07: Permanent kit label: smaller-QR test layouts and a flag label (physical tube test; nothing approved)
- Owner's physical test: the kit QR (22.6 mm incl. quiet zone on the 45 × 25 mm label) scans flat but not on the curved sample tube.
- `server/src/modules/identifiers/label-pdf.ts`: optional layout settings for test prints only: `qrMm` (QR size incl. the 4-module quiet zone; tested 18 / 15 / 12 mm, vertically centred), `dpi` (snaps modules to whole printer dots and the dot grid; at 203 dpi the only even-module sizes are 11.3 / 16.9 / 22.5 mm), `layout: 'flag'` (tube panel with the vertical Kit ID + two fold-together flag panels each carrying the same QR and Kit ID; `flagTubeMm` 8–15 mm). Same QR content, Kit ID, page size and vector black-on-white drawing.
- Unchanged: the default layout of every size (byte-identical, enforced by `server/test/kit-label-layout.test.ts`), the API (`/admin/kits/labels.pdf` sizes), the admin portal, Kit ID format, QR tokens and security, identifiers, registration QR codes, custody and the database. No variant is offered to admins until the owner confirms a size by physical scanning.
- Test PDFs (synthetic, real-format QR content) with instructions and simulation results are kept outside the public repository.

## 2026-12-07: Pilot and production can never be confused (migration 0036; production preparation, nothing activated)
- Migration **0036** (additive): `deployment_environment`, one row set once and never changed (UPDATE/DELETE/TRUNCATE refused). `deploy/oci/vm/vm_70_mark_db_environment.sh` marks `traced_preview` (and restored copies) `pilot` and `traced` `production` (dry run unless `yes`).
- Start-up check: a production server (`NODE_ENV=production`) refuses to start unless its database is marked `production`, so it can never write real records into `traced_preview`. A pilot or development server refuses the database marked `production`. Development seeding, `dev:test-accounts` and the UAT shared-password tool also refuse it, whatever `NODE_ENV` says. Unmarked databases (local development, tests) are unchanged.
- QR generations: the pilot, development and tests keep issuing `k1_` (kit) and `c1_` (order) codes; a production server issues `k2_` / `c2_` and refuses every pilot-generation code with `PILOT_QR_NOT_VALID` ("This QR code is from the closed TRACED pilot and is not valid…", EN/AR; order-QR refusals audited as `pilot_qr`). Pilot codes could not resolve in a separate production database anyway (random 256-bit tokens looked up by keyed hash); the explicit refusal stops staff from falling back to typing the printed Kit ID. Portal scanners accept both generations; the server decides.
- Residual risk (owner decision, not code): a typed Kit ID is plain text. If production starts again at `TRC-SA-00001`, a printed pilot label's Kit ID text equals a production Kit ID. Every printed pilot label must be retrieved or destroyed before launch (the pilot's `kit_label_prints` lists what was printed).
- Read-only VM scripts: `vm_68_pilot_archive_compare.sh` (row count of every table and both audit chains, pilot vs restored copy) and `vm_69_prod_db_inspect_full.sh` (production `traced`: migrations, every table, identifier counters, highest identifiers issued, account counts and e-mail domains only).

## 2026-12-07: Home visit registered without a branch; internal branch assignment (migration 0035)
- Fix: a Wareed home visit with a home location still showed "Choose a collection branch". The requirement sat in all three layers: the form always validated the branch, the API required `branchId`, and `registrations.branch_id` was NOT NULL.
- Rule (form, API and database): the customer chooses a branch only for a **Wareed branch collection** or a **home kit handed in at a Wareed branch**. A **Wareed home visit** and a **home kit returned by DHL/Aramex** are registered without one. The home visit still needs the home location (pin, Google Maps or Apple Maps link) and a mobile number. A branch sent with a home visit (picked earlier, then hidden) is ignored and never decides the assignment. Migration **0035** (additive): `registrations.branch_id` nullable with CHECK `registrations_branch_required`; `registration_branch_transfers.from_branch_id` nullable (first assignment).
- Form: the branch section is hidden for a home visit and a courier home kit, and has no hidden validation. Switching back to a branch collection (or to the Wareed drop-off) shows it again and requires it. The review page and order page say "Wareed will contact you to arrange your home visit based on the location you provided." (EN/AR), with no branch and no scheduled visit implied.
- The Tracking ID and QR are issued at registration without a branch. A QR scanned before a branch is assigned is refused with `BRANCH_NOT_ASSIGNED` (audited).
- Coordinator: home-visit coordinators see requests without a branch (listed first) with the location and contact. They **assign one of their own Wareed home-visit branches** explicitly (`GET /staff/home-visits/branches`, `POST /staff/home-visits/:id/branch`); nothing is assigned automatically or by proximity. Scheduling and staff assignment need the branch first. The assignment is recorded as a first transfer (from no branch), with audit `home_visit.branch_assigned`; it sends no customer e-mail and shows no "branch changed" notice. After that, only that branch's coordinators see the visit; administrators change it with a branch transfer.
- Admin: an order without a branch shows "Not assigned yet" and an **Assign branch** action (first assignment, no e-mail, audit `registration.branch_assigned`). A courier home kit needs its receiving branch before a kit is assigned (`BRANCH_NOT_ASSIGNED`), because that branch's staff receive the returned kit.
- The order confirmation e-mail for a home visit names no branch and says Wareed will contact the customer; its first instruction explains that the QR is scanned at home. On the customer's order page, the QR hint and instruction 1 say the same for a home visit (no "collection branch"). Lists, exports, kit details and the customer view handle orders without a branch.
- Not changed (owner/DPO to decide): collection instruction 3 in the e-mail and the privacy notice still mention an identity check, although `1234e99` removed it from the Partner Portal. Unassigned home-visit requests (with location and contact) are visible to the coordinators of every Wareed home-visit branch until one is assigned.

## 2026-12-07: No identity check in the Partner Portal; partner-level MENA pickup (migration 0034; local, not deployed)
- Owner decision: partner staff no longer check the patient's or the parent/guardian's identity document before collection. The identity form and its development simulation are removed from the Partner Portal; the server no longer requires `IDENTITY_NOT_VERIFIED` / `GUARDIAN_NOT_VERIFIED`; collection instructions `0.2-provisional` drop the identity step and checklist item; new samples carry no identity link (0034 relaxes `samples_collection_evidence`; earlier samples keep theirs). A linked kit, Partner ID, consent, questionnaire and area of collection are still required.
- Partner Pickups: the employee chooses the partner (one entry, e.g. Wareed, with the total waiting) instead of each branch; kits from all of the partner's branches are listed and accepted, each recorded against its own branch. `POST /admin/mena/pickups/check|confirm` accept `partner` (or the older `branchId`); a kit of another partner is refused (`PICKUP_WRONG_PARTNER`).

## 2026-12-07: Order form changes requested by the owner (migration 0033; deployed `8d277a8`, website `dpl_9up4ovdxWvkYWsVSVsQKXtoWL1Bq`)
- Date of birth: day, month and year selects (full date).
- Wareed home visit: the customer shares the home location: **Use my current location** (browser location, only after the customer allows it) or a pasted Google Maps / Apple Maps link (https only), plus optional address and directions. Required for a home visit, refused for other methods (`HOME_LOCATION_REQUIRED`, `HOME_LOCATION_LINK_INVALID`). Stored encrypted (`home_visit_locations`, 0033); shown only in the admin order record and to the branch's home-visit coordinators; never sent to the laboratory, in e-mails or exports. Not kept in the saved draft. `Permissions-Policy` now allows `geolocation=(self)`.
- Consent: the typed-name signature is removed; one **Agree to all** button ticks C1–C4 (each box stays visible and can be unticked). The record keeps the order-form name with method `account_confirmation` (0033 widens the method check; earlier `typed_name` records unchanged; older clients may still send a typed name).
- Home postal code optional in every country (still checked when entered); the laboratory view shows it as unanswered when empty.
- Lifestyle questions: **Skip optional questionnaire** moved to the top of the page.

## 2026-12-07: Operational corrections (no migration; deployed `698be9d`)
- Partner Portal kits: a scanned or typed kit is looked up first (`POST /staff/kits/receipt-lookup`, changes nothing, branch-isolated) and received only after **Confirm receipt**; an already-received kit says so plainly.
- International shipments: shipping form and dispatch / cancel actions shown only with the shipping permission; **Prepare shipment** disabled with no ready kit; a duplicate tracking number warns once; in-page confirmation for dispatch and cancellation (no browser dialogs).
- Central inventory: accepting a kit from hold requires how the hold was resolved (`HOLD_RESOLUTION_REQUIRED`, enforced by the server); the hold stays visible as "Earlier hold"; separate messages for "no action at this stage" and "no permission".
- Branch filters list active branches, plus inactive branches that still hold records (grouped separately); branches page filters by status and search with pages; staff list pages.
- Admin customer page shows the Customer ID (also in its API); shipment dates use the standard date format; home-kit requests say what happens next instead of showing a bare timestamp.
- Identity check form: visible labels and a month list; laboratory questionnaire: restricted district shows the correct wording; audit log details no longer wrap one character per line and the area filter includes kits, central inventory, shipments and laboratories.

## 2026-12-07: Operational portal shell and design tokens (website `dpl_2wsJnA2WcL2wU1wKv9jKYgGjLNT2`)
- Sidebar / icon rail / drawer for the admin, laboratory and Partner portals (EN/AR); semantic tokens mapped to the current palette (no colour change). Details `docs/phase-4/erp-shell-and-tokens.md`.

## 2026-12-07: Revised report review workflow (migration 0032; deployed `763c1af`)
- A physician's clinical decision (Approved, Further Investigation Required, Corrections Required, Not Approved) now returns to LinusBio MENA ("Physician Review Completed — Awaiting MENA Decision"); only an approved decision can be accepted, anything else blocks release. Physicians never release or route to the laboratory.
- Reviewers can refer a report to a named active physician (or any physician) with a reason and remarks, after QA or later; physicians see only reports in their scope. Responsible reviewer recorded, controlled reassignment, internal `review_task` notification (no patient data).
- Reviewer dashboard: cards, view tabs, search (Kit, Order, LIS, Customer ID), physician and date filters, sort, pagination, failed-notification count. Record page: three primary actions, physician decision form, MENA decision panel, release confirmation summary.
- Customers see neutral stages only (Report in review / Report available).
- Pilot-only synthetic single-reviewer release policy (`PILOT_RELEASE_POLICY`, `vm_67`): record-level conditions, fails safe to two people, recorded immutably; production allows only two people. Details `docs/phase-9/report-workflow-v2.md`.

## 2026-12-06: Optional two-step for every role, QR e-mail outcomes, in-page report viewer, bilingual labels (migrations 0028–0029; local, not deployed)
- Owner decision: two-step verification is optional for every role (0028, additive; supersedes 0027's flags). Accounts that turned it on always verify (no bypass); others sign in with their password and are never forced to a setup page. New self-service **Turn off two-step verification** (password + current code or recovery code, ends other sessions, audited, rate limited). `PILOT_MFA_OPTIONAL` no longer has any effect; `vm_59` refuses `mandatory`.
- QR e-mails whose QR is no longer active when the sender reaches them are closed as **skipped** with a reason (0029) and audited, not counted as failures and never sent; customers cannot request a QR e-mail when no active QR exists.
- Report **View** opens a shared in-page PDF viewer (bundled pdf.js, Apache-2.0, served from this origin; paging, zoom, fit, keyboard, EN/AR, mobile) in Report Management, Physician Review and My Reports. No change to the security headers; no new tab or `blob:` URL.
- About 120 missing EN/AR labels (roles, e-mail kinds, audit actions, kit-details events, audit areas); Kit Details, registration history and the audit tables show labels instead of internal codes; staff role filter lists every staff role; the invite form no longer pre-ticks a role and clears roles and branches after each invitation; the e-mail monitor filters all 12 e-mail kinds. Arabic drafts still need an authorised reviewer. New coverage test `i18n-coverage.test.ts`.
- Privileged-account review: exact-list deactivation mode (`vm_58 <ref> deactivate dry|yes ops/<list>`), touching only the addresses on an owner-approved list kept outside the repository.

## 2026-12-06: Security hardening: mandatory staff two-step, identity-simulation guard, privileged-account review (migration 0027; local, not deployed)
- Two-step verification is required for every staff-side role, including Partner Staff and home-visit coordinators (migration 0027, additive). Enforced by the server before any permission check; portals send staff to setup/verification. In the pilot's optional mode, accounts that have enrolled must always verify. Self-service **Two-step verification** card in Admin and Partner Portal settings (status, setup, new recovery codes, lost-device guidance; EN/AR).
- Simulated identity outcome limited to synthetic test accounts (IETF-reserved domains) on top of the development flag that production refuses; refused attempts audited; a simulated result never counts for a non-synthetic account at collection.
- Privileged-account review tool (`server/src/cli/privileged-accounts.ts`, `vm_57` read-only, `vm_58` dry run by default) and pilot switch `vm_59_pilot_mfa_mode.sh`. Procedure: `docs/security/staff-two-step-verification.md`.

## 2026-12-06: Partner Portal rename + LinusBio MENA physical pickup (D16, migration 0026)
- "Collection Staff Portal" is now **Partner Portal** / بوابة الشركاء (roles, URLs and API unchanged). Partner Staff mark kits **Ready for MENA pickup** (validated, condition required, no courier); domestic dispatch is refused by the backend (`DOMESTIC_DISPATCH_RETIRED`).
- New Central Inventory → **Partner Pickups** (`mena.pickup`): queue filters, camera/USB/typed scan, per-kit verification, individual or batch **Confirm pickup from Partner** (one event per kit), new status `picked_up_from_partner`, separate arrival scan. Append-only partner handover acknowledgement. Partner inventory counts from the database. Kit Details and customer timelines updated. Legacy `dispatched_to_mena` records stay receivable; no pickups fabricated. Details `docs/milestone-k/partner-pickup.md`.

## 2026-12-03: Shop anchor scroll inlined (final); press link fixed; icon finding retracted
- Live re-check showed the deferred anchor script could wait ~3 s behind third-party deferred scripts; the code is now inlined (`scripts/public-snippets/anchor-scroll.js`, patch step 8) and keeps the packages in place while images load. Commit `5326d7a`, Vercel `dpl_14WHWJMN44YAkDxHoUfdqSTA5rRc`; live 20/20 fresh loads at the packages (0.49–0.93 s), before DOMContentLoaded.
- Press article folder renamed from `…traced™-…` to an ASCII slug (EN + AR), two links updated, permanent redirects from the old address; 2 regression tests. Header Shop/My Account names verified in Chromium's accessibility tree (finding was a tool false positive).

## 2026-12-03: Shop opens at the packages on phones (deployed)
- On phones the Store page's own scroll to `#traced-packages` arrived 1.5–3 s late or not at all. New self-hosted `dist/traced-anchor-scroll.js`, loaded only on the two Store pages (patch step 8, idempotent); regression test. Commit `cf79f6f`, Vercel `dpl_D2H9uxfBgY7Q5Cv8sLJNWHXNJ6Yn`; live 20/20 loads at the packages (phone, tablet, desktop, EN/AR).

## 2026-12-03: Public website header logo returns home (deployed)
- The 1 Dec Store-navigation patch had rewritten the header logo of all 55 public pages to the Store packages. Patch fixed (no crossing of link boundaries + `homeLogo` step), pages repaired, 3 regression tests. Commit `60f1b6c`, Vercel `dpl_7pYQzLHpiicjC6Ph5geCiPNk6ogG`.

## 2026-12-01: public website corrections published
- What We Test animation, Science text, social links (LinkedIn removed), three SAR packages via Shop/المتجر, Arabic regulatory sentence. `dpl_5b6vR3bHGKgAC9p6K7AJTfePCvx5`. English regulatory draft, T&C, Privacy Policy and logo pending.

## 2026-12-01: LinusBio MENA Central Inventory (migration 0025) deployed to the pilot
- Wareed → MENA receipt/inspection → international shipment → laboratory; role `mena_inventory`; lab sees kits only after MENA's dispatch; second Kit QR scan confirms the report upload; ClamAV recovered (`TestDatabases no`). Backend `traced-api:50fa173`, website `dpl_6VSoVDWWa76LcjHaKudKBSNgAydk`. Live 203/203 + 21/21.

## 2026-12-01: live UAT seed on the pilot
- `vm_38` guard limited to the seed's own addresses (the 28 Nov `-u1128` accounts no longer block it); new read-only `vm_45_uat_inventory.sh`; UAT account directory.

## 2026-12-01: K4 + five identifiers (0024) + P0 fix deployed to the pilot
- Backend `traced-api:38bceb4`, website `dpl_E5p9qaF6aqvZyatoBa8vDKSuHhyF`, migration 0024 on `traced_preview` only after backup and verified restore into a new database. Journeys 184/184 + 21/21; report store 27/27.

## 2026-12-01: Five-identifier correction (D10 final) + P0 registration fix (local; deployment awaits approval)
- Exactly five business identifiers. Sample ID and sample QR removed: generation, `samples.sample_code`/`sample_seq`/interim `kit_id` (migration 0024; old values archived read-only in `sample_legacy_refs`; kit-less historical samples quarantined, no invented Kit IDs), sample label pages/endpoints, API fields (`sampleId` → `kitId`; upload `sampleRecordId`), search (Kit ID or Order ID), exports (`current_kit_id`). Collection requires a permanent kit. Reports must be filed under the sample's Kit ID (approval and release refused otherwise). Recollection: same Order ID, new Kit ID.
- P0: a returning customer's new registration was refused with the collected-sample message although nothing changed (strict comparison against the reused "Myself" record; pilot birth-month form vs stored full date; letter case). Same-person details now never modify the record; a real difference after collection gives `PATIENT_DETAILS_DIFFER` naming the fields. Neutral "Important information" note above Submit (EN/AR).
- Test-harness fix: cluster-wide role setup serialised (pre-existing parallel race). UAT seed: scenarios A2 (returning customer) and E (rejected kit + replacement kit). Backend 445/445, browser 33/33, UAT dry run 124 OK / 0 failed + Scenario D released by `uat-reviewer` locally.
- Morning: K4 backend was switched on the pilot (`78c394f`) and rolled back to `c2222e1` at the owner's request; pilot DB unchanged (0001–0023).

## 2026-12-01: K4 (local; deployment waits for the owner's Oracle sign-in)
- Laboratory confirms the Kit ID from the physical label (scan the kit QR or type it; paste blocked). Client IP: without the proxy secret only the socket peer is used. Super-admin MFA reset needs a fresh authenticator code. Every report file part read is audited. Commit `581d5d5`; backend 434/434, browser 33/33.
- UAT seed: Scenario D is QA-approved by the seed-only reviewer so the owner's `uat-reviewer` can release it under D6 (found while writing the UAT guide). UAT guide `docs/milestone-k/uat-guide.md`.

## 2026-12-01: K3 deployed: central Kit Details
- Scanning or typing a Kit ID on the admin kit page shows identifiers, order, customer (by permission), indicators, samples, laboratory, reports, timeline and audit; every view audited. Backend `traced-api:c2222e1`, website `dpl_B2WYCfnvYTBNB1hWTJWE7UkscC3R`; vm_13 183/183 (vm_28 not run: OCI session expired).

## 2026-11-30/12-01: K2 deployed: report and kit lifecycle
- Migration 0023 (kit integrity guards) on `traced_preview` only. Two different users for QA and release (D6); revocation withdraws the release in one transaction (D7); cancel/transfer release the kit (home kits quarantined); damaged terminal, missing recoverable with confirmations (D9). Backend `f3ade3a`, website `dpl_7aU2KSwkbhEeo4Wei6FjRD2j16x8`; journeys 183/183 + 21/21.

## 2026-11-30: K1 deployed: privacy and laboratory isolation
- Six identifiers for collection staff and laboratory; initials "M. A."; laboratories see only samples routed to them (dispatch requires a destination laboratory; LIS ID only by the assigned laboratory); partners get status only (D5). Backend `09473eb`, website `dpl_DSfwbptduWPsP5WQNNo8o1Jq22Ad`; journeys 177/177 + 21/21.

## 2026-11-30: Milestone 6 deployed to the pilot
- Backend `traced-api:d6c53d0` (no migration), website `dpl_AYeSV2R2n6191qn19TJGJPs4nncK`. Journeys 169/169 + 21/21; report-store restore 16/16 incl. personalised files; alarms and alert subscription confirmed.

## 2026-11-30: Milestone 6 (local)
- Report-store recovery check covers personalised reports; a refused release no longer uses up the authenticator code; clearer single-use code hints.
- Authorisation sweep covers 11 roles; e2e isolation fixes; performance results regenerated.
- Milestone 6 documents (readiness matrix, approval register, security assessment, runbook, checklists).

## 2026-11-30: Milestone 5 deployed to the pilot
- Backend `traced-api:462c92a`, migration 0022 on `traced_preview` only, `PILOT_REPORT_RELEASE` on (vm_36), website `dpl_HLcmgy2MUYt6XkeK5SU6tmCfBUd2`. Journeys 167/167 (re-run after a journey fix) + 21/21; resources stable.

## 2026-11-30: Milestone 5 (local)
- Migration 0022. LinusBio MENA QA review, physician routing (under 18; laboratory flags; missing flags), local personalisation upload (approved cover template, human-reviewed Arabic summary, clean scan mandatory), authorised release with a fresh code, revocation and replacement.
- Customer My Reports (EN/AR) and a report-ready email after release only. Partner report viewer/downloader roles; the laboratory 'report available' action is retired under `PILOT_REPORT_RELEASE`.
- 10 new tests; 418/418; e2e 33/33.

## 2026-11-30: Milestone 4 corrections deployed to the pilot
- Backend `traced-api:67caff3`, migration 0021 on `traced_preview` only, website `dpl_GKGFnKwDiJ9WRZiVh7bQHXYe2po9`. Journeys 133/133 + 21/21; resources stable.

## 2026-11-30: Milestone 4 corrections (local)
- Customer questionnaire (section 1 + current residential location) and optional Q1–Q10 inside the order wizard, required by the server at order creation (QUESTIONNAIRE_REQUIRED); privacy notice first; numbered headings; customer draft banner removed; encrypted server-side order drafts; 48 h staff reassessment; area 'Other' note; lab sees residence country/region/city (district restricted). Pack revision 1.0-r2; migration 0021; geo dataset sa-geo-2026-11-30.1. Tests 408/408.

## 2026-11-30: Milestone 4 (local)
- Final role permissions (staff indicators only, lab questionnaire without consent, coordinator role), three collection workflows, B4 blind-match identity + guardian verification, payment status, home visits, home kits, permanent Kit QR in custody and lab, destination laboratory, digital Part D, customer order progress, 45 × 25 mm label PDF. Migration 0020. Tests 391/391.

## 2026-11-30: Package 2C customer orders + partner kit linking (pilot)
- Migration 0019 (collection method, kit.link); My Orders, saved patients, order confirmation email with Customer ID/Order ID/date/status/Track link; partner kit QR linking with read-only consent/questionnaire status, kit consumed at collection, recollection needs a new kit; public privacy pages no longer redirect to the US PDF and carry an "under review" notice. Backend `traced-api:fec91bf`, website `dpl_FXZ4HANUVDZhBMVtEhQUYai1QSsc`; journeys 112/112 + 21/21.

## 2026-11-30: Consent pack draft r1 + questionnaire deployed to the pilot
- Backend `traced-api:952397a`, migration 0018 on `traced_preview` only, website `dpl_7jsT8e7yPsgTxpHPUcsRNPZ3gP2A`, PILOT_CONSENT_PACK on. Journeys 101/101 + 21/21; resources stable.

## 2026-11-30: Milestone 2 consent pack draft r1 + questionnaire (local)
- Consent pack LBM-TRC-CON-001 1.0-r1 (DRAFT: Gender wording, declaration item 3 removed; C3 kept) with signed order consents, withdrawal, encrypted Part C questionnaire and collection eligibility; migration 0018; `PILOT_CONSENT_PACK` (pilot only). Tests 375/375.

## 2026-11-30: Package 2B + Wareed directory preview deployed to the pilot
- Backend `traced-api:16c3d5c`, migrations 0016–0017 on `traced_preview` only, website `dpl_GX4UfQCTzC7uLJQNg6o1kPW9jNjV`, PILOT_BRANCH_DIRECTORY on (83 branches still inactive/unauthorised). Journeys 98/98 + 21/21; resources stable.

## 2026-11-30: Package 2B (kit inventory) and Wareed directory preview (built, not deployed)
- Migrations 0016 (kit dispatches, label prints, kit.receive) and 0017 (preferred branch). Admin kit inventory, labels, allocation, dispatch, partner receipt, kit scan; customer Wareed directory preview behind PILOT_BRANCH_DIRECTORY. Tests 361/361.

## 2026-11-30: Packages 1 + 2A deployed to the pilot
- Backend `traced-api:f330b42`, migrations 0014–0015 on `traced_preview` only, website `dpl_HFjnXT7zMBFx79cLCt6o4GosVWFH`, ClamAV running (egress network + config fixes in vm_29; vm_33 diagnostics), 83 Wareed branches imported inactive. Journeys 85/85 + 21/21; backup/restore passed; ClamAV ~964 MB RAM, 25 MB scan 2.6 s.

## 2026-11-30: Phase 9 Package 2A (identifier foundation; built, not deployed)
- Migration 0015: Customer ID, partners, laboratories, kits/batches/events (opaque QR), external Partner ID and LIS ID tables, kit assignments, new permissions. Customer ID issued at verification; Order ID = tracking ID; Partner ID / LIS ID APIs; admin identifiers view; Wareed directory importer; "Order ID" wording; Customer ID on the dashboard. Tests 353/353, e2e 32/32.

## 2026-11-30: Identifier architecture assessment
- `docs/phase-9/identifier-architecture.md`: reuse map, additive model (kits, partners, laboratories, external refs), one-QR permission model, consent-pack gap, decisions I1–I8, revised estimate. No code changes.

## 2026-11-29: Phase 9 Package 1 (built, not deployed)
- Lab PDF upload (chunked), worker-thread PDF inspection (structure, active content, identity EN/AR incl. metadata/hidden text/file name), ClamAV, quarantine/pending review, versions, encrypted pilot storage with quota and recovery check, admin lab-reports page (status only), migration 0014, `PILOT_REPORTS` (refused in production), vm_29/30/31. Tests 345/345, e2e 32/32.

## 2026-11-29: Stage C/D acceleration plan
- Three-group split, decision sheet B1–B14, implementation sequence and ≈ 214–264 h estimate (`docs/phase-9/stage-c-d-acceleration-plan.md`). No code changes.

## 2026-11-29: D12 deployed to the restricted pilot
- Backend `traced-api:3e5c26e` (no migration), website `dpl_HsiwsisDarGoeF8HEbHh7zmzTMgu`; pilot backup first. Deployed journey gains 4 D12 lab privacy checks (65/65); Phase 9 journey 21/21.

## 2026-11-29: D12 terminology correction (owner)
- Lab label "Sex at birth" → **"Gender" / "الجنس"** (registration-form wording) in the lab scan page, EN/AR keys and privacy line; API key `sexAtBirth` → `patientGender` (same as the staff view; `sexAtBirth` was never deployed). Database values unchanged.
- `CLAUDE.md` and `docs/MASTER_HANDOVER.md`: Cloud Run/Cloud SQL references replaced with the live Oracle Cloud setup; migration status 0013 (`traced_preview`) / 0011 (`traced`).

## 2026-11-29: Phase 9 D12, lab age + sex at birth (local, pushed, NOT deployed)
- `labSampleView` adds `patientAge` (whole years only, `approximate` for birth-month records) and `sexAtBirth`; `LAB_SAMPLE_KEYS` updated. Dashboard/history unchanged (no age/sex).
- Lab scan page shows "Patient age" (≈ when approximate, with an explanatory note) and "Sex at birth"; privacy line rewritten (EN/AR). No migration.
- Tests: 3 new (month-only approximation, restricted-field canary across all lab endpoints, unauthorised roles); existing lab and e2e assertions updated. 328/328, e2e 32/32.

## 2026-11-29: Phase 9 Stage C/D design
- Pilot month/year journey 21/21; consolidated Stage C/D design and Wareed branch directory (83 entries) for owner approval. No code changes.

## 2026-11-29: Phase 9 Stage B (pilot only)
- Birth month/year without a day and optional mobile behind `PILOT_REGISTRATION_PHASE9`; migration 0013 (additive) on `traced_preview` only; conservative age rule; portal month/year selector EN/AR; approximate-age display; 9 tests.

## 2026-11-29: Phase 9 Stage A deployed
- Published to www (`dpl_EuBXRicYe1JFZFzosPEtQrNh72Hk`); pilot backend `traced-api:19ca030`; read-only helpers `vm_25_account_status.sh`, `vm_26_email_template_check.sh`.

## 2026-11-29: Phase 9 Stage A (built)
- TRACED MENA logo on public pages, portals, pilot page and emails; footer attribution (EN/AR); Arabic-only landing with redirects and fixed SEO metadata; three collection-method cards; `scripts/patch-traced-brand.mjs` in `check:portal`; email logo test. Impact assessment `docs/phase-9-impact-assessment.md`.

## 2026-11-29: Phase 8F pilot deployment of the consent tool
- Pilot API image `traced-api:e035127`; migration 0012 applied to `traced_preview` only (production `traced` unchanged at 0011).
- New pilot-only scripts: `vm_22_preview_backup.sh` (encrypted pilot DB backup + migration status of both DBs), `vm_23_preview_set_ref.sh` (switch/rollback the pilot image), `vm_24_preview_consent_tool_test.sh` (server acceptance test, synthetic documents).
- Atomicity test added (13 consent tests). Report `docs/deploy/phase-8f-report.md`.

## 2026-11-28 (night): Phase 8E consent publishing tool
- `publish-consent` command (`server/src/cli/publish-consent.ts`, `server/src/modules/consents/publish.ts`): approved EN/AR consent releases with version, approval reference, effective date, publisher, checksum, dry run, one transaction, audit `consent.published`; never overwrites; refuses provisional/placeholder/synthetic-in-production text and incomplete sets.
- Migration `0012_consent_publishing.sql` (additive): `approval_reference`, `published_by`; approved rows need both; approval fields immutable; provisional can never become approved.
- `deploy/oci/vm/vm_21_publish_consent.sh`, `deploy/oci/upload-consent-release.sh`, `docs/deploy/consent-publishing.md`.
- Proposals: `docs/identity-verification-staff-led-proposal.md`, `docs/deploy/phase-8e-launch-blockers.md`. Tests 314/314.

## 2026-11-28: Phase 8D release preparation; homepage header video
- `docs/deploy/production-release-readiness.md`: production DB inspection, consent/clinical status, identity-verification options, MFA, device checklist, email and DNS checks, audit protection proposal, production switch procedure, release gate, rollback and incident response.
- `deploy/oci/vm/vm_20_prod_db_inspect.sh` (read-only).
- Homepage header video replaced with the new cut (`55a17fa`), deployed.

## 2026-11-28: final user acceptance testing
- Real-browser UAT on www.tracedmena.life for customer, collection staff, lab, admin, super admin and auditor, plus recollection, route inventory, gate, responsive and an X-Forwarded-For spoofing check: passed, no new bugs (`docs/deploy/final-user-acceptance-report.md`).
- Sign Out fixed before the UAT (fddcc9c): a refused sign-out no longer pretends to succeed; regression tests for every role.
- New read-only helper scripts `deploy/oci/vm/vm_17_uat_accounts.sh`, `vm_18_captured_link.sh`, `vm_19_ratelimit_ips.sh` (preview only; refuse non-synthetic addresses).
- Tests 302/302.

## 2026-11-28: fix for signed-in writes through www
- The middleware's API rewrite now forwards all request headers. Vercel's override list is exhaustive, and Origin, X-CSRF-Token and Content-Type had been dropped, so every signed-in POST failed the CSRF check. Tests 296/296.

## 2026-11-28: pilot-only optional MFA; CSRF security log
- `PILOT_MFA_OPTIONAL` (owner request): privileged roles sign in without two-step verification in the restricted pilot. It is refused in production. Tests (3).
- CSRF rejections are logged with shapes only (reason, origin match, header length, cookie names).

## 2026-11-28: branded pilot access page (no browser pop-up)
- `middleware.ts`: portal pages redirect to `/traced/pilot-access/` or `/ar/traced/pilot-access/` (token fragment kept). `POST /api/pilot/access` checks the origin, counts the attempt with the API rate limiter (10/client/15 min, fail closed) and sets a signed HttpOnly `__Host-` cookie (12 h). API and assets answer 401 JSON without the cookie.
- API `POST /api/v1/pilot/attempt` (proxy-secret only).
- Launch switch: the gate is off only with `TRACED_PILOT_GATE=off` **and** `TRACED_LAUNCH_APPROVED=yes`; the production build guard was updated.
- Pages generated by `scripts/build-pilot-pages.mjs` (EN/AR, TRACED tokens, fonts and logo) and checked in `check:portal`.
- Fixed a test-harness race (parallel files reset the cluster-wide `traced_app` password); this caused the earlier intermittent failures.

## 2026-11-28: restricted pilot live on www.tracedmena.life
- Production (www, plus `tracedlife.vercel.app`) now serves the portal behind the path-based pilot gate; the marketing site stays public. Alternate hosts and encoded paths are gated.
- The API origin moved to `https://www.tracedmena.life` (preview mode, `traced_preview`). All emailed links use www, and no Vercel account is needed.
- Fresh admin invitation to info@tracedmena.life; old links invalidated (audited).
- Safeguard: production builds are refused unless the pilot password (12+) is configured. It refused 3 builds before the password was set.
- Rollback checkpoint recorded (`dpl_9WTxpjM6hhSyzXJjHX8RKw8vpF9n`).

## 2026-11-27 (late): audited email change; preview super admin = info@tracedmena.life
- `changeUserEmail` service + `change-user-email` CLI + `vm_14_change_email.sh`: keeps id/roles/history, revokes sessions, expires links, audits, optional fresh invitation; refused in production; tests (3).
- Preview: synthetic customer moved to `test-customer-info@preview.tracedmena.test`; super admin moved from `info+admin@` to info@tracedmena.life with a fresh setup email. Audit chain intact.
- `vm_08`: the invitation container joins the edge network, so the first send succeeds.

## 2026-11-27 (late): preview connected; deployed e2e 61/61
- Vercel → API connected (proxy secret = Vault content in the base64 form the Console shows).
- Preview-only mail capture (`MAIL_CAPTURE_DOMAINS`, refused in production) and deployed journey `vm_13_e2e.sh`: 61/61.
- Fixes: `vm_07` restarts on re-run; label print needs `size` (role test now strict); diagnostics validate Caddy config first.
- `docs/deploy/preview-testing-guide.md` (portal URLs, test accounts, what to test).

## 2026-11-27 (night): Phase 8C restricted preview live
- API at https://api.tracedmena.life (Caddy + Let's Encrypt, TLS 1.3, HSTS); preview mode on synthetic `traced_preview`; NSG opens 443/80 only.
- Caddy forwards `/api/v1/*` only with the Vercel proxy secret (403 otherwise); `/internal` 404.
- Resend: sender `TRACED <info@tracedmena.life>`, reply-to info@; 9/9 test emails sent (retry verified). Privacy review `docs/security/resend-privacy-review.md`.
- Jobs: outbox, audit checkpoint + append-only upload (overwrite/delete refused), nightly backup, health metrics; 7 OCI alarms (topic `traced-ops-alerts`).
- Vercel: Preview-only env (`TRACED_BUILD_PORTAL`, `TRACED_API_ORIGIN`), root `middleware.ts`; `trailingSlash` removed (it pre-empted the middleware); camera allowed same-origin; portal pages `no-store`/`noindex`.
- New scripts: `open-web-ports.sh`, `create-monitoring.sh`, `vm_09`–`vm_12`. Report `docs/deploy/phase-8c-report.md`.

## 2026-11-27 (late): domain and fixed IP
- Domain **tracedmena.life** (Squarespace DNS); API host **api.tracedmena.life**.
- Reserved public IP **84.13.153.140** (`traced-api-ip`, free) attached to `traced-app-1` (`deploy/oci/reserve-ip.sh`). The server still has no open inbound ports.
- `traced-proxy-secret` generated into Vault (`deploy/oci/create-proxy-secret.sh`).

## 2026-11-27 (late): API go-live preparation
- `docs/deploy/api-go-live-guide.md`: domain, reserved IP (free), DNS, Resend setup and verification, key into Vault, sender, Vercel restricted preview, proxy secret, first super admins.
- Restricted preview design:
  - separate database `traced_preview`;
  - `vm_07 … preview` runs in development mode for synthetic end-to-end testing;
  - production mode only after the release gate.
- `scripts/build-public-site.mjs`: `TRACED_BUILD_PORTAL=1` includes the portal in Vercel **Preview** builds; it is refused in production builds.
- `AUTO_MIGRATE` config switch (default true): the preview API connects as `traced_app`, which cannot run the migration runner (proved by a new layout test).
- `deploy/oci/store-resend-key.ps1` (the owner stores the key with hidden input), `vm_08_create_admin.sh`, a dependency-free Vercel middleware template; `vm_02` now takes a database name.
- Found: production registration needs **approved consent texts** (8, EN/AR); the current ones are provisional. Added as hard blocker D-N.

## 2026-11-27 (night): Oracle server and database live
- Pay As You Go upgrade completed. `traced-app-1` (A1.Flex 1 OCPU / 4 GB / 50 GB, Ubuntu 24.04, Riyadh) launched on the first attempt; no SSH, no inbound ports, SSH/rpcbind disabled.
- PostgreSQL 18.7 container (no published port), `traced` owned by `traced_migrator`, migrations 0001–0011 applied and checksums re-verified, production roles applied, security verification passed.
- Nightly encrypted backups (gpg AES-256, Vault passphrase) to Riyadh Object Storage; real backup + restore check passed (34/34 tables).
- Fixes: postgres data-directory ownership; Dockerfile builds with npm 11.6.2 (lockfile author); verification probes; fail-fast on expired OCI session.
- Prepared (not run): `vm_07_api_install.sh` (API + Caddy HTTPS + timers + checkpoint upload), `docs/deploy/vercel-middleware.example.ts`.
- `docs/deploy/launch-plan-1-dec.md` (consolidated decisions, safety matrix, regression checklist), `docs/deploy/oci-hosting-report.md`, `docs/deploy/sccc-assessment.md`.
- Tests: 271/271 unit/integration, 30/30 browser.

## 2026-11-27 (evening): Oracle hosting approved; server launch paused
- Created in Riyadh (free): network with no inbound access, Vault + software key + 9 generated secrets, encrypted private buckets for backups (35-day lifecycle) and audit checkpoints (400-day retention, unlocked), Object Storage service policy, Run Command permission.
- `traced-app-1` (A1.Flex 1 OCPU / 4 GB) not created: Out of host capacity. Retries stopped; Pay As You Go upgrade requested by the owner. One more owner-requested attempt at 13:54 UTC also returned Out of host capacity.
- `deploy/oci/`: admin scripts (network, secrets, buckets, launch, Run Command runner) and VM scripts (PostgreSQL, migrations + roles, verification, nightly encrypted backup + restore check, cloud-init).
- New test `server/test/oci-db-layout.test.ts` (8) for the Oracle database layout.

## 2026-11-27: Hosting moved to Oracle Cloud (governance only; nothing billable)
- Public website (no portal) live at https://tracedlife.vercel.app (`scripts/build-public-site.mjs`, `vercel.json`, `.vercelignore`).
- Google Cloud: project `traced-production` created, then blocked (Dammam refused for the billing account); kept empty.
- Oracle Cloud tenancy `karamait` (Riyadh): compartment `TRACED`, tag namespace `KaRamaIT` with cost-tracking tags and defaults, budget EUR 23.25/month with 50/80/100% + forecast alerts, groups `TRACED-Operators` and `KaRamaIT-Finance-Readers`, dynamic group `TRACED-Instances`, three least-privilege policies.
- `docs/deploy/oci-plan.md`: tenancy facts, IAM matrix, expenditure reporting, proposed Riyadh architecture, EUR pricing, cost estimate (EUR 0 within Always Free; worst case ≈ SAR 64 incl. VAT), risks and decisions.

## 2026-11-27: Phase 8 preparation (Stage 8A done; nothing provisioned)
- Local manual-testing worktree upgraded to `dee1101`; dev DB migrated 0009 → 0011 after an online backup with verified restore (32/32 tables); data verified unchanged.
- New local-only CLI `npm run dev:db-backup` (online physical backup + restore test); `.dev-db-backups/` and `.dev-audit-checkpoints/` gitignored.
- `server/sql/production-roles.sql`: asserts instead of setting superuser-only role attributes (Cloud SQL owner is not a superuser).
- `docs/deploy/phase-8-preparation.md`: project and IAM matrix, Cloud Run/Cloud SQL configuration and exact (unexecuted) commands, secret inventory from the code, Vercel review (live site not deployed from this repo), Scheduler + independent checkpoint project, Resend/DNS, billing alerts, repository visibility, stages 8A–8D, release gate, decisions D1–D13.
- `docs/deploy/cost-estimate.md`: verified Dammam list prices; ≈ SAR 72–79/month incl. VAT for 100–1,000 registrations.
- `docs/manual-testing.md` §7–8: Phase 7 features and local backup/rollback.
- Fixed: time-of-day bug in an admin audit-log test.

## 2026-11-26: Phase 7, security hardening and production readiness (local only)
- Auth: super-admin reset of two-step verification; self-service recovery-code regeneration; production config guards (scheduler credential, https origin, export limits); `HOST`.
- Migration **0010**: signed audit checkpoints, verification records, range verification, custody digest, TRUNCATE guards. Migration **0011**: performance indexes.
- Audit integrity service + admin page; scheduled checkpoint/verify; Cloud Scheduler OIDC verification.
- `production-roles.sql` rewritten per table and tested (app runs as `traced_app`).
- Super-admin personal-data export (fresh TOTP, reason, minimisation, limits, CSV-safe, audited, not stored) + admin page.
- Performance run (`npm run test:perf`), backup drill (`npm run drill:backup`), outbox attempt cap, camera tests isolated per browser, screenshots redacted in memory, orphan cleanup script, history QR scanner.
- Docs: threat model, security assessment, permission matrix, DB permissions, audit integrity runbook, privacy review, performance, backup, device checklist, deployment templates, launch checklist, Phase 8 plan, cost estimate, rollback.
- Tests: 263 / 263 unit/integration, 30 / 30 browser.

## 2026-11-26: Phase 6, physical sample identification and chain of custody
- Migration **0009**: sample IDs `TRC-SA-MM/YY-XXXXX-SXX` (reuses `samples.sample_code`, per-registration sequence, immutable), `sample_qr_tokens` (`s1_`), append-only `custody_events`, `sample_label_prints`, `recollection_authorizations`, status email kinds.
- Collection creates the sample ID, sample QR and initial custody event; staff Samples page (package, ready, dispatch) and printable labels (50×30 default; audited reprints); **laboratory portal** (`/traced/lab/`, MFA, no patient data): receipt with condition, accept/reject, analysis, report available; admin custody list/record, appended corrections, recollection authorisation (new customer QR, fresh collection → `-S02`); customer timeline; optional status emails (`CUSTOMER_STATUS_EMAILS`).
- Fixed: idempotent replay under concurrency; label CSS colliding with form labels; reprint button label; invisible character in the screenshot-redaction pattern (now also covers sample tokens).
- Tests: 216 unit + 27 browser.

## 2026-11-26: Stage A, manual-testing preparation and login improvements
- Customer sign-in page: discreet **Staff Login | Admin Login** links (Arabic دخول الموظفين | دخول الإدارة).
- One shared `homeFor()` routes every role to its own portal from any sign-in page; `next` links are honoured only inside the account's own area; customer-only pages send staff/admins to their portal; roles without a portal get a clear notice.
- `npm run dev:test-accounts`: local-only synthetic accounts (customer, collection staff at DEV-RUH-01, admin, super admin, auditor) via one-time links; refuses production / non-local DB / real mail; stores no passwords.
- `docs/manual-testing.md`; tests 204 unit + 24 browser.

## 2026-11-26: Phase 5 finalised
- Final verification: typecheck clean, 200/200 unit+integration, 22/22 browser, `npm audit` 0, secrets scan clean.
- Browser-test harness: per-run embedded-PostgreSQL data directory so an orphaned Windows worker can't block the next run (tested with a locked leftover directory).
- Evidence: MFA key and recovery codes masked; 13 customer QR codes redacted from committed screenshots; `redact-qr.ts` runs automatically on every screenshot; new test fails if a committed screenshot contains a decodable QR token or MFA code.
- `docs/phase-6-plan.md` (proposed, awaiting approval).

## 2026-11-26: Phase 5, authorized admin portal
- **Milestone 1 (`898705e`):** trusted-proxy hardening (`TRUSTED_PROXY_HOPS`/`_CIDRS`/`_SECRET`; leftmost X-Forwarded-For no longer trusted; production must configure it).
- **Milestone 2 (`405a1f0`):** migration **0008** (permission `instructions.draft`, user status metadata, `registration_branch_transfers`, `collection_instruction_drafts`, instruction approval columns, `registration_branch_changed` email, indexes); admin API under `server/src/modules/admin/`; audit viewer filters and redaction.
- **Milestone 3:** admin portal pages (13 EN/AR pages incl. MFA enrolment), customer branch-change notice, MFA setup QR image, 6 admin browser tests, 20 screenshots, `docs/phase-5-report.md`.
- **Fixed:** race in the last-super-admin guard; invite message wiped on reload; page-level permission guard.

## 2026-11-26: Phase 4 verified and handover system added
- Independent re-verification on a new Claude account: typecheck clean, 154/154 tests, 16/16 browser tests, portal checks pass, `npm audit` 0 vulnerabilities, no tracked secrets.
- Added `CLAUDE.md` and the handover documents (`docs/MASTER_HANDOVER.md`, `HANDOVER.md`, `PROJECT_CONTEXT.md`, `DEVELOPMENT_PROGRESS.md`, `DECISIONS.md`, `TEST_STATUS.md`, this file) and `docs/phase-5-plan.md`.
- Found: leftmost `X-Forwarded-For` trust when `TRUST_PROXY=true` (pre-existing since Phase 1; fix proposed for Phase 5 pre-work). Found: GitHub default branch is `feature/traced-portal`.

## 2026-11-26: Phase 4, collection staff portal (`2debbf1`)
- Migration **0007**: QR `used` state + terminal-state trigger; `collection_instructions`, `collection_sessions`, `identity_verifications`, `samples`.
- Collection service (single-transaction confirmation; one live sample per registration), staff API, admin QR revocation API, shared QR lifecycle service, Cloud Scheduler outbox endpoint, `DB_POOL_MAX`.
- Staff portal (EN/AR): sign-in, dashboard, camera/USB/manual scanner (vendored `@zxing/browser` 0.2.1), identity framework (dev-only simulation), checklist, history.
- Removed `qr/validation.service.ts`. Fixed: microsecond timestamp loss in the verification check, patient/collection lock ordering.
- Tests 154 (+25), browser 16 (+7).

## 2026-11-26: Phase 3, tracking IDs, QR and email (`66d4b00`)
- Migrations **0005** (tracking sequences, QR tokens, patient revisions, staff branch assignments, email outbox) and **0006** (allocator fix).
- Tracking ID engine, PNG/SVG QR, replacement and revocation, public QR landing page, bilingual email templates and outbox. Tests 129.

## Phases 1–2: auth, RBAC, audit and customer portal (`cdcb44d`)
- Migrations **0001–0004**. Custom auth (argon2, sessions, CSRF, lockout, MFA, recovery codes, invitations), audit hash chain, rate limits; customer portal with five-step registration, consents and EN/AR. Enforced UTF-8 for embedded PostgreSQL. Tests 86, browser 9.

## Baseline
- `0e54770` static site split from the LinusBio MENA website; `a9e5832` byte-exact static files.
