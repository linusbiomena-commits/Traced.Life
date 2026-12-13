# TRACED MENA: preparing for its own analytics (not active)

Status (13 Dec 2026): **the public website runs no analytics, advertising, session-recording or affiliate tracking.**
Every US account was removed (8 and 13 Dec 2026). `scripts/remove-store-remnants-2026-12.mjs` and the frontend tests
fail the build if a Google tag, Clarity, Meta pixel or any US account ID appears on a public page, so nothing can be
switched on by accident.

## Before any TRACED MENA tracking is switched on (owner authorisation required)
1. **Accounts owned by LinusBio MENA:** new GA4 property (and GTM container / Google Ads / Clarity project if
   wanted), created under LinusBio MENA's Google/Microsoft accounts. Never reuse G-LGE5Q9M6YR, AW-18309390806 or any
   traced.life account.
2. **Consent first:** a cookie consent banner (EN/AR) with "reject all" as easy as "accept"; no tag loads before
   consent; Google Consent Mode v2 defaults to denied. Privacy Policy (v1.1) updated to name each tool, purpose,
   retention and international transfer, approved by the owner before publication.
3. **Public pages only:** load tags only on `/`, `/sa/ar/…` and `/sa/en/…` public pages. Never on the portal
   (`/sa/*/account|staff|admin|lab|c|s|k`, `/portal`), which is `noindex` and handles health data.
4. **No personal or health data in events:** no names, emails, phone numbers, Kit IDs, QR tokens, order or
   registration IDs, report content or URLs containing them. Disable URL query capture where a tool records it;
   Clarity masking set to "strict" if Clarity is approved.
5. **Code changes then needed:** add the approved host(s) to the allowed list in the frontend test and the
   remnants script (they currently forbid all tags), add the consent banner script, and update the CSP if one is set
   for public pages.

## Search Console
Property verified through the DNS TXT record on tracedmena.life (DNS at Squarespace). Keep that record; no HTML tag
is needed. The old US verification meta tag was removed on 13 Dec 2026. Sitemap: https://www.tracedmena.life/sitemap.xml
