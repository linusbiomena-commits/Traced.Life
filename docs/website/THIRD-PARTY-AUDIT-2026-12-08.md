# TRACED MENA public website: third-party dependency and tracker audit (8 Dec 2026)

Owner request: "Remove Legacy US Shopify Dependencies and Trackers" (approved removal, push and production deploy
after verification). Scope: the 56 public pages (28 English under `/sa/en/`, 28 Arabic under `/sa/ar/`), the
country selector `/` and `404.html`. The customer/partner/admin/lab portal pages were checked and already loaded
nothing from other sites; they were not changed.

## How it was checked

- **Static:** every page file scanned for scripts, stylesheets, fonts, images, iframes, preloads and CSS `url()`.
- **Runtime:** every page loaded in a browser (desktop width, scrolled to the end) and every network request
  recorded, including requests injected by scripts at runtime. Same procedure on the live version
  (`6a1281e`) and on the cleaned version.
- Mobile (375 px) and desktop checks by hand for layout, navigation, language switch, videos, reviews, enquiry
  form, policy pages and the YouTube video.

## External domains BEFORE (runtime, live version 6a1281e)

| Domain | Service | What it did | Pages | Data sent (observed) | Needed? | Controlled by LinusBio MENA? |
|---|---|---|---|---|---|---|
| traced.life, www.traced.life | US Shopify store (Traced, US) | Storefront scripts (Trekkie analytics, web-pixels, shop events), checkout preloads, Apple private-access-token fetch, accelerated-checkout CSS, policy CSS; analytics beacon `/.well-known/shopify/monorail/...` | 56 | Page views, referrer, device/browser data, Shopify visitor IDs (`_shopify_y/_s`) | No | No (US store) |
| cdn.shopify.com | Shopify | Shop Pay / Shop cart-sync modules (~20 scripts), captcha bootstrap | 55 | IP, browser data | No | No |
| shop.app | Shopify Shop Pay | Checkout preloads, `pay/hop` iframe | 56 | IP, browser data, Shop Pay recognition | No | No |
| monorail-edge.shopifysvc.com | Shopify analytics | `v1/produce` events | 56 | Page-view and performance events | No | No |
| otlp-http-production.shopifysvc.com | Shopify telemetry | Metrics and logs | 56 | Performance telemetry | No | No |
| www.clarity.ms, scripts.clarity.ms, p.clarity.ms | Microsoft Clarity (project of the US site) | Session recording / heatmaps, `collect` uploads | 56 | Clicks, scrolls, page content interactions, device data | No | No |
| cdn-app.sealsubscriptions.com, app.sealsubscriptions.com | Seal Subscriptions (Shopify app) | Subscription widget + shop status lookup for `traced-life.myshopify.com` | 55 | IP, browser data, page URL | No | No |
| dr4qe3ddw9y32.cloudfront.net | **Awin** affiliate network (identified: `awin-shopify-integration-code.js`) | Affiliate click/sale attribution | 55 | Page URL, referrer, affiliate cookies | No | No |
| widgets.goaffpro.app | GoAffPro affiliate program | Affiliate widget (load-on-demand code on every page) | 56 (code) | Customer object stub, referral data when loaded | No | No |
| cdn-v2.reelup.io | ReelUp video commerce | Tracking pixel (product pages); widget never rendered (empty blocks) | 2 | Store ID, product ID, IP | No | No |
| cdn-static.okendo.io, api.okendo.io | Okendo reviews (US store's account) | Widget stylesheet, icon font; "Show More" fetched reviews live from the API | 2 | IP, product ID | Styling yes, live calls no | No |
| www.youtube.com | YouTube | Embedded player loaded on page load | 2 | IP, cookies, viewing data | Video yes, load-on-arrival no | No |
| (Klaviyo) | Klaviyo stubs `_klOnsite`, `_learnq` | Queues only (no script loaded) | 56 | None observed | No | No |

Also found and removed: a leftover from the page-copy tool (`window.__replicaOriginal`) that intercepted **every
form submission** and offered to send the visitor to the US site, and Shopify's form captcha bootstrap.

## External domains AFTER (cleaned version)

**None on page load.** Runtime audit of all 57 pages: 0 requests to other sites, 985 images, 0 broken images,
0 HTTP 4xx/5xx, 0 JavaScript errors, 0 font errors (Saans, Saans Semi Mono, Serrif, Okendo icon font all load).

Only on a visitor's explicit action:

| Domain | Service | When | Purpose | Retained because |
|---|---|---|---|---|
| www.youtube-nocookie.com | YouTube privacy-enhanced mode | Only after the visitor presses play on the "Spotlight on America" video (2 blog pages, EN/AR) | Plays the video | Owner: keep YouTube videos; nothing loads from YouTube before the click |
| (mail app) | `mailto:` | Enquiry form "Send enquiry" | Opens the visitor's email app addressed to info@tracedmena.life | Existing enquiry design; no third-party service |

Links that merely point elsewhere (e.g. "Read the full story on The National Desk", LinkedIn) load nothing until
clicked and were left as they are.

## What changed

- `scripts/remove-legacy-store.mjs` (idempotent; `--check` runs in `npm run check:portal`) removes from every page:
  Shopify storefront bootstrap, Shop Pay / Sign in with Shop / cart sync, checkout preloads and stylesheets,
  Trekkie / Monorail / web-pixel analytics, captcha bootstrap, Shopify MCP adapter, Apple private-access-token
  fetch, US store sitemap/feed/oEmbed/UCP/buy links, Shopify visitor meta tags, Microsoft Clarity, Klaviyo stubs,
  Seal Subscriptions, Awin (CloudFront), GoAffPro, ReelUp (scripts, styles, pixel), Okendo widget bootstrap and
  settings, the copy-tool form hijack, and preconnect/DNS-prefetch hints to removed services.
- Kept, now served from tracedmena.life: Okendo review stylesheet and icon font, the policy-page stylesheet, the
  YouTube thumbnail (`scripts/external-assets.json` records source, SHA-256, size).
- Reviews: `scripts/snapshot-reviews.mjs` copied the store's 25 published reviews (text fields only, no photos or
  reviewer contact data) to `/media/traced-reviews.json`; "Show More" reads that file. Nothing is invented.
  The one customer review photo, which previously showed a loading spinner for ever, now shows its local copy.
- The theme script needs two values from the old Shopify config (`routes.root`, `currency.active`): a two-value
  local stub replaces the store config (no shop name, IDs or tokens). `/cart.js` (requested by the theme's unused
  cart code) is now a static empty cart, so no page logs an error.
- YouTube: click-to-play facade (`/youtube-embed.js`) with a local thumbnail, then `youtube-nocookie.com`.
- No new tracker or analytics service was added.

## Local assets

`dist/media/`: 408 files, 134 MB (288 JPG, 89 PNG, 5 MP4, 5 SVG, 4 WebP, 6 fonts, 4 CSS, 2 JS, 1 PDF, 1 JSON,
and 2 support files), plus the site's own 10 CSS/JS files at the root. All served by Vercel under tracedmena.life.

## Unchanged

Design, layout, text, images, logos, animations, navigation, EN/AR switching, mobile layout, product
information, enquiry form, contact links, reviews, YouTube video, Privacy Notice v1.1 pages, sample report links,
and every portal (customer, partner, admin, lab, kit/QR pages): the visible text and element structure of all 56
changed pages were compared before/after; the only difference is the hidden ReelUp pixel's invisible link.

## Remaining items and privacy notes

- **SEO metadata still names traced.life** (not loaded, no data sent): `og:url` on blog pages and schema.org
  `@id`/`url` values point at the US store. Correcting them is a content/SEO decision for the owner.
- The reviews are the **US store's customer reviews** (Okendo account of traced.life). They were already shown;
  whether US reviews should appear on the Saudi site is an owner/marketing decision.
- The enquiry form uses `mailto:` (visitor's own email app); no server-side enquiry service.
- Clicking play on the video sends the visitor's IP and viewing data to YouTube (privacy-enhanced mode; no
  cookies until playback per YouTube). The Privacy Notice may mention embedded YouTube videos if the owner wishes.
