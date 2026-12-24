# K1 — Privacy and laboratory isolation (1 Dec 2026)

**Status:** implemented and tested locally; deployment recorded in `docs/HANDOVER.md`. No migration.

**Approvals:**
- The owner approved K1–K4 with decisions D2–D9 on 1 Dec 2026.
- The same day the owner **corrected the identifier rule**: collection staff and laboratory staff both see the Order ID and the other identifiers.
- Source: `docs/audit/kit-id-traceability-audit.md` and the owner's instructions of 1 Dec 2026.

## 1. Final privacy matrix (as implemented)

| Data | Collection staff | Laboratory (own laboratory's samples only) | Home-visit coordinator | Partner report roles |
|---|---|---|---|---|
| The five identifiers: Kit ID, Customer ID, Order ID, Partner ID, LIS ID (D10 final: no Sample ID) | ✅ when available | ✅ when available | Order ID, Customer ID | Kit ID only |
| Initials (`M. A.` / `م. أ.`, D4) | ✅ | ✅ (the tested person's, never the representative's) | ✅ | ❌ |
| Age, gender | ✅ | ✅ (age in whole years) | – | ❌ |
| Consent completion indicators and count | ✅ | ❌ | indicators | ❌ |
| Individual consent choices, documents, signatures, withdrawals | ❌ | ❌ | ❌ | ❌ |
| Questionnaire completion indicators (required, residence, optional) | ✅ | – | ✅ | ❌ |
| Questionnaire answers | ❌ | ✅ in the synthetic pilot: section 1, country/region/city, Q1–Q10. District restricted, date of birth shown (owner, 24 Dec 2026) | ❌ | ❌ |
| Payment, collection, shipment and report-availability status | ✅ | shipment, custody, analysis and upload status | payment | report completed (status) |
| Full name, birth date or month/year, email, mobile, national ID or Iqama | ❌ | ❌ | minimum contact name and mobile (restricted workflow, audited) | ❌ |
| Named final report PDFs | ❌ | ❌ | ❌ | ❌ (D5) |

All restrictions are enforced in the backend allowlists:
- `toScanView` (`collection.service.ts`)
- `staffOrderIndicators` (`operations.service.ts`)
- `STAFF_SAMPLE_KEYS` and `LAB_SAMPLE_KEYS` (`custody.service.ts`)
- `labQuestionnaireView` (`lab-view.ts`)
- `partnerReports` (`review.service.ts`)

The laboratory questionnaire and geographic access applies to the restricted synthetic pilot only. Real-patient and overseas disclosure still needs the DPO, legal, clinical and international-transfer approvals (approval register).

## 2. What K1 changed

| Change | Files |
|---|---|
| **Laboratory isolation.** `assertLabAccess` allows only samples routed to one of the operator's laboratories. Unrouted samples are invisible to laboratories. This now applies to scan, action (checked again inside the transaction), dashboard (including today's counts), history (scoped; search by sample ID, Kit ID or Order ID), LIS-ID entry (the sample's lab must equal the operator's), report metadata (`/lab/samples/:id/reports`), and upload create, chunk and complete (a revoked assignment stops an upload). Another lab's sample, or an unrouted one, answers `404 SAMPLE_NOT_RECOGNISED`. | `lab-view.ts`, `custody.routes.ts`, `custody.service.ts`, `identifiers.service.ts`, `reports.routes.ts` |
| **Destination laboratory required.** Every dispatch needs `laboratoryId` (`LABORATORY_REQUIRED`). The staff dispatch form marks the field required. | `custody.service.ts`, `staff-samples.js` |
| **Legacy unrouted samples.** `POST /admin/samples/:id/laboratory {laboratoryId, reason}` needs `registration.read_full` and `custody.correct`. It works once, from "no laboratory" only; the database already refuses any later change. It is audited as `sample.laboratory_assigned`. Historical samples are **never assigned automatically**: an administrator must know the correct laboratory. | `custody.routes.ts` |
| **Initials (D4).** The literal first letter of the recorded first-name and last-name fields, in `M. A.` format. Diacritics are removed and prefixes kept (`القحطاني` → `ا`). A missing name gives `–`. | `identifiers.service.ts` |
| **Kit ID added** to staff and lab sample views, sample lists, lab dashboard and history, and the sample label data (next to the Order ID). | `custody.service.ts`, `custody.routes.ts`, `lab-dashboard.js`, `lab-history.js`, `staff-samples.js` |
| **Partner report accounts (D5).** `/staff/reports` returns `{kitId, status: 'completed', releasedAt}` only. Report files are refused with `PARTNER_REPORT_FILES_DISABLED`, and each refusal is audited (`report.partner_file_refused`). | `review.service.ts`, `review.routes.ts`, `staff-reports.js` |
| **Reverted by the owner's correction.** The earlier K1 draft had hidden the Order ID, Customer ID, initials and laboratory questionnaire answers. All of that is restored. | — |

## 3. Decisions

### D10: Sample ID — FINAL (owner, 1 Dec 2026; supersedes the earlier "kept" decision of the same day)

| | |
|---|---|
| Decision | The separate human-readable Sample ID (`TRC-SA-MM/YY-NNNNN-SNN`) is **rejected and removed** (generation, columns, APIs, UI, labels, search, exports). There are exactly five business identifiers; the permanent Kit ID is the primary physical identifier. The Order ID stays visible to authorised collection and laboratory staff. Details: `five-identifiers.md`. |
| What is not done | No new identifier, no new QR, no invented Kit IDs for historical records (those are quarantined). |
| Still applies | Record-level authorisation stays: branch and laboratory isolation. Overseas real-patient disclosure stays subject to the privacy and international-transfer approvals. |

### D3: the laboratory's access to questionnaire and geographic answers — OPEN for real patients; pilot behaviour set by the owner

| | |
|---|---|
| **Issue** | Laboratory staff receive questionnaire answers: section 1 including the home postal code, residence country/region/city, and lifestyle Q1–Q10. The consent pack's Part C section 2 says lifestyle answers are "not sent to the laboratory". On 1 Dec the owner first asked for these to be restricted by default, then instructed that the synthetic pilot keeps the previously approved access. |
| **Current implementation** | Synthetic pilot: section 1 (birth data restricted, age shown), country/region/city (district restricted) and Q1–Q10 answers are visible to the routed laboratory only. Questions and answers are read-only. |
| **Technical impact** | None. A single function (`labQuestionnaireView`) controls this and can be narrowed without a migration. |
| **Privacy impact** | Sensitive health-related answers and location reach an overseas laboratory. The source wording conflicts for lifestyle answers. |
| **Recommended resolution** | LinusBio documents which fields its validated analytical process needs. The likely candidates are sample-handling items, gender and age. The postal code and region need a stated reference-group need. Anything without a documented need is restricted for real patients. |
| **External approval required?** | Yes: DPO, legal, clinical, and international transfer. |
| **Blocks technical deployment?** | No. The pilot is synthetic. |
| **Blocks real-patient production?** | Yes. |

### D11: no home-visit address is stored — OPEN (limitation documented)

| | |
|---|---|
| **Issue** | The application stores no exact home-visit address. Coordinators arrange visits by telephone. |
| **Current implementation** | The coordinator sees the minimum contact name and mobile, the Order ID, the Customer ID and initials through the restricted home-visit workflow (`/staff/home-visits`, audited). Ordinary collection staff assigned to a visit see the order, initials and appointment, never contact data. There is no address field and no GPS. |
| **Technical impact** | None today. A future address field would need a migration, encryption and its own access rules. |
| **Privacy and operational impact** | Staff must get the address by phone. This minimises stored data but adds a manual step. |
| **Recommended resolution** | Keep telephone coordination for the pilot. If an address is needed, approve a separate address-management feature with a privacy-notice update. |
| **External approval required?** | Yes, for any new address field: privacy notice and DPO. |
| **Blocks technical deployment?** | No. |
| **Blocks real-patient production?** | Only if Wareed requires the stored address operationally. That is an operational decision. |

## 4. Tests

- `server/test/k1-privacy-isolation.test.ts`, 5 tests:
  - a dispatch without a laboratory is refused;
  - laboratory B gets 404 on every lab endpoint for laboratory A's sample;
  - a revoked assignment stops an upload;
  - an unrouted sample is invisible until an admin routes it, once and audited;
  - staff see the Order ID and Kit ID (D10 final: no Sample ID) but no names, contacts, consent choices or answers;
  - the lab sees the Order ID, plus `M. A.` for the tested person (not the representative) and `ع. ا.` for an Arabic name.
- Updated tests:
  - `initials` format tests in `identifiers.test.ts` (Arabic, English, compound, Unicode and missing names);
  - partner-report refusal in `report-release.test.ts`;
  - unrouted upload refused in `reports.test.ts`;
  - lab operators assigned to `DEV-LAB-01`, and dispatches name the laboratory, in all suites including the browser test `tracking-custody.spec.ts`.
- Results (1 Dec 2026, local): typecheck clean. Backend **424/424** (first run after the correction: 10 failures, all outdated expectations, corrected). Browser **33/33** (first run: 2 failures because the e2e dispatch did not pick the now-required laboratory; fixed and rerun 4/4 for that spec).
