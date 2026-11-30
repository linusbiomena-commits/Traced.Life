# Permanent Kit ID — Architecture, Traceability, Privacy and Security Audit

**Date:** 1 Dec 2026 · **Type:** audit only (nothing implemented, nothing deployed, no live UAT seed run) · **Data:** synthetic only.
Evidence: file:line references below; paths are relative to the repository root unless they start with `server/`. "M00nn:line" = `server/migrations/00nn_*.sql`. Items marked **(inferred)** were read from code but not executed.

---

## 1. Executive summary

The permanent Kit ID is already the physical backbone of TRACED: every kit has a unique, permanent `TRC-SA-xxxxx` code and an opaque permanent QR, a full kit event history, and it reaches the order, patient, partner, branch, sample, laboratory accession and report through enforced database relationships. Collection, custody, laboratory processing and report release are append-only and audited. **No critical (data-loss or release-to-wrong-person) defect was found.**

The gaps fall into four groups:

| Group | Main findings | Priority |
|---|---|---|
| **Privacy vs your new rules** | Collection staff still receive patient initials (3 endpoints); the laboratory receives Customer ID, Order ID and partner ref and gets initials as "MA" instead of "M. A." | High (rule change) |
| **Laboratory isolation** | Samples not yet routed to a laboratory are visible to every lab operator; `/lab/history`, LIS-ID entry and report metadata are not scoped to the operator's laboratory | High |
| **Report withdrawal** | Admin "revoke lab report" does not withdraw an already-released report from the customer/partner (a separate "revoke release" does) | High |
| **Lifecycle integrity** | Kit↔order rows editable at DB level; sample↔kit link not frozen; order cancellation/branch transfer leave the kit assigned; no central Kit Details page | Medium |

All fixes fit the existing architecture: **one small migration (triggers + 3 indexes, no new tables)** and code changes. Estimated **30–38 hours** in four milestones. Production remains untouched.

## 2. Verified checkpoint (1 Dec 2026)

| Item | Verified state | How |
|---|---|---|
| Branch / head | `feature/traced-portal` at `0466545`, clean, equal to `origin` | `git status -sb`, `git log` |
| Account 2 work | `e0ec7be` (UAT seed, `vm_38`, Kit ID fix) committed **and pushed** | `git show --stat e0ec7be` |
| Seed fix | `0466545`: removed per-request `x-forwarded-for` on password resets (rate-limit workaround); deactivates the seed-only releaser | this session |
| "Dependent consent fix" | Not an application change: the seed omitted the guardian section for `authorized_dependent` orders and the server correctly refused them (`GUARDIAN_REQUIRED`); the seed was corrected | `deploy/oci/e2e/uat-seed.mjs:136` |
| Pilot backend | `traced-api:d6c53d0` running, MODE=preview, DB=traced_preview | `vm_27` (read-only) |
| Pilot DB | migrations 0001–0022 | `vm_27` |
| Production DB | migrations 0001–0011, untouched | `vm_27` |
| Pilot switches | MFA optional, DEV identity verification, reports + release, consent pack, branch directory, mail capture `preview.tracedmena.test` | `vm_27` |
| Pilot backups | latest `traced_preview-20261130T203641Z.dump.gpg` (23:36 Riyadh); nightly `vm_37` schedule not yet observed firing | bucket listing (read-only) |
| **Not deployed** | `e0ec7be` (Kit ID acceptance) and `0466545` are on GitHub but **not on the pilot** | `vm_27` REF |
| Tests | typecheck clean; `npm test` **419/419 (41 files)** run today; report suites `reports` 12 + `report-release` 11 = **23/23**; browser 33/33 and local UAT dry run are **Account 2 results, not re-run today** | local run |

## 3. Current database relationship diagram (kit-centric)

```mermaid
erDiagram
  kits ||--o{ kit_events : "history (append-only)"
  kits ||--o{ kit_assignments : "kit_id (one active)"
  kits ||--o| samples : "samples.kit_ref (one per kit)"
  kits }o--|| partners : partner_id
  kits }o--o| collection_branches : branch_id
  kit_assignments }o--|| registrations : "registration_id (one active)"
  kit_assignments }o--|| patients : patient_id
  registrations }o--|| users : "account_user_id (customer_code)"
  registrations }o--|| patients : patient_id
  registrations ||--o| order_consents : "consent + guardian signer"
  registrations ||--o{ questionnaire_answers : sections
  registrations ||--o{ order_payment_events : payment
  registrations ||--o{ home_visit_events : visits
  registrations ||--o{ order_partner_refs : "Partner ID"
  samples }o--|| registrations : registration_id
  samples }o--o| collection_sessions : "staff collection"
  samples }o--o| identity_verifications : "blind match"
  samples }o--o| laboratories : "laboratory_id (set once)"
  samples ||--o{ custody_events : "chain of custody"
  samples ||--o{ lab_accessions : "LIS / accession"
  samples ||--o{ report_files : "versions"
  report_files ||--o| report_reviews : "QA → release"
  report_reviews ||--o{ report_personalised_files : "final PDF"
  laboratories ||--o{ staff_lab_assignments : operators
```

## 4. Proposed relationship changes

**No new tables.** Proposed (migration 0023, §19): freeze `samples.kit_ref` once set; guard `kit_assignments` so only the release columns can be written once; make `damaged`/`missing` terminal (or confirm they may return — owner decision D9); indexes on `kit_assignments(kit_id)`, `kit_assignments(registration_id)`, `home_kit_events(kit_id)`. The kit is reachable from custody events and reports through `samples.kit_ref`; once that link is frozen, adding duplicate `kit_id` columns is unnecessary.

## 5. Permanent Kit ID lifecycle

```mermaid
stateDiagram-v2
  [*] --> generated: batch (admin, kit.manage)
  generated --> allocated: to partner/branch
  allocated --> generated: unallocate
  allocated --> dispatched: shipment ref
  dispatched --> received: branch scan (kit.receive)
  received --> assigned: linked to order (staff kit.link / admin home kit)
  assigned --> received: unlinked (replacement, recollection)
  assigned --> consumed: sample collected / home kit returned
  generated --> damaged
  received --> damaged
  received --> missing
  generated --> revoked
  received --> revoked
  consumed --> [*]: terminal (DB enforced)
  revoked --> [*]: terminal (DB enforced)
```

Gaps: cancellation and branch transfer do not return an `assigned` kit to `received` (§17 G9, G10); `damaged`/`missing` are not terminal in the database (M0015:142-143).

## 6. Existing feature inventory (reusable)

| Feature | Where |
|---|---|
| Kit batches, allocation, dispatch, receipt, damage/missing/revoke, events | `server/src/modules/identifiers/kits.ts`, `inventory.ts`; M0015, M0016 |
| Kit ↔ order link, replacement with reason, consumption | `server/src/modules/identifiers/kit-link.ts` |
| Admin kit record (kit, events, label prints, linked orders, samples, LIS, report status) | `inventory.ts:227-263`, `dist/portal/js/pages/admin-kit.js:14-65`, `admin-kit-scan.js` |
| Admin search by Kit ID, Order ID, Customer ID, partner ref, LIS ID | `inventory.ts:189-198` |
| 45×25 / 50×30 / 50×25 / 62×29 label PDF (QR + Kit ID only) | `server/src/modules/identifiers/label-pdf.ts` |
| Camera (BarcodeDetector → ZXing fallback), USB keyboard-wedge, manual entry | `dist/portal/js/core/scanner.js`, `sample-common.js:40-106`, `staff-scan.js:69-80` |
| Chain of custody state machine, idempotency, optimistic concurrency | `server/src/modules/custody/custody.service.ts:46-55, 232-295` |
| Laboratory portal (dashboard, scan, history, report upload) | `dist/traced/lab/*`, `dist/portal/js/pages/lab-*.js` |
| PDF upload: chunks, sha256, structure + ClamAV + identity/privacy scan, encrypted storage, versions | `server/src/modules/reports/*` |
| QA → physician → personalisation → release with fresh TOTP; revoke release | `server/src/modules/reports/review.service.ts` |
| Hash-chained audit log + signed checkpoints | M0002, M0010, `server/src/modules/audit/integrity.service.ts` |

## 7. Relationship-by-relationship status

Legend: ✅ Fully · 🟡 Partially · ❌ Missing · ➖ Not applicable · ❔ Unable to verify. "Path" = how it is reached from `kits`.

### Customer records
| Relationship | Status | Path / evidence |
|---|---|---|
| Customer ID | ✅ | kits → kit_assignments → registrations.account_user_id → users.customer_code (M0015:17, :226) |
| Dependent (patient) ID | ✅ | kit_assignments.patient_id NOT NULL (M0015:227); patients.relationship self/child/authorized_dependent (M0004:32) |
| Parent / representative | 🟡 | account holder = registrations.account_user_id; guardian is the signer in order_consents (signer_role, guardian_relationship, M0018:55-68); no separate representative person record |
| Identity verification | ✅ (staff collection) / ➖ home kit | samples.identity_verification_id → identity_verifications (subject patient/guardian, M0020:69-73); home kits are customer-declared by design (M0020:38-40) |
| Customer consent | ✅ | registrations → order_consents (UNIQUE per order, append-only, M0018:46-89) |
| Representative consent | 🟡 | same row (guardian signer + relationship + child agreement); guardian identity checked at collection (subject=guardian) |
| Lifestyle questionnaire | ✅ | questionnaire_answers (registration, patient), append-only, encrypted (M0018:91-106, M0021) |

### Commercial and order records
| Relationship | Status | Evidence |
|---|---|---|
| Order ID / Tracking ID | ✅ | registrations.tracking_id (UNIQUE, format CHECK, M0004:64) — one identifier serves as both |
| Product ID | 🟡 | constant `registrations.product = 'traced'` (M0004:54); no product table (acceptable with one product — decision D8) |
| Payment status | ✅ | order_payment_events, append-only (M0020:76-89) |
| Order status (+ history) | ✅ | registrations.status + registration_status_history (M0004:57-103) |
| Collection method | ✅ | registrations.collection_method (M0019:12-16) |
| Appointment / home visit | ✅ | home_visit_events (M0020:92-107); home_kit_events has a direct kit_id (M0020:115) |

### Partner and collection records
| Relationship | Status | Evidence |
|---|---|---|
| Partner ID / name | ✅ | kits.partner_id, kit_assignments.partner_id, partners.name_en/ar (M0015:56-68, 123, 228) |
| External Partner ID (Wareed ref) | ✅ | order_partner_refs, supersede-only (M0015:178-219) |
| Branch ID / name | ✅ | kits.branch_id, kit_assignments.branch_id, samples.branch_id |
| Collection staff ID | ✅ | samples.collected_by, collection_sessions.staff_user_id (M0007:63, 104) |
| Sample ID | ✅ | samples.kit_ref (one sample per kit, M0015:240-241); samples.sample_code UNIQUE |
| Sample type | ✅ | samples.sample_type = 'hair' (M0007:98) |
| Collection date/time | ✅ | samples.collected_at; declared_collected_at for home kits |
| Collection status | ✅ | samples.status + custody state machine |
| Sample condition | 🟡 | custody_events.condition (intact/damaged) at lab receipt (custody.service.ts:209); no condition at collection |
| Collection verification | ✅ | collection_sessions + collection-evidence CHECK (M0020:38-40) |

### Laboratory records
| Relationship | Status | Evidence |
|---|---|---|
| Laboratory ID | 🟡 | samples.laboratory_id, immutable once set (M0021:27-29) but **optional at dispatch** (custody.service.ts:210-213) |
| Laboratory accession (LIS) ID | ✅ | lab_accessions, unique per lab among active rows, supersede with reason (M0015:194-220) |
| Authorised lab staff | 🟡 | staff_lab_assignments with revoked_at; rows mutable, no history guard |
| Receipt record | ✅ | custody_events to_status=received_by_laboratory + condition + handover; **no laboratory_id on the event** |
| Acceptance / rejection | ✅ / 🟡 | rejection with reason category (M0009:90-97); acceptance is implicit at receipt |
| Processing status / events | ✅ | analysis_in_progress / analysis_completed events; blocked after consent withdrawal (custody.service.ts:247-250) |

### Report records
| Relationship | Status | Evidence |
|---|---|---|
| Report ID / version | ✅ | report_files (UNIQUE sample_id+version, one current) (M0014:45-78) |
| PDF storage reference | ✅ | report_files.storage_key, AES-256-GCM files (`server/src/modules/reports/storage.ts`) |
| Upload / validation | ✅ | scan_status, privacy_status, status (M0014) |
| Approval / release | ✅ | report_reviews + events + personalised files (M0022) |
| Laboratory on the report | 🟡 | no report_files.laboratory_id; inferred via samples.laboratory_id |

### Traceability
| Relationship | Status | Evidence |
|---|---|---|
| Chain of custody events | ✅ (sample) / 🟡 (kit, lab) | custody_events, append-only; kit via samples.kit_ref; no laboratory_id per event |
| Transport / handover | ✅ | handover JSON (courier, tracking number, destination lab) at dispatch |
| Replacement kit records | 🟡 | released kit_assignments row + reason + `kit.relinked` audit; no structural old→new link |
| Rejected samples | ✅ | samples.status=rejected + reason |
| Recollection | 🟡 | recollection_authorizations (rejected sample → registration); new sample = same order, next sequence; no direct old→new link |
| Audit logs | ✅ | hash chain + signed checkpoints; kit_events/kit_assignments not in the checkpoint digest |

## 8. QR generation and scanning

| QR | Payload | Storage | Lifecycle |
|---|---|---|---|
| **A. Customer / collection** `c1_` | `https://<origin>[/ar]/traced/c/#c1_<43>` — fragment only, no PII | HMAC + encrypted copy, one active per order (M0005:67-95) | replaceable by customer (3/day) and admin; `used` at collection; revoked on cancellation/recollection |
| **B. Permanent kit** `k1_` | `https://<origin>/traced/k/#k1_<43>` — no PII | HMAC + encrypted copy, UNIQUE, frozen by trigger (M0015:116-148) | never changes; reprints re-render the same QR |
| Sample label `s1_` | `.../traced/s/#s1_<43>` | per sample | legacy physical label; still resolves |

Verified security properties:
- No public lookup. The `/traced/c|k|s/` pages are static and make no API call; `main.js:76` strips the fragment (`dist/portal/js/...`). Every scan endpoint requires a session and permission (`server/src/modules/staff/routes.ts:19`).
- 256-bit random tokens (`server/src/lib/crypto.ts:4-6`).
- Branch and lab assignment are checked before any data is returned; the exception is unrouted lab samples (§10).
- Device support:
  - Mobile and desktop cameras: BarcodeDetector, with a self-hosted ZXing fallback, secure context only.
  - USB keyboard-wedge scanners: the input fields accept a full URL or a bare token; covered by `server/test/qr.test.ts:121`.
  - Bluetooth HID scanners behave like keyboards **(inferred)**.
  - Manual `TRC-SA-xxxxx` entry is accepted by every kit and sample endpoint.
  - ❔ Physical printing and scanning of 45×25 labels has never been validated (`label-pdf.ts:4`).
- Lookups with side effects:
  - `/staff/qr/validate` creates a 30-minute collection session. This is not irreversible: it expires and changes nothing else.
  - The staff **Kits** page posts every scan straight to `/staff/kits/receive` (`dist/portal/js/pages/staff-kits.js:38-40`). That is a receipt action, by design of that page.
  - The read-only `/staff/kits/lookup` exists but no portal page uses it.

## 9. Existing administrator Kit ID lookup

`POST /admin/kits/scan` or `GET /admin/kits/:id` returns `kitRecord` (`server/src/modules/identifiers/inventory.ts:227-263`). It requires `kit.manage` and MFA, and each lookup is audited as `kit.viewed`.

**What it shows today:**
- the kit itself;
- its event history;
- label prints;
- linked orders (Order ID, Customer ID, partner ref, initials, link/unlink history);
- samples (sample ID, status, current LIS ID);
- the latest lab report file status.

**Missing for a central Kit Details page**, so the admin still has to open other screens:
- customer and patient details, and the representative;
- identity verification, consent and questionnaire status;
- payment, and home visit or home kit details;
- the custody timeline (only on `admin-sample.js`);
- destination laboratory and receipt;
- QA, physician and release status (only `report_files.status` is shown);
- audit history (separate audit page, filterable by targetId).

→ **Status: 🟡 Partial.** The proposal (§18 K3) extends this existing view; no new portal is needed.

## 10. Laboratory workflow and access

The laboratory has a **dedicated portal** (`/traced/lab/`). Role `lab_operator` requires MFA. Assignment is checked by `assertLabAccess` (`server/src/modules/operations/lab-view.ts:21-27`):

| Endpoint | Lab scoping |
|---|---|
| `/lab/samples/scan` · `/lab/samples/action` · `/lab/reports/uploads` (session creation) · `/lab/dashboard` | ✅ for routed samples; **🟡 an unrouted sample (`laboratory_id IS NULL`) is open to every lab operator** |
| `/lab/history` | ❌ **no lab filter**: lists sample IDs and tracking IDs of all labs (`server/src/modules/custody/custody.routes.ts:185-195`, verified) |
| `/lab/samples/:id/lis-id` | ❌ checks the operator has one lab but not that it is the sample's lab (`server/src/modules/identifiers/identifiers.service.ts:75-106`) |
| `/lab/samples/:id/reports` | ❌ no `assertLabAccess`: report metadata readable by sample UUID (`server/src/modules/reports/reports.routes.ts:71-79`) |
| Upload chunks / complete | 🟡 bound to the uploader; not re-checked if the assignment is revoked mid-upload |

**Isolation scope:**
- Cross-lab isolation is tested only for scan (`server/test/milestone4.test.ts:234-235`).
- `laboratoryId` is optional at dispatch, and receipt does not bind the receiving laboratory.

**What the laboratory receives today:**
- initials, age (years) and gender;
- **Kit ID, Customer ID, Order ID, partner ref**, LIS ID;
- the full questionnaire (section A, residence country/region/city, Q1–Q10);
- branch and courier tracking.

Customer ID, Order ID and partner ref are not in your allowed list. The questionnaire and residence fields were authorised for the lab in Milestone 4 (pilot only); decision D3 asks whether that still stands.

## 11. Role-based access and privacy matrix

✅ = matches your rule · ⚠️ = exceeds it · ❌ = not available.

| Data | Collection staff | Home-visit coordinator | Laboratory | Partner report roles | Admin | Customer |
|---|---|---|---|---|---|---|
| Age / gender | ✅ | ✅ | ✅ | ➖ | ✅ | own |
| Initials | ⚠️ order view, kit lookup, assigned visits | ⚠️ | ✅ (format "MA") | ⚠️ list + full name in the PDF | ✅ | own |
| Full name | ❌ ✅ | account holder's name (deliberate M4 rule) | ❌ ✅ | ⚠️ inside the personalised PDF | with `registration.read_full` | own |
| Phone / email | ❌ ✅ | holder's mobile (deliberate) | ❌ ✅ | ❌ | with permission | own |
| National ID / Iqama | never stored | never stored | never stored | never stored | never stored | — |
| Residential address | ❌ ✅ | ⚠️ home-visit address (restricted workflow) | ⚠️ country/region/city (M4 rule) | ❌ | ✅ incl. district | own |
| Customer ID / Order ID | ⚠️ in order view | ⚠️ | ⚠️ | Order ID | ✅ | own |
| Payment | ⚠️ status and reference (needed to collect payment, M4) | ✅ status | ❌ ✅ | ❌ | ✅ | own |
| Consent details | indicators only ✅ | indicators | ❌ ✅ | ❌ | ✅ | own |
| Lab PDF reports | ❌ ✅ (403) | ❌ | upload only ✅ | released only | admin has no file route ✅ | own, released only ✅ |

**Customer object access:**
- Every `/me/*` route checks `account_user_id` and returns 404 otherwise. Tested in `server/test/qr.test.ts:79,158`, `report-release.test.ts:219-221` and `questionnaire-in-order.test.ts`.
- Changing an ID in the URL does not expose another customer's record.

**Unauthenticated users:** they receive nothing.
- Requests without a session get 401, and the pilot gate also returns 401/303.
- The QR landing pages are static.

## 12. Laboratory initials masking

The function is `patientInitials(first, last)` in `server/src/modules/identifiers/identifiers.service.ts:13-26`.

| Case | Today | Required |
|---|---|---|
| Mohammed Ahmed | `MA` | `M. A.` |
| Abdulrahman Al-Qahtani | `AA` | `A. A.` ✅ letters |
| محمد أحمد | `مأ` | `م. أ.` |
| سارة عبدالله | `سع` | `س. ع.` |
| محمد القحطاني | `ما` (takes the "ال" article) | owner decision D4 (`م. ا.` or `م. ق.`) |
| Missing first or last name | empty letter, no placeholder | safe placeholder (e.g. `–`) |
| Dependent order | dependent's own initials ✅ (`server/test/milestone4.test.ts:68`) | ✅ |

**What is already right:**
- Masking happens at the backend.
- Full names are never sent to the lab (allowlist `LAB_SAMPLE_KEYS`, `server/src/modules/custody/custody.service.ts:189`; tests in `custody.test.ts`, `identifiers.test.ts`, `milestone4.test.ts:238`).

**What changes:** the output format (dots and spaces), the missing-name placeholder, the D4 rule for "ال", and removing the extra identifiers listed in §10.

**Already enforced:** definitive matching never relies on initials. The Kit ID, sample ID and LIS ID are what upload and QA check.

## 13. Chain of custody

**Verified:**
- An explicit transition matrix (`server/src/modules/custody/custody.service.ts:46-55`). Invalid moves return 409 `TRANSITION_NOT_ALLOWED`.
- `expectedStatus` optimistic concurrency with row locks. Six parallel receipts give exactly one success (`server/test/custody.test.ts:201-204`).
- Idempotency keys, unique per sample.
- Append-only: triggers plus INSERT-only grants (M0009:103-104; `server/sql/production-roles.sql:94-99`).
- Corrections are new rows that reference the original.
- Duplicate collection is prevented by unique indexes (one live sample per order, one sample per kit).
- Rejection reasons are mandatory.
- Recollection is authorised by an admin and keeps the old sample.
- The custody digest is in the signed checkpoints.

**Gaps:**
- Each event records the sample, not the kit; the kit comes from `samples.kit_ref`, which is not yet frozen (G2).
- There is no laboratory on lab events.
- A kit-QR receipt is labelled `sample_id_entered_on_receipt` (`custody.service.ts:266`).
- An admin custody correction can set any status, including `report_available`, outside the release gate (`custody.service.ts:371-389`).

## 14. PDF report validation

**Commit `e0ec7be` (Kit ID fix):**
- Upload and QA accept the Kit ID of the same sample: the legacy `samples.kit_id`, the permanent `kits.kit_code` or the `sample_code` (`server/src/modules/reports/reports.service.ts:98-99,115`; `review.service.ts:234`).
- All three values come from that one sample row and are each unique, so **another sample's ID cannot match through normal flows** (verified by reading the code). `report-release.test.ts:352-355` tests another kit's code being refused at upload.
- The permanent Kit ID and the legacy sample ID are both accepted, with tests (`report-release.test.ts:343-349`).

**Weaknesses:**
1. **Copy-check, not independent check (Medium).** The confirmation is a copy-check: the Kit ID and sample ID are both on the operator's screen (`dist/portal/js/pages/lab-scan.js:145`). Proposal: confirm by **scanning the physical kit QR**, or typing the Kit ID read from the physical label, in a field that is not pre-filled.
2. **Missing QA test (Medium).** No test checks that QA refuses another sample's ID.
3. **D1 — High: lab-report revoke leaves a released report visible.** Admin `POST /admin/lab-reports/:id/revoke` sets only `report_files.status='revoked'`, with no transaction or lock (`reports.service.ts:311-318`, verified). Customer and partner access is controlled by `report_reviews.state='released'` (`review.service.ts:534-538`), so a report already released stays visible and downloadable. The correct route, "revoke release" (`/admin/report-review/:id/revoke`, fresh TOTP), does exist, but nothing links the two actions.
4. **Unrouted samples accept uploads from any lab operator** (see §10).
5. **No separation of duties.** One `report_reviewer` can do QA, personalisation and release (decision D6).
6. **Part-only audit.** Report downloads are audited only for part 0 (`review.service.ts:506,567,584`).

**Content checks (verified):** structure, ClamAV, and an identity scan of the PDF text against the patient's names, contacts and DOB. A match quarantines the file; possible identifiers send it to `pending_review`. The original PDF is never altered.

## 15. Database integrity

**Verified:**
- UUID primary keys.
- Foreign keys use `ON DELETE RESTRICT` everywhere; the exception is `order_drafts`, which cascades.
- Kits, samples, registrations and audit rows are never deleted.
- Unique keys on Kit ID, QR HMAC, sample code, tracking ID, Customer ID and LIS ID (per lab).
- Partial unique indexes for one active kit per order and one active order per kit.
- Transactions with `FOR UPDATE` on registration and sample.
- The kit counter is allocated under a lock.

**Gaps (verified unless marked):**

| # | Gap | Evidence |
|---|---|---|
| G1 | `kit_assignments` rows can be updated at DB level (only DELETE is blocked); app role has UPDATE | M0015:223-239; `server/sql/production-roles.sql:71` |
| G2 | `samples.kit_ref` is not in `samples_guard` → the kit↔sample link could be changed after consumption | M0021:15-32 |
| G3 | `damaged` / `missing` not terminal in DB (comment says they are) | M0015:142-143 |
| G4 | Kit status ⇔ assignment consistency is application-only | `kit-link.ts`, `inventory.ts` |
| G5 | No full index on `kit_assignments(kit_id)`, `(registration_id)`, `home_kit_events(kit_id)` (history queries) | M0015:237-238, M0020:124 |
| G6 | `staff_branch_assignments` / `staff_lab_assignments` mutable, no history guard; branch `partner_id` changes not recorded | M0005:101-109, M0015:94-102 |
| G7 | `kit_events.event_type` / `to_status` unconstrained text | M0015:158-175 |
| G8 | kit_events / kit_assignments outside the signed checkpoint digest | M0010:42-53 |

## 16. Security and privacy findings

| ID | Finding | Priority | Evidence |
|---|---|---|---|
| S1 | Lab isolation: unrouted samples open to all labs; `/lab/history`, LIS entry, report metadata not lab-scoped | **High** | §10 |
| S2 | Lab report revoke does not withdraw a released report | **High** | §14 |
| S3 | Collection staff receive initials (rule change) | **High** | `server/src/modules/operations/operations.service.ts:423`, `kit-link.ts:111`, `operations.routes.ts:109` |
| S4 | Lab receives Customer ID / Order ID / partner ref; initials format | **High** (rule change) | `custody.service.ts:175-189` |
| S5 | Internal-network client-IP trust: a container calling the API directly (no proxy secret) is still trusted for one `x-forwarded-for` hop → per-IP limits and audit IPs can be forged from inside the server; `TRUSTED_PROXY_CIDRS` not set | Medium | `server/src/lib/client-ip.ts:63-88`; `deploy/oci/vm/vm_07_api_install.sh:105-108` |
| S6 | Super-admin MFA reset needs no fresh authenticator code | Medium (pilot) | `server/src/modules/admin/staff.routes.ts:299-316` |
| S7 | Admin custody correction can set `report_available` | Medium | `custody.service.ts:371-389` |
| S8 | No separation of duties for QA vs release | Medium (policy) | M0022:24 |
| S9 | ClamAV shares the database network | Low–Medium | `deploy/oci/vm/vm_29_pilot_reports.sh:59-62` |
| S10 | Home-visit coordinator sees contact data without MFA | Low–Medium (policy) | `server/src/modules/rbac/catalogue.ts:6-8` |
| S11 | Report file reads audited only for part 0 | Low | `review.service.ts:506` |
| S12 | Partner "view" returns full PDF bytes (view vs download is labelling) | Low | `review.service.ts:578-585` |
| S13 | No pilot dump restore check; no key-rotation mechanism | Low | `deploy/oci/vm/vm_37_pilot_nightly_backup.sh:49-53`; `server/src/lib/crypto.ts:22` |

**Strengths (verified):**
- Authentication:
  - Argon2id passwords.
  - `__Host-` SameSite=Strict HttpOnly cookies.
  - Idle timeouts of 30 minutes for staff and 24 hours for customers.
  - CSRF tokens.
  - Lockout and uniform sign-in errors.
- Multi-factor:
  - TOTP with replay protection.
  - MFA required for lab, reviewer, partner report, admin and auditor roles.
  - The pilot's optional-MFA switch is refused in production.
  - Release, revoke and export need a fresh code even in the pilot.
- Storage:
  - Encrypted questionnaire answers, drafts, data-rights details and report files.
  - No document numbers or images are stored.
- Audit: a hash-chained log with signed off-server checkpoints.

**Saudi PDPL topics for legal and compliance review.** This list is not a compliance statement.
- Lab access to the questionnaire and residence (sensitive and health-related data) and its transfer to a US laboratory.
- Partners' access to a named personalised report.
- Retention periods for reports, backups and audit logs.
- Minor and representative consent evidence.
- Data-subject requests (the Part D flow exists).
- Breach logging.
- Processor agreements with Wareed, the laboratory and Oracle.

## 17. Missing or partially implemented requirements

| # | Requirement | Status | Priority |
|---|---|---|---|
| R1 | Staff see age + gender only | ⚠️ initials, Customer ID, Order ID still shown | High |
| R2 | Lab identity = "M. A." + age + gender; no extra identifiers | ⚠️ | High |
| R3 | Lab isolation on every endpoint; no unrouted exposure | ⚠️ | High |
| R4 | Withdrawal of a wrong report reaches the customer and partner | ⚠️ | High |
| R5 | Central Kit Details page (all sections, custody timeline, audit) | 🟡 | Medium |
| R6 | Kit lifecycle on cancellation and branch transfer (release kit) | ❌ | Medium |
| R7 | DB-level freeze of kit↔order and kit↔sample links | ❌ | Medium |
| R8 | Report Kit ID confirmed from the physical label or QR, not copied | 🟡 | Medium |
| R9 | Laboratory bound at dispatch (required) or at receipt | 🟡 | Medium |
| R10 | Replacement / recollection lineage visible on the kit page | 🟡 | Low |
| R11 | Read-only staff kit lookup in the portal (without receipt) | 🟡 | Low |
| R12 | Product entity | ➖ (one product) | Optional |
| R13 | Sample condition at collection | ❌ | Optional |

## 18. Proposed changes and affected files

**K1 — Privacy and isolation (S1, S3, S4, R1–R3)**
- **Staff views without initials, Customer ID or Order ID.** Files: `server/src/modules/operations/operations.service.ts` (`staffOrderIndicators`), `server/src/modules/identifiers/kit-link.ts`, `server/src/modules/operations/operations.routes.ts`, and `dist/portal/js/pages/staff-scan.js` / `staff-home-visits.js`. The coordinator keeps contact data under the restricted home-visit workflow, if confirmed (D5).
- **Lab view:**
  - initials as `M. A.` / `م. أ.` (`identifiers.service.ts`);
  - remove Customer ID, Order ID and partner ref from the lab view (`custody.service.ts` `labSampleView`, `LAB_SAMPLE_KEYS`; `server/src/modules/operations/lab-view.ts`);
  - keep the Kit ID, sample ID, LIS ID, lab, sample data and custody;
  - questionnaire and residence follow decision D3.
- **`assertLabAccess`:**
  - refuse unrouted samples, except the receipt action by an operator with exactly one lab, which then binds `samples.laboratory_id` to that lab;
  - require `laboratoryId` at dispatch (consent-pack orders);
  - scope `/lab/history`, `/lab/dashboard`, `/lab/samples/:id/lis-id` and `/lab/samples/:id/reports`;
  - re-check the lab at upload completion.

  Files: `server/src/modules/custody/custody.routes.ts`, `custody.service.ts`, `identifiers.service.ts`, `server/src/modules/reports/reports.routes.ts`, `reports.service.ts`.

**K2 — Report and lifecycle integrity (S2, S7, R4, R6, R7, R9)**
- **Lab-report revoke inside a transaction.** If the report is released, refuse and point to "revoke release" (fresh TOTP), or revoke the release in the same transaction (decision D7). File: `reports.service.ts`.
- **Custody correction cannot target `report_available`.** File: `custody.service.ts`.
- **Cancellation and branch transfer release the active kit assignment** (the kit returns to `received` at its branch, with a kit event). Files: `server/src/modules/admin/registrations.routes.ts`, `kit-link.ts`.
- **`assignHomeKit`** only accepts kits received at the admin's chosen partner branch and records partner and branch. File: `operations.service.ts`.
- **Kit-QR receipt verification label fix.** File: `custody.service.ts:266`.

**K3 — Central Kit Details (R5, R10, R11)**
- Extend `kitRecord` (`server/src/modules/identifiers/inventory.ts`) and `dist/portal/js/pages/admin-kit.js` with sections that respect permissions:
  - customer and patient: age, gender and representative; full name only with `registration.read_full`;
  - verification, consent and questionnaire status;
  - order, payment, method and visit;
  - partner, branch and collecting staff;
  - laboratory, receipt and LIS;
  - report versions with review, release and personalised status;
  - a merged chronological timeline (kit_events, custody_events, report_review_events);
  - audit entries for the kit, sample, order and report;
  - replacement and recollection lineage.
- One aggregated read, audited as `kit.viewed`. **No new portal.**
- Staff Kits page: add a "look up only" mode that uses `/staff/kits/lookup`.

**K4 — Report confirmation, security hardening and tests (R8, S5, S6, S11)**
- Lab upload: a confirmation field that starts empty, filled by kit-QR scan or by typing from the label. Files: `dist/portal/js/pages/lab-report-upload.js`, `lab-scan.js`.
- Fresh TOTP on super-admin MFA reset. File: `server/src/modules/admin/staff.routes.ts`.
- Audit each report download, not only part 0. File: `server/src/modules/reports/review.service.ts`.
- Pilot environment: `TRUSTED_PROXY_CIDRS` = the Caddy address on `traced-edge`. This is an environment line in `vm_07`/`api.env` with no cost; a missing secret is then treated as zero hops.
- All tests listed in §20; update the UAT seed (`deploy/oci/e2e/uat-seed.mjs`) and the journeys (`preview-journey.mjs`) to the new rules.

## 19. Required database migrations

**One migration, `0023_kit_integrity.sql`.** It adds triggers and indexes only: no new tables and no data changes.

1. **`kit_assignments` update guard.**
   - Only `released_at`, `released_by` and `release_reason` may change, once, from NULL.
   - `released_at` requires `released_by` and `release_reason`.
   - The app's grant stays, so existing release flows keep working.
2. **`samples_guard` freezes `kit_ref` once it is non-NULL.** The sample↔kit link becomes permanent, so custody events and reports reach the kit reliably without duplicate kit columns.
3. **`kits_guard` blocks the move from `consumed` to any status, as it does today.** Whether `damaged` and `missing` also become terminal depends on decision D9; a found kit could otherwise return to circulation.
4. **Indexes:**
   - `kit_assignments(kit_id, assigned_at)`
   - `kit_assignments(registration_id, assigned_at)`
   - `home_kit_events(kit_id)`

**Not proposed:**
- No product table (one product).
- No `kit_id` or `laboratory_id` columns on `custody_events` or `report_files`. Both are derivable once `kit_ref` is frozen and the laboratory is bound at dispatch or receipt, because `laboratory_id` is already immutable once set.
- No new lineage table. Replacement and recollection history comes from the existing rows and audit entries.

## 20. Required automated tests

Synthetic data only; each row is one or more tests.

| Area | Positive | Negative / expected refusal |
|---|---|---|
| Staff privacy | order view and kit lookup return age and gender | no initials, names, Customer ID or Order ID in any staff response (regex sweep) |
| Lab masking | `M. A.`, `A. A.`, `م. أ.`, `س. ع.`; dependent's own initials; missing name gives a placeholder | no full name in any lab response, error or export |
| Lab isolation | assigned lab scans, acts, uploads and reads history | other lab gets 404 on scan, action, history, LIS, report metadata, upload completion; unrouted sample refused, except receipt binding |
| Dispatch | dispatch with a laboratory | dispatch without a laboratory refused (pack orders) |
| Report revoke | revoke of an unreleased report | revoke of a released report refused or withdrawn as agreed (D7); customer and partner 404 afterwards |
| Report confirmation | permanent Kit ID and legacy sample ID accepted | another sample's kit or sample ID refused at upload **and QA**; unknown ID refused |
| Kit lifecycle | cancellation and branch transfer release the kit (event written) | re-linking a consumed kit refused; DB trigger refuses changing `samples.kit_ref` or re-opening a released assignment |
| Kit Details | admin sees every section | sections without permission omitted; lab, staff and partner roles get 403; lookup audited |
| Custody | normal chain | correction to `report_available` refused; duplicate receipt gives one success |
| Security | MFA reset with fresh code | MFA reset without code refused; download parts audited; spoofed `x-forwarded-for` from an untrusted peer ignored |
| Customer | own orders, kits and released reports | another customer's order, kit or report gives 404; unreleased report hidden |

The existing suites stay green (419 today) and are updated where they encode the old staff-initials rule (`server/test/milestone4.test.ts:68`, `orders-kit-link.test.ts:143`).

## 21. Proposed UAT scenarios (full Kit ID lifecycle)

1. Admin generates a UAT batch and prints labels (45×25 physical check). Allocate, dispatch, then the branch receives by scanning the kit QR.
2. Adult in-store order: the customer QR opens the session, and staff see **age and gender only**. Link the kit by scanning, verify identity, collect, then package, dispatch to a named lab and transport.
3. Laboratory scans the kit QR and sees `M. A.`, age and gender. Receipt records condition, then LIS ID, processing and upload. Confirm by scanning the physical kit QR.
4. A wrong Kit ID at upload is refused. A second laboratory account cannot see the sample, either in history or by direct ID.
5. QA → personalisation → release with a fresh code. The customer sees the report under My Reports and the partner at the same branch sees it. A partner at another branch does not.
6. Child or dependent order: lab initials are the **dependent's**, and the representative's consent is shown to the admin only.
7. Damaged kit replaced before collection. The new Kit ID is linked, and the old one shows as released with its reason on the Kit Details page.
8. Lab rejects a sample, admin authorises recollection, a new kit is used. The Kit Details page of both kits shows the history.
9. Order cancelled while a kit is linked: the kit returns to the branch stock.
10. Wrong report revoked after release: the customer no longer sees it (D7 behaviour).
11. The admin's central Kit Details page shows every section and the full timeline after steps 1–10.
12. Scan tests: a mobile camera, a desktop camera, a USB scanner and manual Kit ID entry. Scanning while signed out shows static text only.

## 22. Estimated effort

| Milestone | Hours |
|---|---|
| K1 privacy and lab isolation | 8–10 |
| K2 report and lifecycle integrity + migration 0023 | 7–9 |
| K3 central Kit Details page | 9–12 |
| K4 confirmation, hardening, tests, seed and journey updates | 6–7 |
| **Total** | **30–38** |

This includes local regression and browser testing but not your UAT time. A pilot deployment adds about one hour per milestone.

## 23. Deployment requirements

All deployment is to the **pilot only**: `traced_preview`. The sequence:
1. Backup (`vm_22`).
2. `vm_02 <vault> <commit> traced_preview` (migration 0023).
3. `vm_23 <commit>`.
4. Journeys (`vm_13`, `vm_28`).
5. Vercel production deployment of the static site (pilot gate unchanged).
6. `vm_31`.

For the `TRUSTED_PROXY_CIDRS` change, one `api.env` line on the pilot server. No new Oracle resources, no IAM changes, no cost.

## 24. Dependencies and blockers

**Owner decisions (needed before K1/K2):**

| # | Decision |
|---|---|
| D1 | Approve this audit and the milestones |
| D2 | Collection staff lose initials and Customer ID/Order ID. The home-visit coordinator keeps contact data under the restricted workflow (yes/no) |
| D3 | Does the lab keep the questionnaire and residence (country/region/city)? Milestone 4 rule vs the new identity list |
| D4 | Arabic "ال": initials from the word after the article (`ق`) or the first letter (`ا`) |
| D5 | Does the partner report viewer keep initials and the named personalised PDF? |
| D6 | Separation of duties: may the same reviewer QA and release? |
| D7 | Revoking a released lab report: refuse and point to "revoke release", or withdraw the release in the same step? |
| D8 | Product entity not needed now (one product)? |
| D9 | `damaged`/`missing` kits terminal, or recoverable? |

**Other dependencies:**
- **Oracle session:** needed for any later pilot step; currently valid.
- **Physical tests:** labels and scanners need hardware on your side.
- **Separate from the audit:** the UAT seed (`vm_38`) is **on hold**. Running it before K1–K2 would set up UAT under the old privacy rules.

## 25. Risks and mitigation

| Risk | Mitigation |
|---|---|
| Removing identifiers from staff/lab views breaks operator workflows | Kit ID + sample ID remain; UAT step 2–4 checks every screen |
| Binding the lab at receipt mis-routes a sample delivered to the wrong lab | Only operators with exactly one lab; admin correction path documented |
| DB guard blocks a legitimate future flow | Guards mirror current app rules; full suite + journeys before deploy |
| Pending pilot change (`e0ec7be`, `0466545`) not deployed | Deploy together with K1 after approval |

## 26. Rollback requirements

- **Backend rollback:**
  - `vm_23_preview_set_ref.sh d6c53d0` until the first new deployment.
  - After each milestone, the previous REF.
- **Website rollback:** `dpl_AYeSV2R2n6191qn19TJGJPs4nncK` (current).
- **Migration 0023:**
  - Forward-only; it only adds triggers and indexes.
  - An old backend works with it, because the rules match today's application behaviour.
  - If ever needed, a corrective migration can drop the triggers.
- **Backup:** a fresh `vm_22` backup before each deployment.

## 27. Recommended implementation milestones

1. **K1** privacy and lab isolation, deployed together with the pending `e0ec7be` and `0466545`.
2. **K2** report and lifecycle integrity, plus migration 0023.
3. **K3** central Kit Details page.
4. **K4** confirmation by physical label, security hardening, then the updated UAT seed (`vm_38`) and the full-lifecycle UAT (§21).

## 28. Final product readiness checklist (Kit ID scope)

| Item | Ready? |
|---|---|
| Unique permanent Kit ID + permanent opaque QR | ✅ |
| Kit linked to order, patient, partner, branch, sample, LIS, report | ✅ |
| Kit linked to laboratory | 🟡 (optional at dispatch) |
| Staff identity = age + gender only | ❌ (K1) |
| Lab identity = M. A. + age + gender; lab isolation on all endpoints | ❌ (K1) |
| Released-report withdrawal | ❌ (K2) |
| Kit lifecycle on cancel / transfer / replacement | 🟡 (K2) |
| DB-enforced link immutability | 🟡 (K2, migration 0023) |
| Central Kit Details with timeline + audit | 🟡 (K3) |
| Report Kit ID confirmed from physical label | 🟡 (K4) |
| Append-only custody + hash-chained audit | ✅ |
| Customer object isolation | ✅ |
| No PII in QR / unauthenticated scans | ✅ |
| Physical label + scanner validation | ❔ (hardware) |
| PDPL / clinical / legal sign-off | ❔ (external) |

**Verified vs assumed:** every ✅ / ❌ above is backed by a cited file or a test run on 1 Dec 2026. Items marked "(inferred)", Bluetooth scanner behaviour, physical label printing, the browser regression (33/33) and the local UAT dry run are **not verified today**.
