# TRACED MENA public website: security and privacy controls

Last updated: 13 Dec 2026. Scope: www.tracedmena.life (Vercel project `tracedlife`). Portal security is documented
with the API and portal docs.

## Third-party code
- Public pages load nothing from other hosts on page load (verified 13 Dec 2026). Images, fonts, video and scripts are
  served from tracedmena.life.
- The only third-party code that can ever load is LinusBio MENA's Google Tag Manager (`GTM-PGWWG4K9`, GA4
  `G-WX8FDHWF1B`), only from `dist/traced-consent.js`, only after a visitor grants analytics consent, only on the
  public-page allow-list, and only on hosts in `LIVE_HOSTS` (empty in production until approval). See `COOKIE-CONSENT.md`.
- Build guards (`npm run check:portal`, `npm test`):
  - `scripts/remove-store-remnants-2026-12.mjs`: US store, analytics, ads, affiliate, review and verification traces
    forbidden on public pages; across every file in `dist`, only the two MENA tag IDs are allowed and analytics or
    advertising loaders (Google, Ads, DoubleClick, Clarity, Meta, TikTok, LinkedIn) may appear only in
    `traced-consent.js`.
  - `scripts/patch-consent-2026-12.mjs --check`: consent script on all public pages, never on portal pages.
  - `server/test/frontend.test.ts`: the same rules plus consent defaults (all denied), advertising never granted, Tag
    Manager loaded only after consent, path allow-list, sanitised URLs.

## Portal isolation
- Portal pages (`/sa/*/account|staff|admin|lab|c|s|k/…`, `/portal/…`) carry a CSP meta tag
  `default-src 'self'; script-src 'self'; connect-src 'self'; …`, `X-Robots-Tag: noindex, nofollow`,
  `Referrer-Policy: no-referrer` and `Cache-Control: no-store` (vercel.json). They never include the consent or
  analytics script.

## Headers on every response (vercel.json)
`X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: SAMEORIGIN`,
`Permissions-Policy: camera=(self), microphone=(), geolocation=(self)`, `Strict-Transport-Security: max-age=31536000`.

## Data rules for analytics (hard limits)
No names, emails, phone numbers, locations, health or sample data, Kit IDs, customer, order, tracking, partner or LIS
IDs, report data, tokens, account identifiers or form values are ever sent to Google or any marketing platform. Page
location is origin + path only; referrers from private paths are dropped.
