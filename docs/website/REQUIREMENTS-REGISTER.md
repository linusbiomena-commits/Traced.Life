# TRACED MENA website: digital infrastructure and SEO requirements register

Last updated: 14 Dec 2026 (footer operator statement live; earlier owner decisions of 13 Dec 2026).
search / social / analytics setup. ERP and portal launch items are tracked in `docs/deploy/production-release-readiness.md`
and `docs/HANDOVER.md`, not here.

Primary official domain: https://www.tracedmena.life (the apex tracedmena.life redirects to it).

Website launch blockers: none. The items below are either complete, deferred by the owner, or waiting for owner
input that does not block the website.

## Waiting for owner input (not blockers)
| Item | What is needed | What happens then |
|---|---|---|
| Package prices | The officially approved Saudi prices (SAR, VAT treatment) for the three packages | Prices are added to the cards and to the product structured data (`PRICE_SAR` in `scripts/patch-seo-2026-12.mjs`, Offer with seller LinusBio MENA). Until then no price is shown; a test fails on any SAR / riyal / dollar amount. No US or estimated prices. |
| Analytics (GA4 + GTM) and cookie consent | LIVE 14 Dec 2026 (`dpl_EpxdTqqJwddhhLDve22tUCvXXZ1k`, GTM version 2, Privacy Policy v1.1 section 15). Open: second GTM/GA4 administrator (owner). History: built and verified, off in production. Banner approved by the owner and privacy disclosures approved by Legal (13 Dec 2026). Remaining: GA4 admin settings (owner, in progress); Tag Assistant check; publish the GTM container (steps in `COOKIE-CONSENT.md`) | Developer sets `LIVE_HOSTS`, publishes the approved policy text, deploys and verifies (network log + GA4 Realtime). Advertising stays off: Google Ads account 758-007-3615 exists without billing, campaigns or GA4 link (`GOOGLE-ADS-SETUP.md`); conversions/remarketing need separate authorisation. Microsoft Clarity EXCLUDED (management decision, 14 Dec 2026). |
| Old TRACED pages on linusbiomena.vercel.app | Prepared and tested 15 Dec 2026, not published: approval of the preview, then access to the `karamaitltd` GitHub repository and Vercel project | 56 addresses redirect (301) to the same page here; US trackers and duplicate content there disappear |

## Deferred by the owner (not blockers)
| Item | Note |
|---|---|
| Register `traced.sa` and `traced.com.sa` | To be registered later. Then: add both to the Vercel project with a 301 to `https://www.tracedmena.life/sa/ar/`. They are not registered today (no DNS). |

## Completed
| Item | Status |
|---|---|
| Independent MENA website | US analytics, advertising, Shopify, review-account, affiliate and verification identifiers removed (8 and 13 Dec 2026); only same-origin requests on page load. Guarded by `scripts/remove-store-remnants-2026-12.mjs` (in `check:portal`) and `server/test/frontend.test.ts`. |
| English and Arabic SEO | `/sa/ar/` and `/sa/en/` with matching slugs; absolute self canonicals; hreflang ar-SA / en-SA / x-default; language switcher without auto-redirect; own structured data (LinusBio MENA, brand Traced). Kept by `scripts/patch-seo-2026-12.mjs`. |
| Google Ads | Account 758-007-3615 "TRACED MENA" (SA, GMT+3, SAR) created 14 Dec 2026; setup held at billing. Management: legal name/address/VAT for the payments profile, payment method only after spend approval, second admin, SFDA regulatory determination before any ad. Not linked to GA4; no tags. |
| Google Business Profile | Not created: no existing profile; not eligible on current information (online/mail-in, Wareed partner branches not ours). Needs a confirmed staffed customer-facing location (`GOOGLE-BUSINESS-PROFILE.md`). |
| Microsoft Clarity | EXCLUDED by management decision (14 Dec 2026). Do not install. |
| Account security | 2-Step Verification ON since 14 Dec 2026 (verified), recovery email added. Open: recovery phone, backup codes, second admin on GA4/GTM/Search Console/Ads. |
| US contact details | Audit done 14 Dec 2026 (`US-CONTACT-AUDIT.md`): 7 findings with EN/AR proposals. Needs: real MENA support hours, approval to remove US SMS text, DPO phone confirmation, then a website change + deploy (not yet authorised). |
| MENA advertising strategy | Full MENA (management, 14 Dec 2026), supersedes Saudi-only (`MENA-ADVERTISING-STRATEGY.md`). Presence-only targeting, US excluded. Blocked per country until Google availability, health-ad approval and fulfilment are confirmed; only Saudi Arabia fulfils today. |
| Marketing dashboard | Looker Studio/Data Studio (`DASHBOARD.md`): region/country/date filters, MENA + non-MENA organic, AR/EN, future SAR spend. Completed 14 Dec: 9 pages (Executive Summary, Full MENA, GCC, North Africa, Middle East, Organic Search and SEO, Content and Language, Non-MENA, Advertising — Not Active), GA4 + Search Console, private, report `bd514969-2c41-4f1c-9b9d-6fb821dede6a`, validated in view mode. 15 Dec: geographic correction done: fixed MENA-only page filters on all three sources (Executive, Full MENA, Organic, Content), non-MENA organic search moved to the Non-MENA page, MENA organic shows No data until real MENA impressions exist; re-validated all 9 pages. 15 Dec: social media pages 10-13 added (Social Media Executive Overview, Instagram, Facebook, TikTok; X and LinkedIn deferred) showing GA4 social referral visits; account analytics not connected yet (unavailable, not zero); assessment in `SOCIAL-MEDIA-INTEGRATION.md`. Open: connect Instagram/Facebook (owner Meta app + Page token) and TikTok (developer app review or export); canonical Facebook Page URL; share with named company viewers (management authorisation); Google Ads data source only after approval. |
| Google Search Console | Property verified by the DNS TXT record on tracedmena.life (Squarespace DNS; keep it). Sitemap `https://www.tracedmena.life/sitemap.xml` submitted by the owner, status Success (13 Dec 2026). Priority indexing URLs: `SEARCH-CONSOLE.md`. Linked to GA4 "Traced MENA" web stream on 14 Dec 2026; Search Console reports published in GA4. |
| robots.txt and private portals | robots.txt allows public pages and points to the sitemap; all portal paths send `noindex, nofollow` and are not in the sitemap. |
| Site icon | Traced mark as `/favicon.ico` and `/favicon-48|96|192|512.png` on every page; site name "TRACED MENA" (13 Dec 2026). Google shows it after recrawling the home page. |
| LinkedIn | LinusBio MENA company page `https://www.linkedin.com/company/linusbio-mena/` (13 Dec 2026). |
| Facebook | Existing link kept (owner, 13 Dec 2026). Verified 13 Dec 2026: the share link opens the "Tracedmena.life" Facebook page (profile id 61596751093978). |
| Instagram, TikTok, X | Own TRACED MENA accounts, unchanged. All social URLs live in `scripts/social-links.mjs`. |
| US customer reviews | Kept on the product page (owner, 13 Dec 2026) as a static copy: no Okendo account, script or request. A note above the reviews (EN/AR) says they were written by Traced customers in the United States on traced.life and are not reviews from customers in Saudi Arabia; each review keeps its US flag. Test-guarded. |
| Package prices hidden | Owner decision 7 Dec 2026; still in force. |
| Footer operator statement | Owner, 14 Dec 2026: footer credit (EN/AR) says LinusBio MENA sells and operates Traced in Saudi Arabia and LinusBio, Inc. (New Jersey, USA) develops it; traced.life link (new tab) for US customers; US lab address and map link removed from the footer. LIVE `dpl_HJ9XLcyA6FL6DJpDUWFJLVxf3xFr` (`ad80081`); screenshots `footer-screenshots/`. |

## Always keep
- Authorised US laboratory references in page content (e.g. FAQs: LinusBio, North Brunswick NJ lab). The footer credit no longer carries the US address (owner, 14 Dec 2026): it states that LinusBio MENA sells and operates Traced in Saudi Arabia, that LinusBio, Inc. (New Jersey, USA) develops it, and links traced.life for US customers (the only allowed traced.life link, `data-traced-us-site`).
- Approved scientific and government references in articles.
- No customer, patient, Kit ID, registration, report or portal data is ever sent to a marketing or analytics platform.
- After editing any public page: run `node scripts/patch-public-update-2026-12.mjs`, `node scripts/patch-seo-2026-12.mjs`,
  then `npm run check:portal` and `npm test`.
