# TRACED MENA: Google Search Console (13 Dec 2026)

- Property: tracedmena.life (owner's Google account). Verification: DNS TXT record
  `google-site-verification=…` on tracedmena.life (DNS hosted at Squarespace). Keep the record; removing it unverifies
  the property. The old US verification meta tag was removed from the site.
- Sitemap: `https://www.tracedmena.life/sitemap.xml` (57 URLs: the selector `/` + 28 Arabic + 28 English public
  pages, each with ar-SA / en-SA / x-default alternates). Submitted by the owner; Search Console status "Success"
  (13 Dec 2026).
- robots.txt: allows everything and points to the sitemap. Private portals are kept out with
  `X-Robots-Tag: noindex, nofollow` (vercel.json) on `/sa/*/account|staff|admin|lab|c|s|k/…` and `/portal/…`, plus
  `<meta name="robots" content="noindex, nofollow">` in every portal page; they are not in the sitemap.
- Canonical / hreflang: every public page has an absolute self canonical on www.tracedmena.life and hreflang
  ar-SA, en-SA and x-default (`/`). Kept current by `scripts/patch-seo-2026-12.mjs` (check in `check:portal`).
- Site icon and name: Traced mark at `/favicon.ico` and `/favicon-48|96|192.png` on every page; the root page
  declares the site name "TRACED MENA" (WebSite structured data). Google refreshes icons and names on its own
  schedule after recrawling the home page (days to weeks); requesting indexing of `/` speeds it up.

## Request indexing (URL Inspection → Request indexing), in this order
Google limits manual requests per day; the sitemap covers the rest.
1. https://www.tracedmena.life/
2. https://www.tracedmena.life/sa/ar/
3. https://www.tracedmena.life/sa/en/
4. https://www.tracedmena.life/sa/ar/products/test/
5. https://www.tracedmena.life/sa/en/products/test/
6. https://www.tracedmena.life/sa/ar/pages/what-we-test/
7. https://www.tracedmena.life/sa/en/pages/what-we-test/
8. https://www.tracedmena.life/sa/ar/pages/science/
9. https://www.tracedmena.life/sa/en/pages/science/
10. https://www.tracedmena.life/sa/ar/pages/faqs/
11. https://www.tracedmena.life/sa/en/pages/faqs/
12. https://www.tracedmena.life/sa/ar/pages/report/ and /sa/en/pages/report/
13. https://www.tracedmena.life/sa/ar/pages/our-story/ and /sa/en/pages/our-story/
14. https://www.tracedmena.life/sa/ar/pages/contact/ and /sa/en/pages/contact/
15. The press release (ar and en): /sa/…/blogs/press/linusbio-launches-traced-the-first-consumer-wellness-test-to-track-environmental-exposures-over-time/

Do not request indexing of any `/account`, `/staff`, `/admin`, `/lab`, `/c`, `/s`, `/k` or `/portal` URL.

## After a week
- Indexing → Pages: check "Alternate page with proper canonical tag" is not reported for Arabic pages (it was the
  old behaviour) and that portal URLs, if discovered, show "Excluded by 'noindex' tag".
- Removals: if any old URL of the copied US store (`/products/...`, `/collections/...`, `/cart`) appears, it 404s or
  redirects and drops out on its own.

## Linked to Google Analytics (14 Dec 2026)
- GA4 property "Traced MENA" (a420312036 / p569433739) → Admin → Product links → Search Console links: no previous link; created link
  Search Console property `tracedmena.life` (Domain) → web stream "Traced MENA" (https://www.tracedmena.life/sa/en/, stream 16539139888,
  measurement ID G-WX8FDHWF1B). Linked by info@tracedmena.life, status "LINK CREATED". Only TRACED MENA accounts were offered and used.
- Search Console → Settings → Associations shows Google Analytics GA4 "Traced MENA / Data Stream: Traced MENA", no pending requests.
- Reports → Library: collection "Search Console" is "Published to all" (GA4 published it when the link was created); left navigation
  Reports → Search Console → Queries, Google organic search traffic. Both open; already show the first impression (query "traced life",
  1 impression, position 3) and the landing pages.
- Search Console still: verified owner (DNS TXT), sitemap https://www.tracedmena.life/sitemap.xml Success, 57 pages, last read 14 Dec 2026.
- Data timing: Search Console data reaches GA4 with the usual ~48-hour delay and the reports show up to 16 months of history from
  Search Console; the organic traffic report's GA4 columns (users, engagement) only count visitors who accepted analytics cookies.
- Unchanged: GA4 privacy settings, GTM-PGWWG4K9 version 2, website code, consent safeguards. No Ads, Clarity or remarketing.
- Screenshots: `docs/website/search-console-screenshots/`.
