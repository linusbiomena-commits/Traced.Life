# TRACED MENA: cookie consent and LinusBio MENA analytics (implementation record)

Status (14 Dec 2026): LIVE on www.tracedmena.life (`dpl_EpxdTqqJwddhhLDve22tUCvXXZ1k`, commit `78a6d2d`), GTM-PGWWG4K9 version 2 published,
Privacy Policy v1.1 section 15 published (effective 14 December 2026). Live check: `node scripts/verify-consent-live.cjs https://www.tracedmena.life` (39 checks,
sends real GA4 page views). Rollback: redeploy `tracedlife-k0krt6p9m` and publish GTM version 1. History below.

Earlier status (13 Dec 2026): built and verified; NOT live on www.tracedmena.life.
The code is in the repository and runs on local and Vercel preview hosts for testing. On the production hostnames it
does nothing (no banner, no footer link, no Google request) until `LIVE_HOSTS` in `dist/traced-consent.js` is set
after the owner's approvals. This also protects against another session deploying the website before approval.

Protected preview (Vercel Authentication; open while signed in to Vercel; includes the approved Privacy Policy section 15): https://tracedlife-rek6j8mo3-linus-bio-mena.vercel.app
(deployment `dpl_4pstrxuVPgab2QhJNwWbtUtbX47j`, commit `1e60753` built with `--preview`). GTM steps before publication: `docs/website/gtm/GTM-SETUP.md`. Production is unchanged (`tracedlife-k0krt6p9m`).

Design (owner, 13 Dec 2026, from the reference image): no heading; the consent text with the Privacy Policy link at its
end on the left; three outlined buttons of equal size on the right (Manage Preferences, Accept All, Reject
Non-Essential); a round close button. No bold text. No essential / analytics category panel: Manage Preferences opens
the Privacy Policy cookie section (`/sa/<lang>/policies/privacy-policy/#cookies`), and the footer Cookie Settings link
reopens the banner to change or withdraw the choice.

## Files
| File | Purpose |
|---|---|
| `dist/traced-consent.js` | Banner, preferences, consent storage, Consent Mode, consent-gated Tag Manager loader |
| `dist/traced-consent.css` | Floating corner panel (brand palette), responsive and RTL |
| `scripts/patch-consent-2026-12.mjs` | Adds the script to the 57 public pages and the footer "Cookie Settings" link; `--check` in `check:portal` |
| `scripts/remove-store-remnants-2026-12.mjs` | Allow-list: only `G-WX8FDHWF1B` and `GTM-PGWWG4K9` anywhere in `dist`; Google, Ads, Clarity, Meta, TikTok and LinkedIn loaders only in `traced-consent.js` |
| `scripts/verify-consent.mjs` | Browser verification (57 checks): `node scripts/verify-consent.mjs <base-url> [screenshot-dir]` |
| `server/test/frontend.test.ts` | "cookie consent and LinusBio MENA analytics" tests |

## Configuration
- IDs (LinusBio MENA only): GA4 `G-WX8FDHWF1B`, GTM `GTM-PGWWG4K9`. Google Tag "GA4 – TRACED MENA" fires on the
  Custom Event `mena_analytics_consent_granted`, requires `analytics_storage`, once per page.
- Consent record: `localStorage["traced-consent"] = {v, analytics, method, ts}` (first-party, same for English and
  Arabic). `method` is `accept_all`, `reject` or `closed`. Valid 180 days; raising `CONSENT_VERSION`
  after a material policy change asks everyone again.
- Defaults: `analytics_storage`, `ad_storage`, `ad_user_data`, `ad_personalization` = denied (local dataLayer only;
  nothing is fetched). `ads_data_redaction` true, `url_passthrough` false.
- On analytics consent: consent update (`analytics_storage` granted, advertising denied), then `gtag('set')` with the
  sanitised `page_location` (origin + path), `page_referrer` (external: origin only; private internal paths: empty),
  Google signals and ad personalisation off, `cookie_expires` 180 days; then Tag Manager loads once; then the event
  `mena_analytics_consent_granted` (with `mena_page_location`, `mena_page_referrer`, `mena_page_title`). One event and
  one Tag Manager load per page; saved consent restores this on later public pages.
- Close (X), Escape or Reject: essential only, stored, nothing loaded.
- Withdrawal (footer Cookie Settings reopens the banner, then Reject Non-Essential): consent denied, `_ga`, `_ga_WX8FDHWF1B`, `_gid`,
  `_gat*`, `_gcl*` cookies deleted, page reloads without Google.
- Where it runs: application-level allow-list `/`, `/sa/(ar|en)/` and `/sa/(ar|en)/(pages|products|blogs|policies)/…`
  only. Never on `/sa/*/account|staff|admin|lab|c|s|k/…`, `/portal/…` or `/api/…` (customer, partner, staff, admin,
  lab and reviewer portals, sign-in, sign-up, registration, tracking, reports). Those pages do not include the script,
  and their CSP (`script-src 'self'; connect-src 'self'`) blocks Google even if it were added.

## Owner settings in Google (before publishing the container)
In GA4 (G-WX8FDHWF1B), Admin:
1. Data streams, web stream: Enhanced measurement OFF (also stops automatic form, scroll, outbound-click and
   site-search events).
2. Data collection: Google signals OFF; user-provided data collection OFF; granular location and device data OFF.
3. Data retention: 2 months; reset on new activity off.
4. Product links: no Google Ads link and no BigQuery link for now.
5. Data streams, Configure tag settings: Configure your domains left empty (no cross-domain with traced.life).
6. Ads personalisation disabled for all regions.

In GTM (GTM-PGWWG4K9):
1. Google Tag "GA4 – TRACED MENA": Tag ID `G-WX8FDHWF1B`; trigger Custom Event `mena_analytics_consent_granted`;
   Advanced, Consent settings, require additional consent `analytics_storage`; firing option Once per page.
2. Recommended configuration parameters on that tag (in addition to the website's `gtag('set')`):
   `page_location` = Data Layer Variable `mena_page_location`; `page_referrer` = DLV `mena_page_referrer`;
   `allow_google_signals` = false; `allow_ad_personalization_signals` = false.
3. No other tags (no Ads, Conversion Linker, Clarity, Meta, custom HTML) and no Consent Initialization, Initialization,
   All Pages, DOM Ready or Window Loaded trigger on any tag: the container boots with consent denied and the update
   follows it, so only the custom event may fire the GA4 tag. Keep "require additional consent analytics_storage":
   with it the tag is blocked (no cookieless ping) whenever analytics is denied.
4. Check with Preview (Tag Assistant) on the Vercel preview URL: the tag fires only after Accept or analytics on,
   once per page.

## When to publish the GTM container
Publish only after all of these:
1. DONE 13 Dec 2026: the owner approved the banner ("Approve the banner"): wording EN/AR, layout and screenshots of `e910230`.
2. DONE 13 Dec 2026: LinusBio MENA Legal approved the privacy disclosures (relayed by the owner; approval register A21).
   The approved EN/AR section 15 is prepared in `scripts/patch-privacy-cookies-2026-12.mjs` (held back: `PUBLISH = false`).
3. The GA4 admin settings above are done, and Tag Assistant preview on the Vercel preview shows the expected behaviour.

Then the owner publishes the container and tells the developer, who in one release (a) adds the production hosts to
`LIVE_HOSTS` and raises `CONSENT_VERSION_TAG`, (b) sets `PUBLISH = true` and `EFFECTIVE` (EN/AR date) in
`scripts/patch-privacy-cookies-2026-12.mjs` and runs it (section 15 + version 1.1 in section 14; a test fails if analytics
and the policy are not switched on together), (c) deploys, and
(d) verifies on www.tracedmena.life with the network log (reject: no Google request; accept: one `gtm.js` and one GA4
`collect` with sanitised URLs) and GA4 Realtime (only public pages, no query strings).
Publishing the container before step (a) is harmless: the production site never loads it until then.

## Tag Assistant "Consent not configured" (investigated 14 Dec 2026)
Reported by the owner on `tracedlife-rk6jqf88z`: API calls correct (default all denied; update analytics granted, ads
denied), GA4 tag fired once, but the Consent tab said "Consent not configured. Default consent state has not been set yet".
- Cause: in `startAnalytics` the consent update was queued before the container snippet (`gtm.js`). Because GTM is only
  requested after the click, GTM found default and update already waiting and processed them together before its own
  Consent Initialization event. Google's documented order is default, then the container snippet, then the update after
  the visitor's choice. GTM's own consent store showed the default was applied and not late (`usedDefault` true,
  `wasSetLate` false), so tags were never at risk; the problem was in what Tag Assistant reported, not in enforcement.
- Fix (`2397374`): queue order is now consent default (script start) -> `gtm.js` -> consent update -> custom event.
  GTM still loads only after Accept All or a saved yes; no `config`/`event` commands, `url_passthrough` false,
  `ads_data_redaction` true, so nothing is sent while denied.
- Re-check by the owner in Tag Assistant on the new preview: select the first "Consent" message (On-page Default all
  denied), then the Consent Initialization event (default shown, no "not configured"), then the later Consent message
  (On-page Update analytics granted, ads denied), then the custom event (GA4 tag fired once, its consent check met).
  If the Consent tab still says "not configured" on those events, do not publish; send a screenshot of the selected event.
- Second report (14 Dec, preview `hkhvzn5hj`): events in the right order (default 2, Consent Initialization 5, Container
  Loaded 7, update 8, custom event 10) but the Consent tab still said "not configured".
  - Tag Assistant's own code (debug app, `consent-tab`): the message is shown when the selected message's consent record
    has neither a default nor an update registered and the container did not set consent itself
    (`!usedContainerConsent && !default && !update`). Tag Assistant attributes on-page gtag consent commands to its
    record only when it receives them in sequence; with GTM requested after the click, all commands arrive in one burst
    as the debug session starts, so the record can stay empty. Reporting limitation, not enforcement.
  - Ground truth from the actual GA4 request (Google tag G-WX8FDHWF1B, request aborted so nothing was sent):
    `gcs=G101` (analytics granted, ads denied), `gcd=13q3r3q3q5` (all four denied by default, only analytics updated to
    granted), `npa=1`. Consent works.
  - Real problem found while checking: Google's tag takes the browser address for its first page_view and ignores
    `page_location`, so a query string (utm tags, e-mail links) would have reached GA4. Fixed in `1e60753`: the query
    is removed from the address (`history.replaceState`, fragment kept) before GTM loads, and public pages use
    `<meta name="referrer" content="strict-origin">` (portals already send no referrer). Verified in the GA4 request.
  - GTM consent template (`docs/website/gtm/traced-mena-consent-mode.tpl`, steps in `GTM-SETUP.md`): not needed for the
    consent to work, but it is Google's recommended way to set consent inside Tag Manager and makes the container record
    the default and update itself on Consent Initialization, which is what Tag Assistant's Consent tab reads. It reads the
    saved choice, never grants advertising and loads nothing earlier.
- Delayed loading itself is intended (strict basic consent) and remains: Tag Assistant cannot see the page before the
  click because nothing from Google is on the page before the click.

## Verification (13 Dec 2026, local static build, Edge)
`node scripts/verify-consent.mjs http://localhost:8768`: 57/57 checks passed. Covered: first visit (no other-host
request, no Google cookies), EN/AR desktop geometry (bottom-right, 20 px, 630 px wide, three equal buttons, no
heading, link inside the text, no overflow), close X, reject, accept (order consent update, GTM, event; one GTM
request; sanitised location; no synthetic personal value in requests), returning visitor across EN/AR, five portal
pages with consent granted (no script, no dataLayer, no Google request), withdrawal from the footer (banner reopens,
reject, reload, cookies cleared), Manage Preferences EN/AR (opens the policy, no choice stored, nothing loaded), mobile
EN/AR and tablet (inside the screen, under 60 % of the height, 44 px touch targets). The GTM container is unpublished,
so no GA4 `collect` request was possible yet; GA4 Realtime is verified after publication.
