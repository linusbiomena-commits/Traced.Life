# TRACED Phase 9 Stage C + D: consolidated design (for approval)

**29 Nov 2026.** Checkpoint `a75bb7c` on `feature/traced-portal`.

**Pilot state:**
- pilot backend `traced-api:3cb8f7c`, pilot database migrations 0001–0013;
- production database 0001–0011, untouched;
- website `dpl_HmYBbzhGPxWdgt7BUjBzeJ5MkAc4`.

**Sources:**
- consent pack LBM-TRC-CON-001 v1.0;
- sample report (cover `LBM-TRC-RPT-COV v1.0` + 28 laboratory pages);
- US booklet `LBL-027-V0`;
- the official Wareed directory (`docs/phase-9/wareed-branch-directory.csv`);
- the existing code.

**Status:** design only. Nothing in sections 3–15 is built. §16 lists the decisions I need, grouped together.

## 1. Stage B verified on the live pilot (synthetic data)

`deploy/oci/vm/vm_28_phase9_journey.sh` + `deploy/oci/e2e/phase9-registration-journey.mjs` ran on 29 Nov: **21/21 pass**. The other suites:
- full-date journey `vm_13`: 61/61;
- local suite: 325/325;
- portal e2e: 11/11.

| Check | Result |
|---|---|
| Sign-up, mandatory email verification, sign-in | pass |
| Form in month/year + optional-mobile mode | pass |
| Adult, birth month/year, **no mobile**: first/last name separate, birth month stored without a day, approximate age, no mobile stored | pass |
| 18th-birthday month refused as adult (guardian route) | pass |
| Child refused without guardian authorisation; accepted with it and **with mobile** | pass |
| Duplicate submission returns the same registration | pass |
| Customer correction keeps month precision | pass |
| Administrator correction (reason) and correction history | pass |
| Historical full-date record unchanged | pass |
| Staff scan: approximate age + gender only, no name or birth date | pass |

## 2. Rollback strategy that preserves month-only records

**Rules:**
1. Never down-migrate. Migration 0013 stays. Month records always keep `date_of_birth = NULL` with `birth_year`/`birth_month`. A day is never invented, and no field is dropped.
2. **Behaviour rollback (preferred, minutes):** remove `PILOT_REGISTRATION_PHASE9` (re-run `vm_07 … preview` without it, or edit `api.env` generation and restart).
   - New registrations then require a full date and a mobile again.
   - Existing month records stay readable and displayable.
   - Their correction is refused until the switch is back or a **real** day is supplied by the customer, which is a normal correction with history.
3. **Code rollback floor = `3cb8f7c`.** Older images (`19ca030`, `e035127`) read `date_of_birth` directly and would fail on month records. If an older image is ever needed, first run `vm_27`. If month records exist, keep the floor: fix forward instead of rolling back.
4. **Data restore** only into a new database (existing procedure); month records restore as they are.
5. Production is unaffected. It doesn't have 0013, and the switch is refused there.

## 3. Consent integration (LBM-TRC-CON-001 v1.0)

**Mapping and gap** (detail in `docs/phase-9-impact-assessment.md` §3):

| Pack item | Proposed model | Built? |
|---|---|---|
| Part A Privacy Notice: shown **before** any personal data is collected, copy available | Shown as step 0 of sign-up/registration (scroll + "I have read"), downloadable PDF/HTML copy of the exact version; acknowledgement record | partly (privacy notice exists as a consent document) |
| C1–C4 required consents | **4 consent types** `c1_test`, `c2_sensitive`, `c3_transfer`, `c4_report_review`, each ticked separately; publishing tool reused (type list extended) | no |
| O1–O3 optional | new append-only `consent_choices` (choice, **yes/no**, version, language, actor, time, checksum); never preselected; service never depends on them | no |
| Declaration 1–4 | one document `declaration` (four statements shown) | partly (`accuracy_declaration`) |
| Guardian (under 18) | `guardian_authorization` + guardian name, relationship (father / mother / legal guardian), child's agreement (age 7+: yes / not applicable) | partly |
| Signature evidence | electronic signature: typed full name + explicit confirm, time, IP, user agent, document checksums, consent channel (`traced_portal`) | no |
| Staff section (collector, location, "all four ticked", copy given) | recorded by the collection event (staff, branch/home, time) | partly |
| Withdrawal + data rights (Part D) | §3.2 | no |

**Withdrawal and data rights (Part D):**
- **Self-service in My Account:**
  - turn O1/O2/O3 off (new `consent_choices` row);
  - withdraw required consents. Before courier handover this cancels the registration and the refund is handled by Wareed; after handover, further processing stops and is flagged for the DPO.
- **Data-rights requests** (access, copy, correction, destruction) through a portal form, as new rows in a `data_rights_requests` table with a 30-day due date (+30 extension). They go to a DPO queue in the admin portal (new permission `privacy.requests`), with identity check notes and an audit trail.
- **No automatic deletion.** Destruction is a DPO decision that respects the 10-year retention in Part A §7.

**Publishing:** the existing tool (`publish-consent`) and migration 0012 are reused, with the type list extended. The approved text must come from the **Word source** (K11). The PDF's Arabic doesn't extract faithfully.

**Conflicts needing written DPO + Medical Director approval:**
- **K1** optional mobile (pack: required);
- **K2** birth month/year (pack, C3 and the report: full date of birth);
- **K3** home self-collection (pack: staff collect and check ID);
- **K4** website consent (pack channels: Wareed branches, home, Wareed app);
- **K8** pack placeholders (`[privacy email ●]`, `[ninety (90)]`, `[1 December 2026]`);
- **K12** report delivery: C4 says "through the Wareed app"; TRACED My Reports needs an amended C4.

## 4. Digital questionnaire (Part C)

**Section 1: Sample information (required; to the laboratory with the Kit ID only):**
- Kit ID;
- sex at birth (Male / Female);
- date of birth (day/month/year) — K2: month/year needs approval;
- date of collection;
- home postal code (5 digits);
- hair dye, henna, bleach or keratin in the last 4 weeks (No / Yes: Dye, Henna, Bleach, Keratin);
- oils, sprays or other hair products in the last 48 hours (No / Yes: "sample not taken — please return after 48 hours", which **blocks collection**);
- area of collection, completed by staff (Back of head, scalp end marked / Other: ___).

**Section 2: Lifestyle questions (optional; stay in Saudi Arabia; never sent to the laboratory).** Every answer is optional, and the service proceeds without them.

| # | English wording (from the pack) | Options |
|---|---|---|
| Q1 | Where have you lived most of the last 3 months? | Riyadh · Jeddah / Makkah · Al-Madinah · Eastern Province · Qassim · Asir / South · Other region of Saudi Arabia · Outside Saudi Arabia |
| Q2 | What is your main drinking water? | Bottled water · Tap water with home filter or RO · Tap water from a rooftop tank · Private well · Mixed sources |
| Q3 | Do you use tobacco or breathe others' smoke? | None · Cigarettes · Shisha · Medwakh · E-cigarette or vape · Second-hand smoke at home · More than one |
| Q4 | How often is incense (bakhoor or oud) burned at home? | Daily · Weekly · Rarely · Never |
| Q5 | Do you use traditional kohl, henna, or imported cosmetics or remedies? | Daily · Sometimes · Never |
| Q6 | How many fish or seafood meals do you eat per week? | None · 1–2 per week · 3 or more per week |
| Q7 | Does your work or hobby involve any of these? | None (office or study) · Construction or renovation · Metal work, welding or mining · Paints or chemicals · Farming or pesticides · Laboratory or health care · Other |
| Q8 | In the last 12 months, has your home had renovation, a water leak or mould? | Renovation · Water leak or mould · Both · No |
| Q9 | Do you take supplements or regular medicines? | None · Multivitamin or minerals · Iron, zinc or magnesium · Prescription medicines · Supplements and medicines |
| Q10 | Do any of these apply to you? (sensitive; used only for doctor review and safety) | None · Pregnant or breastfeeding · Metal joint or implant · Kidney disease · Diabetes or high blood pressure · More than one · Prefer not to say |

The PDF table shows the "Q" numbers shifted against the rows. The order above follows the content and **needs confirmation from the Word source**. Arabic wording also comes from the Word source (K11).

**Data model:**
- `questionnaire_versions`: version, sections, questions and options as approved JSON (EN + AR) with a checksum, immutable.
- `questionnaire_responses`: registration, version, section, answers **encrypted** (AES-GCM like patient revisions), submitted by, time; append-only, with new rows for changes.

**Access:**
- **Customers:** their own answers.
- **Collection staff:** only the 48-hour product question as a yes/no gate, plus the area-of-collection field they complete. No lifestyle answers.
- **Laboratory operators:** **nothing**, enforced at the API (no lab endpoint selects these tables), at the database (the lab-facing query helpers never join them; a privacy-canary test asserts no answer value appears in any lab response) and in the UI.
- **Admins:** completion status only.
- **New permission `questionnaire.read`:** LBM medical director, physician reviewer and DPO only, with every read audited.

**Approved-field transfer to the overseas laboratory:** a **coded laboratory manifest**.
- **Contents:** Kit ID, sex at birth, date-of-birth field (format per K2), collection date, hair-treatment answers, postal code. Nothing else.
- **Who:** generated per dispatch batch by a separately authorised LBM role (`lab_manifest.export`, fresh MFA), downloaded as CSV with a checksum and audited.
- **Never included:** names, contacts or Section 2 answers.
- **Not visible in the lab portal:** the laboratory receives the manifest through the contractual transfer channel (SDAIA SCC agreement), never through the lab portal.

## 5. Wareed branch directory

`docs/phase-9/wareed-branch-directory.csv`: **83 entries** (Riyadh 13, Central 25, Northern 2, Western 22, Eastern 9, Southern 12) from 21 official Linktree pages, verified 29 Nov.

**What each row contains:**
- **Copied exactly:** the Arabic name as published, the region and directory page, the map link (tracking parameters removed) and the source URL.
- **Left blank, because the directory doesn't publish them:** English name, address, branch phone, hours.
  - The only phone is the shared customer service 8001221220 (and WhatsApp).
  - Hours appear only where a name says "24 ساعة".
- **Flagged:** one duplicate name (مهد الذهب, two links).

**TRACED authorisation:**
- All three authorisation columns (TRACED collection, kit drop-off, home-collection coordination) are **PENDING**. Wareed must confirm which branches participate.
- Only branches you approve are imported into the admin branch list and become selectable. The existing branch management is reused.

## 6. Three operational collection workflows

**Recorded per registration:** `collection_method` = `wareed_branch` | `wareed_home` | `home_kit`. Existing records become `wareed_branch`. Kept unchanged: tracking ID, physical sample ID, QR and append-only custody.

| Step | 1. Home kit self-collection | 2. Wareed home collection | 3. Wareed branch collection |
|---|---|---|---|
| Choose | card + delivery choice: Wareed drop-off (branch from approved list), DHL, Aramex; "Online shipping payment: coming soon" (display only) | card + address + preferred time window; contact method (below) | card + approved branch with map link |
| Kit | Kit ID printed on the kit; customer **registers the kit** (scan/type Kit ID; format per pack) | staff bring a kit | branch kit |
| Instructions | approved home instructions (§13, after approval) | staff instructions | staff instructions |
| Collection | **customer-declared** (date/time + declaration checkbox) | staff-collected at home (staff, time, "home") | staff-collected at branch |
| Identity | account + declaration only: **not identity-verified** | staff-led check (§7) | staff-led check (§7) |
| Hand-over | drop-off at Wareed (receipt scanned by staff = verified custody starts) or courier (DHL/Aramex tracking number entered by customer; verified custody starts at lab or Wareed receipt) | existing packaging → dispatch | existing |
| Payment | Wareed (coming soon online; nothing built) | Wareed collects | Wareed collects |

**Customers without a mobile (home collection):** Wareed must be able to reach them reliably. Recommendation: for `wareed_home` the mobile becomes **required for that registration only**, with a notice explaining why; the general registration keeps it optional. The alternative, email-only scheduling (the customer picks a slot; Wareed confirms by email), is weaker for a visit.

**Proposed new statuses (additive; existing transitions unchanged):**

| Method | New steps (registration/sample) | Who records | Verified? |
|---|---|---|---|
| home kit | `kit_registered` → `customer_declared_collected` → `handed_to_courier` (DHL/Aramex + tracking number) **or** `dropped_at_wareed` → `received_at_wareed` (staff scan) → existing `dispatched` … `received_by_laboratory` | customer, then staff/lab | customer steps marked **declared, unverified** in every view; verified from staff/lab receipt |
| Wareed home | `home_collection_requested` → `home_visit_scheduled` → existing `collected` (location = home) → existing | customer, then Wareed staff | staff-verified from collection |
| branch | existing | staff | staff-verified |

**Risks and controls:**
- unverified home-kit segment (shown as such, never presented as staff-verified);
- Kit ID typos (check digit; the format in the pack ends with a 2-digit suffix);
- a Kit ID registered by two accounts (unique constraint; first registration wins, second refused);
- QR reuse (unchanged: single-use);
- courier tracking numbers are not verified with couriers (no integration);
- recollection works per method (new kit or new visit).

## 7. Revised identity verification

| Concept | Meaning |
|---|---|
| Account verification | email link (existing); proves inbox control only |
| Identity verification | staff check of an original ID document in person (Wareed home/branch only) |
| Sample attribution | sample ↔ registration via Kit ID/sample ID and QR (all methods) |
| Staff-verified collection | staff collected the hair from the verified person (home/branch) |
| Verified chain of custody | every hand-over recorded by an accountable person; home kit is verified only from Wareed/lab receipt |

**Wareed branch and home (staff-led, supersedes Option A/B):**
- Staff check the original document (type recorded, **never the number or an image**), genuine and not expired, and the **photo against the person present**.
- They confirm identity with a **blind match**:
  - staff type the first and last name as printed;
  - staff choose the **birth month and year**, matching the month/year model;
  - the server answers match / no match per field and stores results only.
- Matching never replaces the in-person photo check.
- **Under 18:** the guardian is verified the same way (name only; the guardian's birth date isn't collected), with the relationship document "family card or court document seen" (pack B§6). The child is matched by name + birth month/year from the family card, or by the approved guardian attestation.
- **Dependents:** the representative plus proof of authority (type only).
- **Controls:** 3 attempts per visit, a 15-per-hour limit per staff member, and escalation to an admin. **No remote override.**
- **Effort:** about 30–38 h (Option A adapted to month/year).

**Home kit:**
- No identity verification is possible.
- **What is recorded:** account verification, the customer's (or guardian's) **self-collection declaration**, kit registration and declared collection.
- **What the report shows:** "self-collected; identity not verified by staff".
- **Needs legal/clinical approval (K3):** accepting unsupervised samples, the declaration wording, and whether minors may use home kits (recommendation: **no home kits for under-18s** until approved).

## 8. Laboratory permissions (final)

| Data | Lab operator | Notes |
|---|---|---|
| Patient age (approximate when month-only) | **yes** (new, approved) | computed from the birth data; no day invented |
| Gender (owner correction 29 Nov: registration-form term, not "Sex at birth") | **yes** (new, approved) | label "Gender" / "الجنس" |
| Kit ID, sample ID, tracking ID, collection date, status, custody, lab test ID, report upload status | yes | operational |
| Name, any birth date/month/year, ID numbers, mobile, email, address, guardian data, questionnaires (both sections), consent responses | **no** | not selected by lab queries, not returned by the API, not rendered |

**Enforcement:**
- **Lab API:** an allowlist serializer (`core()` + `{ patientAge, patientGender }`).
- **Database:** the lab-facing repository functions select only allowlisted columns; questionnaire, consent and contact tables are never joined.
- **Privacy canary:** a test plants unique marker values in every restricted field and asserts none appears in any lab response.
- **Authorisation matrix:** extended to the new routes.

## 9. Laboratory PDF report upload

**The operator can:** receive, scan, verify the identifier, record the condition, accept or reject, set analysis statuses, mark analysis complete, **upload the completed PDF**, and see upload and delivery status.

**Not built:**
- report generation;
- AI;
- score calculation or interpretation;
- any change to measurements.

**Upload rules:**
- **Who:** permission `report.upload`, only on samples in `analysis_completed` that the laboratory has received. Refused for rejected or unrelated samples.
- **Confirmation:** the operator must re-type the **Kit ID**; it must equal the sample's Kit ID.
- **Lab test ID:** required (format agreed with the lab; the example is `LB000149EXP`).
- **Report date:** required.
- **File checks:**
  - PDF only, configurable maximum `REPORT_MAX_MB=25`;
  - extension, MIME type and **magic bytes** `%PDF-` checked, plus `%%EOF` and structure parse (xref/trailer);
  - **rejected:** encrypted PDFs, JavaScript/OpenAction/Launch/EmbeddedFile/RichMedia actions, and XFA;
  - antivirus scan (ClamAV in a container on the existing server; no new paid resource).
- **Identity-leak check:** the uploaded text layer is scanned for the patient's name. If found, the file is quarantined, because the coded lab report must not carry identity (pack §1.3/§5.1).
- **Duplicates and versions:** one active report per sample. A new upload creates **version n+1** and needs a reason when replacing. A released report is never overwritten; replacement creates a new pending version and **revokes** the old one only on authorised release.
- **Correction of a wrong association:** an authorised correction (permission `report.correct`, fresh MFA, reason) revokes the report, keeps the file and audit, and allows a fresh upload against the right sample.

**Interface (lab sample page, representative):**

```
┌────────────────────────────────────────────────────────┐
│ Sample TRC-SA-2612-000123-01        Status: Analysis completed │
│ Kit ID   TRC-SA-2612-000123-01   Collected 03 Dec 2026  │
│ Age ≈ 34 years   Gender: Female                         │
├────────────────────────────────────────────────────────┤
│ Upload completed report (PDF, max 25 MB)               │
│ Confirm Kit ID   [ TRC-SA-____-______-__ ]  ✓ matches   │
│ Laboratory test ID [ LB000_____ ]   Report date [date]  │
│ ┌──────────────────────────────────────────────┐       │
│ │   Drag the PDF here, or  [Choose file]       │       │
│ └──────────────────────────────────────────────┘       │
│ report-LB000149EXP.pdf · 1.7 MB    ███████░░░ 70 %      │
│ [ Upload ]                                              │
│ ✓ Uploaded · validated · version 1 · pending review     │
│ Report history: v1 03 Dec 14:02 by lab-op-07 (pending)  │
└────────────────────────────────────────────────────────┘
```

Errors (not PDF, too large, corrupted, unsafe content, Kit ID mismatch, sample rejected) are shown inline, in Arabic and English.

## 10. Private PDF storage (Oracle Riyadh)

**Storage:**
- **Bucket:** new private bucket `traced-reports` (pilot: `traced-reports-preview`), Standard tier, no public access.
- **Encryption:** at rest (Oracle-managed or the Vault key), with object versioning on.
- **Retention:** 10 years (pack Part A §7), as a retention rule decided by you.
- **Database:** PostgreSQL stores metadata only: object name, version id, SHA-256, size, validation status and release status. No PDF bytes in the database.

**Workload permissions (IAM change, needs approval):**
- the instance may create objects in `quarantine/`, read, and create single-object, read-only **pre-authenticated requests (PARs)** valid for at most 2 minutes;
- **no delete permission.**

**Upload path: Vercel's 4.5 MB request body limit.**
- The browser sends the PDF to the API in **≤ 4 MB chunks** through the existing `/api/v1` path. The pilot gate, session, CSRF and rate limits all still apply.
- The API reassembles the chunks in a temporary area, validates and scans the file, then stores it in the bucket.
- This needs no CORS on the bucket and doesn't bypass any control.
- 25 MB means at most 7 chunks.

**Download path:**
- The customer presses **View/Download**. The API checks ownership and release, writes an audit entry, and returns a **2-minute single-object read PAR**.
- The browser opens the URL directly from Oracle Riyadh, with `Content-Disposition` and `no-store`.
- No permanent links; the URL is useless after 2 minutes.
- Alternative without new IAM: stream through the API in ≤ 4 MB range chunks and assemble in the browser (slower, more code).

**Other controls:**
- **Search engines:** reports are never on a public path; PAR responses and portal pages are `noindex`.
- **Backups:** bucket versioning. Report metadata is in the nightly database backup. Cross-region copy isn't possible (one region).

**Cost (Object Storage Standard; the first 20 GB is free under Always Free):**

| Volume | Average 3 MB/report | Monthly storage after 1 year | Cost |
|---|---|---|---|
| 100 reports/month | 0.3 GB/month | 3.6 GB | EUR 0 (free tier) |
| 1,000 reports/month | 3 GB/month | 36 GB | about EUR 0.40/month (16 GB above free) |
| 1,000 reports/month for 10 years | | 360 GB | about EUR 9/month in year 10 |

Requests and egress are negligible (Oracle egress: first 10 TB/month free). ClamAV runs on the existing server: no new cost.

## 11. Report release and automatic delivery

**Conditions (all must hold; otherwise the report stays `pending_review` or `pending_information`):**
1. File validated and scanned clean, with the identity-leak check passed.
2. The sample and registration match, the Kit ID was confirmed, and the sample isn't rejected or cancelled.
3. **Patient under 18 at the report date** (from birth data; month precision counts as under 18 when uncertain) → **mandatory physician review** (pack §11, B1(f)). Always pending until a physician releases it.
4. **Release flags declared by the laboratory at upload:**
   - "Physician review required" (yes/no);
   - "Adult toxic element mainly High" (yes/no; pack §3).
   - The system doesn't read or interpret the PDF; the laboratory states these from its own result. If a flag is missing, the report stays pending.
   - "Toxic High" doesn't block release (the pack offers a consultation); it triggers a Wareed consultation-offer task.
5. **Local personalisation** (pack §5.4: "We add your name and an Arabic summary in Saudi Arabia before the report is released"). The coded laboratory PDF is **not** the customer report.
   - Proposed: a second upload, the **final personalised report**, by a new LBM role `report.personalise` (Riyadh).
   - Automatic release applies to that final file only.
   - Decision needed: whether this step is required for every report.
6. Required consent C4 is on file and not withdrawn, and the K12 amendment (delivery in TRACED) is approved.

**When every condition holds:** automatic release → dashboard updated → email `report_ready` queued once (the outbox idempotency key is the report version) → retries use the existing outbox.

**Physician review:**
- permission `report.release` (new role `physician_reviewer`, fresh MFA);
- Release or Return, with a reason;
- audited.

## 12. Customer "My Reports" and the notification email

**My Reports** (customer portal, EN/AR):

```
┌──────────────────────────────────────────────────────────┐
│ My Reports                                               │
│ Kit ID                 Sample ID   Report date  Version  │
│ TRC-SA-2612-000123-01  …-01        22 Dec 2026  1        │
│ Status: Ready            [ View report ] [ Download PDF ] │
│ TRC-SA-2612-000140-01  …-01        —            —        │
│ Status: Awaiting physician review (buttons hidden)       │
│ TRC-SA-2612-000151-01  —           —            —        │
│ Status: Sample at laboratory                             │
└──────────────────────────────────────────────────────────┘
```

**Access:**
- Customers see their own registrations and the dependents they registered (existing ownership rules). Every request is checked on the server.
- Report IDs are random UUIDs and never enough on their own.
- View and Download appear only for released reports.

**Email `report_ready`:**
- **Subjects:** "Your TRACED Report Is Ready" / "تقرير ترايسد الخاص بك جاهز".
- **Sender:** `TRACED <info@tracedmena.life>`, reply-to info@.
- **Content:** TRACED MENA logo, a "View My Report" button linking to `https://www.tracedmena.life/{ar/}traced/account/reports/`, and plain text.
- **Not included:** no attachment, no findings and no measurements.
- **No duplicates:** one per report version.
- **Failures:** recorded in the existing email monitor, with retries.

## 13. Administrator report management

**Permissions:**

| Permission | Scope |
|---|---|
| `report.view_status` (admin) | upload, validation, release, version, uploader and notification status. **No file access** |
| `report.release` (physician reviewer) | read and release reports needing review |
| `report.correct` (super admin, fresh MFA) | revoke a wrong association |
| `report.read_content` | LBM medical director / physician only. Ordinary admins **cannot** open PDFs |

**Audit events:**
- `report.uploaded`, `report.validated`, `report.rejected`, `report.pending_review`, `report.released`;
- `report.viewed`, `report.downloaded`;
- `report.replaced`, `report.corrected`, `report.access_revoked`;
- `notification.sent`, `notification.failed`;
- `authz.denied` (existing).

Metadata carries IDs, version, checksum and reason only. **Never** PDF content or questionnaire answers.

## 14. Saudi collection booklet (localisation proposal; publish only after approval)

| Booklet item (US `LBL-027-V0`) | Saudi change proposed |
|---|---|
| Hair ≥ 1.5 inches; ≥ 5 hairs cut close to the scalp, never pulled or plucked; clean scissors, tweezers | keep the clinical content as is (lab-approved wording to confirm); add the metric value (about 3.8 cm) |
| Wait ≥ 1 month after dye or chemical treatment | align with the pack questionnaire ("last 4 weeks" + 48-hour products rule) |
| Label: **first name, last name and date** | **coded label only:** Kit ID + collection date (pack A§8: samples carry the Kit ID only) |
| Pre-paid envelope + **UPS** | three Saudi paths: Wareed drop-off (approved branch list), DHL, Aramex. "Online shipping payment: coming soon"; no pre-paid claim |
| US support email and phone; traced.life URLs | TRACED MENA contacts (DPO/support numbers per K9) and tracedmena.life |
| Arabic panel adds CLIA number `31d2307499` and health-change wording absent from the English | align both languages (K10) |
| Results by email | results status in My Reports; delivery per §11 |

Separate instruction sets: home self-collection (customer), Wareed home and Wareed branch (staff). Each goes through the existing versioned instruction workflow with a clinical approval reference.

## 15. Security verification plan (after implementation)

**Automated tests:**
- lab responses contain no restricted field (canary);
- no questionnaire or consent data reachable by lab, staff or admin roles without `questionnaire.read`;
- cross-customer report access is refused;
- report IDs can't bypass authorisation;
- PARs are single-object, at most 2 minutes, read-only;
- no public object URL;
- `noindex`;
- the notification has no findings.

**Uploads:** invalid, corrupted, malicious (JS/launch), encrypted, oversized, wrong Kit ID, rejected sample, duplicate, replacement, unauthorised upload/download, email failure and retry, missing release flags, minor → pending review, and direct API probes for questionnaire data.

**Kept:** all existing controls (pilot gate, MFA rules, CSRF, sessions, rate limits, trusted proxy, private database, encrypted backups, audit integrity, separate databases).

## 16. Decisions needed (one list)

| # | Decision | Recommendation |
|---|---|---|
| D1 | Approve the consent model extension (C1–C4 types, `consent_choices`, e-signature, withdrawal, data-rights queue) | approve |
| D2 | Provide the Word source of LBM-TRC-CON-001 and written DPO + Medical Director amendments for K1, K2, K3, K4, K8, K12 | needed before any real customer |
| D3 | Questionnaire: confirm Q-numbering; who holds `questionnaire.read`; manifest role and transfer channel | medical director + DPO; manifest by LBM data officer |
| D4 | Laboratory: confirm month/year is enough for the reference group (K2) | ask the lab |
| D5 | Branches: Wareed's list of TRACED-authorised branches (collection / drop-off / home) | from Wareed |
| D6 | Collection methods + new statuses (§6), mobile required for home collection, no home kits for minors | approve |
| D7 | Identity verification (§7): staff-led blind match + photo check; home kit declaration only (needs K3) | approve |
| D8 | Kit ID scheme: pre-printed kit IDs (pack format) linked to the existing tracking/sample IDs | approve; format from the lab |
| D9 | Report storage: new private bucket(s), versioning, 10-year retention, instance IAM (create in quarantine, read, 2-minute read PAR, no delete), ClamAV on the server | approve (cost about EUR 0 in year 1) |
| D10 | Release policy (§11): minors always reviewed; lab-declared flags; **local personalisation required?**; roles `physician_reviewer`, `report.personalise` | decide personalisation |
| D11 | C4 amendment: delivery in TRACED My Reports (in addition to or instead of the Wareed app) | needed for D10 |
| D12 | Lab portal: add age + sex at birth (approved) | **built 29 Nov; owner changed the label to "Gender"; deployed to the pilot 29 Nov (`traced-api:3e5c26e`, journeys 65/65 + 21/21)**. Age is whole years only (no months) |

## 17. Effort and timeline (Claude Code-assisted, working hours)

| Work package | Design | Build | Automated tests | Manual/browser | Deploy |
|---|---|---|---|---|---|
| Lab view: age + sex at birth, canary | done | 2 | 2 | 1 | 0.5 |
| Consent model + Part A gate + withdrawal + data-rights queue | 2 | 14–18 | 6–8 | 3 | 1 |
| Questionnaire (versions, encrypted answers, staff gate, manifest export) | 2 | 12–16 | 6 | 3 | 1 |
| Collection methods + statuses + kit registration + home request | 3 | 16–22 | 8–10 | 4 | 1 |
| Identity verification (§7) | 1 | 18–22 | 8–10 | 4 | 1 |
| Report upload, validation, scan, storage, versions, correction | 2 | 18–24 | 8–10 | 4 | 2 |
| Release engine, physician review, personalisation step, My Reports, email | 2 | 14–18 | 6–8 | 4 | 1 |
| Admin report management + audit | 1 | 6–8 | 3 | 2 | 0.5 |
| **Total** | **≈ 13** | **≈ 100–130** | **≈ 47–57** | **≈ 25** | **≈ 8** |

**Claude total:** about 190–230 hours, roughly 5–6 working weeks at a steady pace.

**External (not Claude):**
- DPO, Medical Director and legal amendments (D2/D11);
- laboratory confirmations (D4/D8);
- the Wareed branch list (D5);
- device tests;
- OCI approvals (D9).

**Revised launch:**
- **Real-patient launch isn't feasible in December 2026.** A realistic target is mid-to-late January 2027, provided the D-decisions and approvals arrive in the first half of December.
- The restricted pilot continues meanwhile, and each package can be shown in the pilot as it lands.

**Suggested order:**
1. D12 lab view;
2. consent model;
3. questionnaire;
4. collection methods;
5. identity verification;
6. report storage and upload;
7. release and My Reports;
8. admin.
