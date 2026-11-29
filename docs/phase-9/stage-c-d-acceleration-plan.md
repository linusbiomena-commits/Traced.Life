# TRACED Phase 9 Stage C/D: acceleration plan and decision sheet

**29 Nov 2026.** Checkpoint `2c7c139` on `feature/traced-portal`. D12 (lab Patient age + Gender) is live in the restricted pilot and approved.

**Scope:** an assessment only; nothing is built. It sorts the remaining work into three groups, lists every open decision with a recommendation (approve in one reply), and gives the build order and the hours.

**Sources:** `docs/phase-9/stage-c-d-design.md` (§3–§16), decision A39 in `docs/DECISIONS.md`, the code at `2c7c139`.

## 1. Ground rules for everything below

- **Pilot only.** Every new feature sits behind its own switch, following the Stage B pattern (`PILOT_REGISTRATION_PHASE9`):
  - the switch is refused in production by `loadConfig`;
  - it is on only for `traced_preview`.
- **Synthetic data only.** Consent and questionnaire texts in the pilot are clearly marked synthetic placeholders and are never published to production. The publish tool already refuses synthetic or provisional texts there.
- **No new cloud resources and no IAM change** until D9 is approved. §4 explains how the PDF feature still works in the pilot.
- **Migrations:** new, additive, numbered 0014 onwards. Applied to `traced_preview` only; production `traced` stays at 0001–0011 until you authorise the production switch.
- **Kept unchanged:** the pilot gate, MFA rules, CSRF, sessions, rate limits, trusted proxy, private database, encrypted backups, audit chain and the lab allowlist (Patient age + Gender only).

## 2. Remaining work in three groups

### Group 1: can be built now in the pilot with synthetic data (already covered by A39)

A39 approved the design for work. Its exceptions were new custody transitions, identity mechanisms, release policies, Oracle resources and IAM; none of the items below falls under them.

| Feature | What gets built now | What stays off until approval |
|---|---|---|
| **Lab PDF upload** | Upload on `analysis_completed` samples, confirmed by retyping the sample ID (Kit ID once D8 is decided). PDF checks: magic bytes, structure, encrypted/JS/launch/embedded/XFA refused, 25 MB, ≤ 4 MB chunks through `/api/v1`. Versions with a reason; revoke by authorised correction. | Antivirus (B6) and the patient-name leak check (B7) until approved. Production storage (D9). |
| **Private report storage (pilot)** | Storage interface with a **pilot driver**: files encrypted with AES-256-GCM (existing `lib/crypto.ts`, binary variant) on the existing server disk in Riyadh. Only metadata and a SHA-256 go in the database. Downloads stream through the API (no public URL, `no-store`, `noindex`). | The Oracle bucket driver and 2-minute PARs (D9, IAM). |
| **Administrator report management** | `report.view_status`: upload, validation, version, release and notification status, with **no file access**. `report.correct` (super admin, fresh MFA, reason). All §13 audit events. | `report.read_content` holders (B9). |
| **Customer My Reports** | Dashboard (EN/AR, mobile), own and dependents' registrations only, View/Download only for released reports, server-checked ownership, random report IDs. | Delivery in production (D11 + K12). |
| **Report notification email** | `report_ready` template (EN/AR subjects from §12, logo, "View My Report" button, no attachment, no findings), once per report version through the existing outbox, monitor and retries. Pilot mail stays captured. | Sending to real customers (production switch). |
| **Release (manual)** | Release record and status machine. In the pilot an authorised admin releases by hand. | **Automatic release rules** (D10 = a release policy): built behind a separate switch, off until B10. |
| **Questionnaire infrastructure** | `questionnaire_versions` (immutable JSON EN/AR + checksum) and `questionnaire_responses` (append-only; answers encrypted like patient revisions). Customer form for Section 1 + optional Section 2. Staff see only the 48-hour gate and the area-of-collection field. Admins see completion only. `questionnaire.read` audited on every read. **Lab: nothing**, proven by a canary across every lab endpoint. Uses a synthetic placeholder version. | The approved wording and Q-numbering (D3, Word source). The manifest export role (B12). |
| **Consent system extension** | C1–C4 types added to the existing publish tool (migration 0012 reused). `consent_choices` for O1–O3 (yes/no, never preselected). Typed-name e-signature evidence. Withdrawal in My Account. `data_rights_requests` + DPO queue (`privacy.requests`, 30 + 30 days). Uses synthetic placeholder texts. | Real texts (D2). Treating the portal as a consent channel (K4). |
| **Wareed branch integration** | Importer for `docs/phase-9/wareed-branch-directory.csv` into the existing branch table: Arabic name, region and map link, with three authorisation flags (collection / drop-off / home), **all off**. Admin ticks them in the existing branch management; only flagged branches are selectable, with the map link. | Which branches are authorised (D5, Wareed). |

**Reused, not rebuilt:**
- consent publishing (`publish-consent`, 0012);
- branch management and the admin portal shell;
- instruction versioning (for home/staff instruction sets later);
- `lib/crypto.ts` (AES-GCM with context);
- the email outbox, monitor and templates;
- the custody action matrix and lab allowlist;
- the RBAC catalogue and the authorisation-matrix test;
- the audit chain;
- pilot-switch config guards;
- the deployed journeys `vm_13`/`vm_28` (extended per feature).

### Group 2: needs your business approval before it is built

These are new custody transitions, identity mechanisms or release policies (A39 exceptions), or a cost or IAM change.

| Feature | Decision |
|---|---|
| Three collection workflows: `collection_method`, new statuses (`kit_registered`, `customer_declared_collected`, `handed_to_courier` / `dropped_at_wareed`, `received_at_wareed`, `home_collection_requested`, `home_visit_scheduled`), kit registration, home request | B2, B3 |
| Staff-led identity verification (blind match + photo check; home kit by declaration only) | B4 |
| Kit ID scheme | B5 |
| Antivirus on the existing server; patient-name leak check | B6, B7 |
| New roles (physician reviewer, report personaliser, DPO) and who holds `questionnaire.read` / `report.read_content` | B9 |
| Automatic release rules (minors, lab flags, personalisation) | B10 |
| Production report storage: Oracle bucket, versioning, retention, IAM, PARs | B11 |
| Laboratory manifest export | B12 |

Once you approve, these can also be built and shown in the pilot with synthetic data.

### Group 3: needs legal, clinical, laboratory or Wareed approval before production activation

None of these blocks pilot development; all of them block real patients.

| Item | From whom |
|---|---|
| D2: Word source of LBM-TRC-CON-001 and written amendments for K1 (optional mobile), K2 (month/year), K3 (home self-collection), K4 (portal as consent channel), K8 (placeholders), K12 (report delivery) | DPO + Medical Director (+ legal) |
| D3: questionnaire Q-numbering and Arabic wording from the Word source | Medical Director + DPO |
| D11: C4 amendment for delivery in TRACED My Reports | DPO + Medical Director (+ legal) |
| D4: month/year enough for the reference group | Laboratory |
| D8 (format part): Kit ID format; laboratory test ID format | Laboratory |
| Lab-declared release flags at upload ("physician review required", "adult toxic element mainly High") | Laboratory + Medical Director |
| D5: authorised branch list (collection / drop-off / home) | Wareed |
| Home self-collection instructions, staff instruction sets, Saudi booklet (§14) | Clinical approval (existing instruction workflow) |
| Home kit acceptance and minors (K3) | Legal + clinical |
| Resend data-transfer approval, device tests, named admins and reviewers | Existing release-gate items |

## 3. Decision sheet: reply "approve B1–B14" or name the exceptions

| # | Decision | Recommendation | Who |
|---|---|---|---|
| B1 (D1) | Consent model extension: C1–C4 types, `consent_choices` O1–O3, typed-name e-signature, withdrawal, data-rights queue with a DPO role (`privacy.requests`, 30 + 30 days, no automatic deletion) | **Approve.** Build in the pilot now; production only with D2 texts. | You |
| B2 (D6) | Three collection methods and the additive statuses in §6; existing records become `wareed_branch`; home-kit steps always labelled "declared, not staff-verified" | **Approve** | You |
| B3 (D6) | Mobile number required **only** for Wareed home collection (with a notice); **no home kits for under-18s** until K3 is approved | **Approve** | You (K3 also legal/clinical) |
| B4 (D7) | Identity: staff check the original document (type only, never the number or an image), photo against the person, server-side blind match of name + birth month/year, 3 attempts per visit, 15 per hour per staff member, admin escalation, no remote override; home kit = declaration only | **Approve** | You |
| B5 (D8) | Kit ID: the existing sample ID acts as the Kit ID in the pilot now. Pre-printed kit IDs in the laboratory's format, with a check digit, linked to the tracking/sample IDs once the lab gives the format. | **Approve the interim rule** | You + lab (format) |
| B6 | Antivirus: run ClamAV on demand (one scan per upload) in a container on the **existing** server; no new resource. Risk: the server has 4 GB RAM; on-demand scanning avoids the ~1 GB resident daemon. Memory is measured in the pilot before production. | **Approve for the pilot**; review memory before production | You |
| B7 | Identity-leak check: extract the PDF text layer (new dependency, `pdfjs-dist`) and quarantine the file if it contains the patient's first + last name | **Approve** | You |
| B8 | Pilot report storage = AES-256-GCM files on the existing server disk in Riyadh, synthetic PDFs only, refused in production. Downloads stream through the API (≤ 4 MB range chunks). | **Approve** | You |
| B9 | New roles: `physician_reviewer` (`report.release`, `report.read_content`, `questionnaire.read`), `report_personaliser` (`report.personalise`), `dpo` (`privacy.requests`, `questionnaire.read`). Holders: LBM Medical Director, named physicians, the DPO. Ordinary admins never open PDFs or answers. | **Approve the roles**; send the names before production | You |
| B10 (D10) | Release policy, all must hold: file clean; sample/registration match; patient under 18 at the report date (uncertain month counts as under 18) → physician release; lab flags declared (missing = pending; "toxic High" opens a Wareed consultation task, doesn't block); **final personalised report uploaded** (pack §5.4: name + Arabic summary added in Saudi Arabia) → only that file is released; C4 on file and not withdrawn. Then automatic release → dashboard → one `report_ready` email. | **Approve, with personalisation required for every report** (it's what the pack promises customers) | You + Medical Director |
| B11 (D9) | Production storage: private bucket `traced-reports` (Standard, versioning, 10-year retention rule, Vault key), instance IAM create/read + 2-minute single-object read PARs, **no delete**. About EUR 0 in year 1. **Created only when you say "go" for production**, not now. | **Approve the configuration**; creation deferred to the production step | You (cost + IAM) |
| B12 (D3) | Laboratory manifest: a separate LBM role `lab_manifest.export` (fresh MFA) downloads a per-dispatch CSV with a checksum, audited. Contents: Kit ID, Gender, birth field per K2, collection date, hair-treatment answers, postal code. Sent via the contractual channel, never through the lab portal. | **Approve** | You; the LBM data officer runs it |
| B13 | Home kit hand-over: Wareed drop-off (approved branch), DHL or Aramex with a tracking number typed by the customer. No courier integration. "Online shipping payment: coming soon" shown as text only, nothing built. | **Approve** | You |
| B14 | Build order in §5 (PDF upload first; consent and questionnaire next; collection and identity after B2–B4), one pilot deploy per package with backup, journeys and a report | **Approve** | You |

## 4. The PDF feature without new cloud resources (pilot)

Lab → `POST /lab/samples/:id/report-upload/*`:
- **Chunks:** ≤ 4 MB, the pilot gate, session, CSRF and rate limit apply. Chunks are reassembled in a temporary directory.
- **Checks:** magic bytes `%PDF-`, `%%EOF`, xref/trailer parse, encryption and active content refused, size limit. Then ClamAV (B6) and the leak check (B7). A file that fails is stored nowhere, only the reason is audited.
- **Storage:** clean files are encrypted (AES-256-GCM, key from Vault via the existing env, context = report id + version) and written to `/var/lib/traced/reports` on the existing server. Metadata goes to `report_files` (0014).
- **Lab view:** after upload the lab sees upload and release status. Patient demographics stay Patient age + Gender, and questionnaires are never joined.
- **Release:** manual by an authorised admin in the pilot. Automatic under B10 behind its own switch.
- **Customer:** My Reports → View/Download streamed by the API after ownership + release checks, audited, `no-store`.
- **Production:** swap the storage driver to the bucket (B11). The upload, validation, release and UI code stays the same.

Server disk: free space on `traced-app-1` is checked before the first pilot upload (synthetic PDFs are small). The nightly backup covers metadata only. Pilot report files are synthetic and are not backed up.

## 5. Implementation sequence

| Step | Package | Needs |
|---|---|---|
| 1 | Pilot switch framework + report storage interface (pilot encrypted driver) | B8 |
| 2 | Lab PDF upload: chunks, validation, versions, correction; antivirus + leak check | B6, B7 for those two parts |
| 3 | Admin report management + audit events | A39 |
| 4 | My Reports + manual release + `report_ready` email | A39 |
| 5 | Consent extension (C1–C4, choices, e-signature, withdrawal, data-rights + DPO queue) | B1 |
| 6 | Questionnaire infrastructure + staff 48-hour gate + manifest export | A39; B12 for the manifest |
| 7 | Wareed branch import + authorisation flags + selection with map link | A39 (activation: D5) |
| 8 | Three collection workflows + kit registration + home request | B2, B3, B5, B13 |
| 9 | Staff-led identity verification | B4 |
| 10 | Release policy automation + physician review + personalisation step | B9, B10 |
| 11 | Security verification (§15) + full pilot UAT of the new journeys | — |
| 12 | Production activation: bucket + IAM (B11), real texts (D2/D3/D11), production migrations 0012+, switch | Group 3 + your final go |

Steps 1–7 need nothing beyond this decision sheet. Steps 8–10 need B2–B5/B9/B10. Step 12 needs Group 3.

## 6. Remaining hours (Claude Code-assisted, working hours)

The design's 190–230 h did not count:
- the pilot switch/storage groundwork;
- branch import;
- swapping in production storage;
- the production activation;
- a closing security pass.

So the honest total is higher.

| Package | Build | Automated tests | Manual / browser | Deploy | Total |
|---|---|---|---|---|---|
| 1. Switch framework + storage interface | 3–4 | 1–1.5 | — | 0.5 | 4.5–6 |
| 2. Lab PDF upload (+ antivirus, leak check) | 18–24 | 8–10 | 4 | 2 | 32–40 |
| 3. Admin report management | 6–8 | 3 | 2 | 0.5 | 11.5–13.5 |
| 4. My Reports + manual release + email | 9–12 | 4–5 | 3 | 1 | 17–21 |
| 5. Consent extension | 14–18 | 6–8 | 3 | 1 | 24–30 |
| 6. Questionnaire + manifest | 15–19 | 6–7 | 3 | 1 | 25–30 |
| 7. Wareed branch integration | 4–6 | 2 | 1 | 0.5 | 7.5–9.5 |
| 8. Three collection workflows | 16–22 | 8–10 | 4 | 1 | 29–37 |
| 9. Identity verification | 18–22 | 8–10 | 4 | 1 | 31–37 |
| 10. Release automation + physician review + personalisation | 6–8 | 3–4 | 2 | 0.5 | 11.5–14.5 |
| 11. Security verification + pilot UAT | 3–4 | 2 | 3 | — | 8–9 |
| 12. Production activation (storage swap, texts, migrations, switch, checks) | 5–7 | 2–3 | 3 | 3 | 13–16 |
| **Total** | **117–154** | **53–65.5** | **32** | **12** | **≈ 214–264 h** |

- **Group 1 alone (steps 1–7):** about 122–150 h, all buildable now.
- **Pace:** at 35–40 Claude-assisted hours a week, about 6–7 weeks of development, so the pilot is feature-complete around mid-January 2027 if work starts in the first days of December.
- **Real-patient launch:** **late January to mid-February 2027.** That needs this decision sheet now, Group 3 approvals (DPO/MD texts, lab formats, Wareed list) by about 20 December, and device tests in January. Account 2's "mid-to-late January" assumed fewer packages and is optimistic.
- **Speed-ups that don't touch security:**
  - approve B1–B14 in one reply;
  - chase D2/D5/D8 in parallel now (they are the critical path);
  - accept one pilot deploy per package instead of per feature.

## 7. Risks

- **4 GB server:** ClamAV memory (B6) and concurrent uploads. Measured in the pilot; the fallback is validation-only in the pilot plus a larger shape for production (a cost decision then).
- **Pilot report files on the server disk** aren't in a versioned bucket. Acceptable for synthetic data only; production uses B11.
- **Arabic questionnaire and consent wording** can't be finalised without the Word source (K11); the pilot uses placeholders.
- **Personalisation (B10)** adds a second upload per report and an LBM operator in Riyadh. If you decide against it, step 10 shrinks by about 3 h, but it contradicts pack §5.4 unless amended.
