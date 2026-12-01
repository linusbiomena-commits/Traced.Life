# TRACED MENA public website update (1 Dec 2026) — PUBLISHED (owner-authorised parts)

**Live on www.tracedmena.life since 1 Dec 2026 ~16:30 Riyadh** (Vercel `dpl_5b6vR3bHGKgAC9p6K7AJTfePCvx5`, commits `0251232`
+ `dd20c8c` on `feature/traced-portal`, integrating `c0b8319`). Live: What We Test animation fix, Science white text,
Instagram/TikTok/Facebook/X (LinkedIn removed), three packages + comparison + enquiry, Shop/المتجر menu opens the
packages, Arabic regulatory sentence (owner's exact wording). NOT live: English regulatory draft (awaiting approval;
original English sentence kept), Terms and Conditions, Privacy Policy, footer logo (source files not provided).
Live verification screenshots: `live-2026-12-01/`.

Branch `website/public-update-dec-2026` (from `feature/traced-portal` `7b62c66`). Nothing here is deployed. Publication
needs the owner's explicit approval of the legal, regulatory and commercial content below.

Apply / verify: `node scripts/patch-public-update-2026-12.mjs` and `node scripts/patch-public-update-2026-12.mjs --check`
(idempotent). Package content: `scripts/packages-content.mjs`; styles `dist/traced-packages.css`; enquiry behaviour
`dist/traced-enquiry.js`.

## Changes

| # | Item | What changed | Status |
|---|---|---|---|
| 1 | Regulatory statement (AR) | The Arabic sentence about the US FDA is replaced everywhere it appears in the footer/FAQ with the owner's exact text: «الاختبار مصنف من قبل الجهات التنظيمية المختصة كإختبارعن التعرض البيئي و علاقته بالعافية». | Done, verbatim. **Note:** the supplied text has no space in «كإختبارعن» (likely «كاختبار عن»); kept verbatim for the owner to confirm. |
| 1b | Regulatory statement (EN) | **DRAFT** translation for review: "The test is classified by the competent regulatory authorities as an environmental exposure test in relation to wellness." | Needs owner approval. No FDA/SFDA approval claim is made. |
| 1c | Terms of Service body | Untouched: its legal FDA wording is different and legal documents are replaced only by the owner's approved document. | Waiting for the document. |
| 2 | Social links | Instagram, TikTok, Facebook, X with the owner's exact URLs on all 55 public pages (EN + AR); `target=_blank`, `rel="noopener noreferrer"`, localised labels. LinkedIn removed (0 remaining). | Done. |
| 3 | What We Test hero | **Root cause:** the website scrape rewrote the SVG fragment references inside two theme stylesheets (`dist/media/757a41e511ee27ea5474.css` and `.rtl.css`): `filter='url(%23b)'` became `filter='url("https://traced.life/cdn/shop/t/6/assets/%23b")'`. The nested double quotes end the CSS data URI early, so the browser discarded the whole `.oval-mask` mask declaration (computed `mask-image: none`). The light overlay therefore covered the blurred slide imagery and the white element pills, so the animation appeared missing. **Fix:** restore the original references (`url(%23b)`, and `url(%23a)` for the grain texture). The existing scroll script already animates `--oval-scale`; no new code, no static image, no redirect. | Done. Verified desktop AR and mobile EN (frames in `evidence/`). |
| 4 | Science page | Only the "Our science" glass slide (marked by the Icahn School of Medicine at Mount Sinai sentence): headline and supporting line in white with a soft shadow (`data-traced-light`). Computed colour `rgb(255,255,255)` in EN and AR. | Done. |
| 5 | Results pages | Verify only: `pages/report` and `pages/traced-score` (EN + AR) differ only in the footer social links and regulatory sentence. | Verified, no other change. |
| 6 | Store packages | Three packages on `/products/test/` (EN + AR), SAR VAT included: Traced Single (Essential) 2,499; Traced Duo 4,799 (2,399.50 per test); Traced Care Membership 8,999 annual (2,249.75 per test). Cards plus comparison table; "—" = not listed in that package. CTA "Enquire about this package" fills the existing enquiry form (email to LinusBio MENA) with the package name. No payment, checkout, subscription, monthly price, badge or internal phrase. Light section background; Arabic prices read «2,499 ريال سعودي». Responsive: 3 / 2 / 1 columns, no horizontal scroll at 375 px. | Done. Commercial content needs owner approval. |

## Missing owner inputs (not fabricated)

- **Terms and Conditions** — approved document not available in this session. Please give the exact file path.
- **Privacy Policy** — approved document not available. Please give the exact file path.
- **Footer logo** (replacement for the LinusBio MENA logo) — file not available. Please give the exact file path.
- **The three reference screenshots** mentioned in the request — not attached. Please give the exact file paths.

## Privacy finding (owner decision)

The MENA public pages still load third-party trackers inherited from the US Shopify theme: Microsoft Clarity
(`y4xmxaqx7g`), Awin, Seal Subscriptions, goaffpro, Shopify monorail beacons, traced.life checkout preloads and an
azurefd ads script. Recommendation: remove them before public launch (they send visitor data to US services and are
not covered by an approved MENA privacy policy). Not changed here; needs the owner's decision.

## Evidence

`evidence/` — What We Test frames (AR desktop: hero → oval opening → element names; EN mobile: pills → oval open),
packages (AR desktop before/after the backdrop fix, comparison, tablet, mobile; EN desktop).

## Publication checklist (owner)

1. Approve or correct the EN regulatory draft and confirm the Arabic spacing.
2. Approve the package content and prices.
3. Supply the T&C, Privacy Policy and footer logo files.
4. Decide on tracker removal.
5. Then: merge `website/public-update-dec-2026` → `feature/traced-portal`, deploy the website (Vercel) — only after approval.
