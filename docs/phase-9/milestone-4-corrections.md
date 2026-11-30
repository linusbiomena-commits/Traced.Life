# Milestone 4 corrections: questionnaire in the order wizard, residence, headings (30 Nov 2026)

Restricted pilot only, synthetic data only. Pack revision **LBM-TRC-CON-001 1.0-r2** (internal status `draft`, recorded server-side; no draft banner is shown to customers). Nothing here is legal or clinical approval.

## 1. Root cause of the missing questionnaire
The questionnaire was not lost through a flag, a route or a cache. It was designed out of the wizard in Milestone 2:
- `register.js` went from consent straight to review (hard-coded steps 1–6). The Part C questionnaire existed only as a card on the order page, shown **after** the order was submitted (`consent-pack.js` `questionnaireCard`, used by `registration.js`).
- The server never required questionnaire answers at order creation. It only blocked collection later (`QUESTIONNAIRE_INCOMPLETE`).

## 2. What changed
| Area | Change |
|---|---|
| Wizard (`register.js`) | Named steps. Consent-pack mode: **Privacy Notice (section 2) → Who → Patient → Contact → Collection → Consent + signature (section 1) → required questionnaire (section 3 §1 + current residence) → optional Q1–Q10 (answer or "Skip optional questionnaire") → Review → Submit**. The legacy (non-pack) flow is unchanged. Progress shows "Step n of 8". |
| Server (`registrations.service.ts`, `me.routes.ts`) | `questionnaire { sample, residence, lifestyle \| null }` is **required** with the consent pack (`422 QUESTIONNAIRE_REQUIRED`). It is validated **before** anything is stored, so a direct API call cannot bypass it. The confirmation email is sent only after a successful order. Answers are stored as the order's own encrypted snapshot (sections `sample`, `residence`, and `lifestyle` unless skipped). |
| Headings | "1. Consent form for the Traced™ test" / "1. نموذج الموافقة على فحص ترايسد™"; "2. Privacy Notice: how we use your information" / "2. إشعار الخصوصية: كيف نستخدم معلوماتك"; "3. Customer Questionnaire" / "3. استبيان العميل". Cross-references "(Part A)" / "(الجزء أ)" are displayed as "(section 2)" / "(القسم 2)". The stored text and the archived PDF are unchanged. |
| Draft banner | Removed from every customer surface: wizard consent step, privacy-notice print, review and order-page consent card. The internal status stays in `consent_pack_versions` and is still shown to admins. |
| Residence (r2-2) | New section "Current residential location" / "موقع السكن الحالي". |
| Drafts | Unfinished orders are kept as an encrypted server-side draft (`order_drafts`, migration 0021, HKDF key `traced/order-draft/v1`, at most 100 kB). They are offered as "Continue my order / Start again" and deleted when the order is placed. Nothing goes into the URL or browser storage. |
| Reuse | `GET /me/patients/:id/last-residence` (owner only). For a saved person, the residence from their previous order can be reused and confirmed or corrected. |
| 48 h hair products | The order is allowed; collection is blocked (`HAIR_PRODUCTS_48H`). Time alone never clears it. Staff record `POST /staff/collection-sessions/:id/hair-products-reassessment {customerConfirmsNoProducts48h: true}` as a new append-only version written by `collection_staff`. The original answer is kept and the action is audited. Staff never see the answer itself. |
| Area of collection | "Other" needs an explanation (`samples.collection_area_note`, `COLLECTION_AREA_NOTE_REQUIRED`). |

### Required questionnaire (section 1)
| Item | How it is filled |
|---|---|
| Kit ID, Gender, Date of collection | Filled automatically. |
| Birth information | Taken from the profile as month and year; no day is invented. |
| Area of collection | Recorded by staff. |
| Postal code | One field, item 5. It is reused in the residence block and never duplicated. Saudi Arabia: exactly 5 digits (Arabic digits are accepted). Other countries: optional, 2–12 letters, digits, spaces or hyphens. |
| Treatments in the last 4 weeks | No/Yes. "Yes" opens Dye, Henna, Bleach and Keratin, and at least one must be chosen. Hidden choices are cleared when the answer changes to No. |
| Hair products in the last 48 h | No/Yes. "Yes" shows the warning. |

### Optional questions
Q1–Q10 are shown with their exact source options and nothing preselected. Each question has "Clear this answer". Skipping never blocks the order. The review distinguishes "Skipped" from "n of 10 answered", and "Prefer not to say" counts as an answer.

## 3. Geographic data (`server/src/content/geo/sa-geo.ts`, version `sa-geo-2026-11-30.1`)
- **Regions:** the 13 Saudi regions with ISO 3166-2:SA codes (SA-01…SA-12, SA-14). This list is complete.
- **Cities:** a curated starter list of main cities and governorate seats per region, compiled by the development team. It is **not complete and not verified** against GASTAT or Saudi Post (SPL). An "Other city (type the name)" option covers missing cities.
- **Districts:** free text only. No district directory is used, and no district names were invented.
- **Countries:** ISO 3166-1 alpha-2 codes (249). Names come from CLDR through `Intl.DisplayNames` in English and Arabic. Saudi Arabia is listed first and the list is searchable. Foreign residence: the region/state is optional text, the city is required text, and the Saudi regions are hidden. A note says that foreign residence does not mean collection is available in that country.
- **Rules:** the dataset version is stored with every residence answer. No paid API and no GPS are used. Licensing: ISO codes are public identifiers; CLDR is under the Unicode licence and is built into the browser and Node. An official city/district dataset (GASTAT / SPL National Address) needs a licensing check before it is adopted.
- **Validation (server):** the country must be a valid ISO code. For Saudi Arabia the region must be valid, and the city must belong to that region or be given as Other-city text. Foreign residence needs a city. Text fields are NFC-normalised and limited to 100 characters.

## 4. Separate location concepts (never merged)
These are kept apart, and residence is never derived from the branch:
- current residence (r2-2)
- Q1, where the person lived most of the last 3 months
- collection branch
- home-visit address (home-visit coordinator only)
- area of collection on the head (staff)
- shipment destination laboratory

## 5. Who sees what
| Role | Sees |
|---|---|
| Collection staff | Indicators only: required questionnaire, residence section (completed / incomplete), optional questionnaire (completed / partial / skipped). Never answers or residence values. Tested by regex on the view. |
| Laboratory | Section A Q&A, residence country, region and city. **District restricted**, no exact address, no consent information. |
| Admin (`questionnaire.read_sample`) | Full residence including district and dataset version. Audited (`consent_pack.viewed`, fields `questionnaire.residence`). |
| Customer | Their own answers, editable until collection. |

## 6. Versioning / approvals (nothing fabricated)
`CHANGE_HISTORY` records the following amendments, each awaiting owner, DPO, legal and clinical approval:
- **r1-1:** Gender.
- **r1-2:** declaration item 3 removed.
- **r2-1:** numbered customer headings and cross-reference presentation.
- **r2-2:** residence fields.
- **r2-3:** birth month/year, expanded laboratory access to questionnaire answers and residence, synthetic data only.

Privacy Notice sections that need legal updates if location data is collected or shared:
- §2 table ("Sample information" / "Lifestyle questionnaire" rows).
- §5.1 (what goes to the laboratory).
- The section-2 intro of Part C, which says lifestyle answers "are not sent to the laboratory". This conflicts with the owner's Milestone 4 rule. The source wording was **not** changed.

The source option "Yes (sample not taken — please return after 48 hours)" is kept verbatim. The pilot rule adds a staff reassessment.

Unresolved placeholders (e.g. `[privacy email ●]`) are kept. This document is **not** international data-transfer approval. Real-patient use of the extra geographic fields or of lifestyle answers by the laboratory needs written DPO, legal and clinical approval.

## 7. Tests
- `server/test/questionnaire-in-order.test.ts`: 17 tests covering API bypass, 8 validation refusals with no order stored, snapshot and encryption, Other city and foreign residence, all 13 regions and cross-region refusal, the 48 h block, reassessment, history and audit, other-branch refusal, lab district restriction, admin district, last-residence ownership, and drafts.
- Full suite: **408/408**.
- Journeys: `preview-journey.mjs` gains M4c checks (bypass, region/city mismatch, geo served, staff residence indicator, lab residence). Both journeys send the questionnaire.
- Browser, localhost, synthetic data:
  - EN: child order at a branch, with resume after refresh, validation, conditional treatments, the 48 h warning, Q1 and Q10 "Prefer not to say", clear answer, review and confirmation.
  - AR: adult order with a home kit, Arabic city search, skip optional, review and confirmation.
  - Admin record showing the residence.
  - Staff and lab screens were not screenshotted locally because the chosen directory-preview branch had no assigned staff. They are covered by the API tests and the live journeys.
