# Consent pack LBM-TRC-CON-001: draft revision 1.0-r1 (Phase 9 Milestone 2)

**Status: DRAFT. Restricted synthetic pilot only (`PILOT_CONSENT_PACK`, refused in production). Not the approved
version 1.0 and not legally approved.**

## Source

| Item | Value |
|---|---|
| Source document | `Traced_Customer_Consent_Pack_Privacy_Notice_Consent_Questionnaire_AR-EN_LBM-TRC-CON-001_v1.0.pdf` (owner's local copy; **not in this repository**) |
| SHA-256 | `6e78b0ade8543ececacf309e2c31d974211c58990d289b2f08e2c5f6df400658` |
| Pages | 15 (cover, Part A privacy notice, Part B consent form, Part C questionnaire, Part D withdrawal / data-rights form) |
| Approved version | 1.0 |
| Revision implemented | **1.0-r1 (draft)**, stored as its own row in `consent_pack_versions` with the source checksum and change history |
| Transcription | `server/src/content/consent-pack/lbm-trc-con-001-v1.0-r1.ts` (English + Arabic, exact wording; placeholders kept in square brackets) |

The Arabic text was extracted from the PDF with glyph positions (right-to-left order, word gaps, presentation
forms normalised) and checked against rendered page images. Nothing was paraphrased or invented; the only
wording changes are the two below.

## Changes in r1 (owner request, 30 Nov 2026), both proposed and awaiting confirmation

| ID | Change | Needs |
|---|---|---|
| r1-1 | "Sex at birth" / "الجنس عند الولادة" → **"Gender" / "الجنس"** in Part A §2 table and §5.1, Part B C3, Part C §1. Stored values (male/female) unchanged; the questionnaire reuses the order's existing Gender field. | Written DPO + Medical Director confirmation (the laboratory reference group is defined by sex at birth in the approved text). |
| r1-2 | Part B §5 **Declaration item 3** ("The information I have given is true to the best of my knowledge" / "المعلومات التي قدّمتها صحيحة على حد علمي") removed. Remaining items keep their numbers **1, 2, 4** so the removal is visible. The old portal `accuracy_declaration` consent is not asked in pack mode; historical records stay. | Legal confirmation. |

**Interpretation note (please confirm):** the instruction said "remove the third consent concerning Accuracy".
The third *required consent* in the approved pack is **C3 (transfer to the US laboratory)**, which is not about
accuracy and is legally required for the test (PDPL Art. 29). C3 is therefore **kept**; no consent was renumbered or
removed. The accuracy wording is Declaration item 3, which is what r1 removes. If C3 was meant, say so and it will
be marked retired (not deleted, not renumbered).

## Owner decisions (30 Nov 2026, after the pilot deployment)

- **C3 kept; only Declaration item 3 (accuracy) removed.** Confirmed by the owner. Mandatory consents stay **4/4**
  (C1–C4), optional choices O1–O3 unchanged. The approved v1.0 text (with item 3) stays separate from draft r1;
  historical consent records are untouched.
- **Gender / الجنس** kept everywhere (registration, questionnaire, consent text, portal views). Authorised for the
  synthetic pilot; **Medical Director and DPO approval required before production use** (recorded as M2-1).
- **Date of birth:** the pilot keeps birth **month + year** (no mandatory day), as approved earlier; full-date
  records are preserved. This **conflicts with the approved pack** (Part C §1 asks day / month / year) and is
  recorded for formal approval (M2-4).
- **Privacy notice:** the draft r1 notice stays inside the restricted pilot only. Public pages: see below.
- **Placeholders** stay open, not invented (M2-5): effective date "[1 December 2026]", "[ninety (90)] days"
  retention of the leftover sample, the official privacy email in Part D "[privacy email ●]". No other bracketed
  placeholders were found in Parts A–C.

### Public pages with outdated privacy wording (found 30 Nov 2026)

| Page | Finding | Action |
|---|---|---|
| `/traced/policies/privacy-policy/` | Redirected visitors at once to a **LinusBio (US) corporate privacy-policy PDF** on a third-party CDN; body holds an older LinusBio MENA policy | Redirect removed; status notice added: TRACED MENA notice being finalised, the text below is an earlier policy for reference only, not the approved notice (`scripts/patch-privacy-status.mjs`) |
| `/ar/traced/policies/privacy-policy/` | Same (Arabic) | Same, Arabic notice |
| All other public pages | Only link to the pages above (footer "Privacy policy") | None needed |
| Portal legacy consent documents (pre-pack orders) | Already labelled "[PROVISIONAL DRAFT – NOT LEGALLY APPROVED…]" | Unchanged (history) |

## What is implemented (pilot)

- **Migration 0018** (`traced_preview` only): `consent_pack_versions` (immutable text, status draft → retired only),
  `order_consents` (one signed consent per order: Customer ID, Order ID, patient, pack version, language, signer role,
  guardian relationship, child agreement, C1–C4 = true, O1–O3 explicit, declaration items, typed-name signature,
  time, IP, user agent, SHA-256 evidence hash; append-only), `consent_choice_events` (withdrawals and changed
  optional choices; append-only; a required consent can only be withdrawn), `questionnaire_answers` (Part C answers
  per order and section, AES-256-GCM with a key derived from the data key and bound to order + section; append-only;
  only the "blocks collection" flag is in clear). Permissions `questionnaire.read_sample` (collection staff, admins),
  `questionnaire.read_lifestyle` (admins only), `consent.withdraw_record` (admins).
- **Registration** (pack mode): key facts, the full Part A notice (collapsible, printable "keep a copy"), C1–C4
  tick boxes (all required), O1–O3 Yes/No with **nothing preselected**, declaration items 1, 2, 4, guardian section
  for a child or dependent (Father / Mother / Legal guardian; child's agreement "Yes" from age 7, "Not applicable"
  under 7), typed full-name signature that must match the name in the form. A stale pack version is refused
  (`CONSENT_OUTDATED`). Legacy consent documents are refused in pack mode and vice versa.
- **Order page (customer)**: Part C section 1 (postal code 5 digits, Arabic digits accepted; hair dye / henna /
  bleach / keratin in the last 4 weeks; oils/sprays in the last 48 h) and section 2 Q1–Q10 (all optional, skippable);
  answers lock after collection. Consent card with every item's state, change of optional choices and withdrawal of a
  required consent (with confirmation).
- **Collection eligibility**: a pack order can be collected only when no required consent is withdrawn, section 1 is
  complete and "products in the last 48 h" is No. Staff see flags only (`orderChecks`), never the answers. Orders
  placed before the pack are unaffected.
- **Admin order page**: consent pack card (signature, Customer/Order ID, items with change history, evidence hash,
  eligibility, section 1 answers, lifestyle answers only with `questionnaire.read_lifestyle`), and recording of a
  withdrawal received on the Part D form or by the DPO (reason required). Every view and change is audited.
- Kit ID, Gender, date of birth and collection date are taken from the order / collection record (no second
  demographic field).

## Not done / needs a decision

1. **Public website privacy page** is unchanged. Publishing the draft r1 notice on the public site would publish
   unapproved legal text; the notice is shown inside the gated portal only. Needs owner + legal go-ahead (or the
   approved final text).
2. **Placeholders kept as in the PDF**: effective date "[1 December 2026]", "[ninety (90)] days", Part D
   "[privacy email ●]" (Part D not reproduced as a digital form; withdrawals are made in the portal or recorded by an
   admin from the paper Part D form).
3. **Date of birth precision**: the pack asks for day / month / year; the pilot currently allows birth month + year
   (`PILOT_REGISTRATION_PHASE9`). Decide before real use (K2).
4. **"Area of collection (staff)"** in Part C §1 is not yet recorded by staff (Milestone 4: collection alignment).
5. **Laboratory view of section 1** (postal code, treatments) for the lab portal is Milestone 4.
6. **Guardian ID check** at collection is described to the customer; the staff confirmation step is Milestone 4.

## Arabic passages to confirm against the Word source

The extraction is reliable for running text, but these should be checked by a native reviewer against the Word
source before approval (PDF text can lose punctuation and diacritics):

- Part A §1.1 address line (street name order) and §1.4 contact line.
- Part A §2 table cell "Lifestyle questionnaire / examples" (list punctuation).
- Part A §7 table first row (retention wording) and §9 list item endings (semicolons).
- Part B C2 and C3 (long sentences; quote marks around “ترايسد”).
- Part B guardian relationship option "Legal guardian" rendered as "ولي" in the PDF.
- Part C Q2 option "Tap water with home filter or RO" ("مياه الصنبور مع فلتر منزلي أو تحلية") and Q7 option labels.

## Rollback

Turn the switch off (remove the `PILOT_CONSENT_PACK` line from `/usr/local/sbin/traced-api-env`, restart): new orders
return to the legacy consent documents. Migration 0018 is additive; signed pack consents and answers stay
(append-only) for audit.
