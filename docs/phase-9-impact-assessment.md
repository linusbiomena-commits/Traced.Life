# TRACED Phase 9: impact assessment (29 Nov 2026)

**Sources reviewed in full:**
- `Traced MENA Logo-2.png` (858×224, black on transparent);
- `Traced_Customer_Consent_Pack_…_LBM-TRC-CON-001_v1.0.pdf` (15 pages);
- `Traced_Result_Report_Sample_compressed.pdf` (29 pages: localised cover, 14 English lab pages, 14 Arabic lab pages);
- `Booklet-Traced-Print-File_CV_E-A_merged.pdf` (4 fold-out pages, English and Arabic).

**Checked against:** checkpoint `d12ac3b` (pilot image `e035127`; migrations `traced_preview` 0001–0012, `traced` 0001–0011).

## 1. Facts from the documents that drive the design

**Consent pack (LBM-TRC-CON-001 v1.0)**

**Channels:** issued by Linus Bio MENA (controller). It is "used without change at Wareed branches, during home collection and in the Wareed app". The Arabic text prevails. No change is allowed without written approval of the **DPO and the Medical Director**.

**Part A (privacy notice):** shown before any information is collected; the customer keeps a copy.
- **Required data:** full name as on ID, **mobile number**, email, **date of birth**, sex at birth, **home postal code**, Kit ID, collection date, recent hair treatments.
- **Staff ID check:** "Your ID is checked by staff", with the ID number never recorded.
- **Lab transfer** (§5.1): Kit ID, sex at birth, **date of birth**, collection date, hair treatments and postal code only.
- **Report:** returns against the Kit ID; Linus Bio MENA adds the name and an **Arabic summary** in KSA. Delivered through the **Wareed app**.
- **Under 18** (§11): guardian consent, staff check the guardian's ID and relationship, and a doctor reviews every child's report.
- **Retention:** 10 years for the sample register, consents and reports; the leftover sample is destroyed within 90 days unless O1 is Yes.

**Part B (consent form):**
- **Required consents C1–C4**, each separately ticked: C1 the test; C2 sensitive information; C3 transfer to the US laboratory; C4 report and doctor review.
- **Optional O1–O3**, each Yes/No: O1 research and test improvement; O2 news from Linus Bio MENA; O3 offers from Wareed.
- **Declaration:** four statements.
- **Customer signature**, date and time.
- **Guardian section:** name, relationship (father / mother / legal guardian), guardian ID checked (family card or court document seen), signature, plus the child's agreement from age 7.
- **Staff section:** collector name and staff ID, location (Wareed branch / home collection / Wareed app electronic consent), pack version, "all four required consents ticked", copy of Part A given.
- **Package:** Traced Single / Duo / Care.

**Part C (questionnaire):**
- **Section 1 (required, sent to the lab with the Kit ID only):** Kit ID, sex at birth, date of birth (day/month/year), collection date, home postal code (5 digits), dye/henna/bleach/keratin in the last 4 weeks, oils/sprays/products in the last 48 hours (Yes means "sample not taken, return after 48 hours"), area of collection (**staff**).
- **Section 2 (optional, stays in KSA):** Q1–Q10. Q10 covers health conditions (sensitive), with "Prefer not to say".

**Part D (withdrawal and data rights):** full name, Kit ID, reply channel, customer or guardian, and the request type (withdraw C1–C4, withdraw O1, stop O2/O3, access, copy, correct, destroy). A 30-day reply, extendable by 30 days. Staff record "ID checked".

**Report sample:**
- **Cover** (`LBM-TRC-RPT-COV v1.0`): full name, contact number, **date of birth**, email, kit number (`TRC-SA-2611-000001-0`), laboratory test ID, collection date, report date.
- **Lab pages:** Traced Score, 15 elements (7 essential, 6 toxic, 2 other) with Low/Medium/High timelines, exposure guidance, intended use and disclaimer.
- Name and birth date appear on every lab page header.

**Booklet (US print file, Linus Biotechnology `LBL-027-V0`):**
- **Collection:** hair at least **1.5 inches**; wait **at least one month** after dye or chemical treatment; at least **5 hairs** cut with clean scissors as close to the scalp as possible, never pulled or plucked; tweezers to guide them into the tube.
- **Kit contents:** plastic tube, label, envelope.
- **Labelling:** cap screwed on; label with **first name, last name and date**.
- **Shipping:** **pre-paid** envelope via **UPS**; email when results are ready.
- **Contacts:** US support email and phone.
- **The Arabic panel differs from the English one:** it cites CLIA number `31d2307499` and adds health-change wording that isn't in the English panel.

## 2. Conflicts that need written approval (DPO + Medical Director per the pack's change control)

| # | Your requirement | Approved document says | Amendment needed |
|---|---|---|---|
| K1 | Mobile number optional | Part A §2 and Part B §2: mobile is **required** ("to book the test and send your report") | Pack amendment. Home collection still needs a reliable contact (§5 of the Stage D design) |
| K2 | Birth **month and year** only | Date of birth (day/month/year) in Part A §2, §5.1, Part B §2, Part C §1, consent **C3 wording**; the report cover and lab pages print the full birth date | Pack amendment (C3 text changes, so customers must re-consent to the new version), **laboratory confirmation** that month/year is enough for the reference group, and a report template change |
| K3 | Home Kit **self-collection** | The pack assumes staff collection: "Your ID is checked by staff" (A§2), guardian ID checked by staff (A§11, B§6), staff section and "area of collection (staff)" (B§7, C§1), the 48-hour rule applied by staff | Legal + clinical approval for unsupervised collection, plus a new self-collection declaration and attribution wording |
| K4 | Electronic consent on **tracedmena.life** | Channels named: Wareed branches, home collection, **Wareed app** | Confirm in writing that the TRACED portal is an approved channel (or amend) |
| K5 | First name + last name fields | "Full name (as on ID)", one field | Compatible: stored separately, shown as the full name. Confirm acceptable |
| K6 | Coded sample identification | Kit ID `TRC-SA-____-______-__`; report example `TRC-SA-2611-000001-0` | The app issues tracking ID `TRC-SA-MM/YY-XXXXX` and sample ID `…-SXX`. **Decide the identifier scheme**: pre-printed kit IDs (needed for home kits) vs app-generated. Data-model impact |
| K7 | Booklet localisation | Booklet: UPS, pre-paid envelope, **customer name on the label** | Pack A§8: "samples and laboratory documents carry the Kit ID only". The booklet must be localised (§13 proposal) and approved |
| K8 | — | Unfilled placeholders: Part D `[privacy email ●]`, bracketed `[ninety (90)]` and `[1 December 2026]` | Final values before the pack can be published |
| K9 | — | DPO phone `+966554322699` | The portal and emails show `+966 55 141 5599`. Confirm which number customers should see |
| K10 | — | Arabic booklet panel (CLIA number, extra claims) differs from the English one | Laboratory/marketing confirmation |
| K11 | Exact approved Arabic wording | The PDF's Arabic doesn't extract faithfully (presentation forms, reversed segments around numbers and brackets) | **Please provide the editable source (Word) of LBM-TRC-CON-001** so the digital consent reproduces the approved Arabic exactly |
| K12 | Report delivery | Report delivered **in the Wareed app**; English with Arabic summary; doctor review for every under-18 report; consultation offer for adult toxic High | TRACED tracks status only (§14 assessment) |

## 3. Gap in the consent model (reported before any change)

**Existing model:**
- four document types (`privacy_policy`, `sample_collection_consent`, `accuracy_declaration`, `guardian_authorization`);
- `consent_records` store **acceptance only**, one row per document.

**Mapping to the pack:**

| Pack item | Existing type | Fits? |
|---|---|---|
| Part A privacy notice (read, copy kept) | `privacy_policy` | Yes (acknowledgement) |
| C1 the test | `sample_collection_consent` | Partly: one document can't hold C1–C4 as four separately ticked items |
| C2, C3, C4 | — | **No** |
| Declaration 1–4 | `accuracy_declaration` | Partly (one acknowledgement for four statements) |
| Guardian section (relationship, ID-checked flag, child's agreement 7+) | `guardian_authorization` | Partly: relationship, ID-checked flag and child's agreement aren't recorded |
| O1–O3 (Yes **or No**) | — | **No**: refusals can't be recorded, and optional choices must not block the service |
| Signature evidence, consent channel, pack version | — | Partly (pack version = document version; no signature or channel fields) |

**Smallest extension (needs your approval; not built):**
- the four required consents as four consent types C1–C4 (the publishing tool already handles new types with a small migration);
- the declaration and the guardian statement kept as documents;
- a new append-only **`consent_choices`** table for O1–O3 (`yes`/`no`, version, language, actor customer/guardian, time, checksum);
- `consent_records` extended with the actor (customer/guardian), channel and signature evidence (typed full name + click and time, i.e. an electronic signature);
- withdrawal recorded as new rows, never deletes.

The publishing tool and migration 0012 are reused. The tool will need the new type list.

## 4. Stage A and B: what can proceed now without conflicting

| Item | Status |
|---|---|
| New logo everywhere (public pages, portals, sign-in and setup pages, pilot page, emails) | **Proceeding** (local + pilot review) |
| Footer attribution EN/AR | **Proceeding.** The current footer says "© 2026 Traced Ltd." and credits "Series Eight" (template author). The Series Eight credit is replaced by your attribution lines; **if the template licence requires the credit, tell me and I'll keep it** |
| Arabic-only landing page | **Proceeding locally only.** It won't be published until you review the design |
| Three collection cards | **Proceeding** as informational cards on the Arabic landing page (wording exactly as you provided). The choice inside registration needs the Stage D data model |
| Branded authentication emails | **Proceeding.** The logo is served from `https://www.tracedmena.life/media/…`, which only works after that file is on the live site. Uploading it needs a production deploy, which I'll ask you about separately |
| Registration UI (first/last name already separate; email verification already mandatory; no ID numbers collected) | Already compliant |
| Optional mobile, month/year birth date | Build **pilot-only, behind a switch that is off for production**, pending K1/K2. Next stage of this phase |
| Questionnaire, consent items, collection methods, identity verification, report delivery | Stage C/D designs for your approval; nothing built |

## 5. Effort (Claude, estimates)

| Work | Hours |
|---|---|
| Stage A (logo, footer, Arabic landing + redirects + SEO, cards, emails, tests) | 8–10 |
| Stage B (optional mobile, month/year model + age rules, pilot switch, tests) | 10–14 |
| Stage C (consent mapping content, questionnaire spec, Wareed branch file, instruction proposal, report workflow) | 8–12 |
| Stage D designs (methods, custody transitions, identity, home collection, courier, report, privacy) | 8–10 |
| After approvals: consent model + questionnaire build (12–18), collection methods + custody (20–30), identity verification (30–40), report upload/release (16–24) | 78–112 |

**Timeline:**
- Stages A–D: about 4–5 working days.
- Building the approved operational changes: about 2–3 weeks after the approvals.
- **A real-patient launch on 1 December isn't realistic under the new model.** The restricted pilot continues.
