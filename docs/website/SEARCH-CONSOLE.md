# TRACED MENA: Google Search Console (13 Dec 2026)

- **Property:** tracedmena.life (owner's Google account). **Verification:** DNS TXT record
  `google-site-verification=…` on tracedmena.life (DNS hosted at Squarespace). Keep the record; removing it unverifies
  the property. The old US verification meta tag was removed from the site.
- **Sitemap:** `https://www.tracedmena.life/sitemap.xml` (57 URLs: the selector `/` + 28 Arabic + 28 English public
  pages, each with ar-SA / en-SA / x-default alternates). **Submitted by the owner; Search Console status "Success"
  (13 Dec 2026).**
- **robots.txt:** allows everything and points to the sitemap. Private portals are kept out with
  `X-Robots-Tag: noindex, nofollow` (vercel.json) on `/sa/*/account|staff|admin|lab|c|s|k/…` and `/portal/…`, plus
  `<meta name="robots" content="noindex, nofollow">` in every portal page; they are not in the sitemap.
- **Canonical / hreflang:** every public page has an absolute self canonical on www.tracedmena.life and hreflang
  ar-SA, en-SA and x-default (`/`). Kept current by `scripts/patch-seo-2026-12.mjs` (check in `check:portal`).
- **Site icon and name:** Traced mark at `/favicon.ico` and `/favicon-48|96|192.png` on every page; the root page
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
