# Phase 9 Milestone 5: report review, physician review, personalisation and customer delivery

> **Amended 24 Dec 2026 (owner):** steps 6 and 7 (upload of the final report, release by a second person) are replaced by `automatic-customer-report.md`. The older flow remains only for the synthetic pilot (`PILOT_RELEASE_POLICY=two_person`).

**Owner authorisation:** 30 Nov 2026 (Account 2 handover brief §29–§41).
**Scope:** restricted synthetic pilot only, behind `PILOT_REPORT_RELEASE`. The switch is refused in production and is off unless `PILOT_REPORTS` is on.
**Migration:** `0022_report_review_release.sql`, additive, applied to `traced_preview` only. Production `traced` stays at 0001–0011.

## 1. Flow

1. **Laboratory upload** (Package 1, unchanged): the coded PDF is validated, inspected for identity, virus-scanned and stored encrypted.
2. **Awaiting QA review:** a current laboratory version with no review row. Quarantined files cannot be reviewed.
3. **QA review** (`report.review`, role `report_reviewer`):
   - start the review;
   - re-type the Kit ID, which must match;
   - confirm the association;
   - confirm the privacy review when the automated check was inconclusive (sets the lab file to `validated`);
   - add notes, stored encrypted.
4. **Routing** (decided at QA approval; no result is read or interpreted):
   - **Patient under 18 at the report date** → mandatory physician review. A birth month uses the smallest possible age, so an uncertain case counts as a minor.
   - **Laboratory flag "physician review required"** = yes → physician review.
   - **Laboratory flag missing** → physician review.
   - **Adult, laboratory "toxic element mainly High" flag** = yes → doctor consultation **offered**. This alone does not require a physician review.
   - **Adult, toxic flag missing** → physician review. The physician records whether a consultation is offered.
5. **Physician review** (`report.physician_review`, role `physician_reviewer`): confirm the review, record the consultation decision where needed, add notes, or return the report for correction. Reviewers cannot do this step in the physician's place.
6. **Local personalisation** (`report.personalise`):
   - The final PDF is prepared in Saudi Arabia from the approved cover template **LBM-TRC-RPT-COV v1.0**, with the patient's name and a human-reviewed Arabic summary.
   - It is uploaded in chunks and must pass four confirmations (name, identifiers, Arabic summary reviewed by a person, approved template).
   - It is structure-checked (no JavaScript, attachments or forms) and is stored **only after a clean virus scan**. If the scanner is unavailable, it is refused with nothing stored.
   - It is versioned: a new version supersedes the previous one and nothing is overwritten.
   - The coded laboratory PDF is never changed, and the personalised report is never available to the laboratory.
7. **Authorised release** (`report.release` with a fresh authenticator code). Every condition is checked again on the server; unmet conditions are listed as codes:
   - QA review done;
   - physician review done where required;
   - consultation decision recorded;
   - personalised file current;
   - laboratory file validated and scanned clean;
   - sample analysed;
   - order not cancelled;
   - no required consent withdrawn (`PROCESSING_NOT_PERMITTED`).
8. **Effects of a release:**
   - The sample moves to `report_available`, with a custody event at location `administration` recorded by the releaser.
   - The customer sees the report in My Reports.
   - **One** `report_ready` email is queued (deduplicated per released file).
   - A previous release for the same sample becomes `replaced`; its history is kept.
9. **Correction:** QA or the physician sends the report back. A new laboratory version marks every unreleased review of earlier versions `replaced`.
10. **Revocation:** `report.release` or `report.correct` with a fresh code and a reason. The customer and partner lose access immediately; files and history are kept.

**Laboratory:** with the switch on, the old laboratory action "report available" is refused (`REPORT_RELEASED_BY_LINUSBIO`). Only a release makes a report available or sends the email.

## 2. Who sees what

| Actor | Access |
|---|---|
| Customer | My Reports (`/traced/account/reports/`): own orders, self and registered dependents. Order ID, patient, stage, release date, version, physician-reviewed, consultation offered. View and Download only for released reports. |
| Report reviewer | Queue (initials only); record with identity for the association check (opening is audited); laboratory and personalised files; QA, personalisation, release, revoke. |
| Physician reviewer | Queue and record; laboratory file; physician approval or return. |
| Partner report viewer / downloader | `/traced/staff/reports/`: released reports of orders at assigned branches only. View; download only with the downloader role. Every opening is audited. MFA required. |
| Ordinary collection staff | Report availability flag only (existing). No report routes. |
| Laboratory | No review routes, no personalised (named) report, no notes. |
| Ordinary admin | Status metadata, including the review state, on the laboratory-reports page. No content and no notes. |

Report and partner-report roles can be granted only by a super admin.

## 3. Files without public URLs

- Files are served as base64 JSON in 2 MiB parts through `/api/v1`, because Vercel limits a proxied response to 4.5 MB.
- Responses are `no-store`.
- The browser joins the parts, checks the SHA-256, and opens the PDF in a new tab via a short-lived object URL, revoked after 2 minutes. If the browser blocks the new tab, an in-page link appears instead.
- Nothing is written to browser storage.

## 4. Data model (migration 0022)

**Tables:**
- `report_reviews`: one row per laboratory version.
  - State, routing, QA and physician actors, current or released personalised file, release and revocation evidence.
  - A trigger freezes identity and release evidence; terminal states are final; no delete.
  - At most one released row per sample.
- `report_review_events`: append-only history; notes are AES-GCM encrypted.
- `report_personalised_files`: versioned and trigger-frozen; a clean scan is mandatory.

**Changed tables and roles:**
- `report_upload_sessions`: new `purpose`, `source_report_id` and `confirmations` columns.
- `email_outbox` kind: new `report_ready`.
- Seven permissions and four roles; `production-roles.sql` grants extended.

## 5. Email `report_ready`

- **Subjects:** "Your TRACED Report Is Ready" / "تقرير ترايسد الخاص بك جاهز".
- **Contents:** TRACED MENA logo, Order ID, a "View My Reports" link (sign-in required), the existing support footer.
- **Not included:** no attachment, findings, levels, scores, answers, consent choices or patient name.
- **Delivery:** sent only after a release, once per released file, with retries through the existing outbox.

## 6. Tests

**Backend** (`server/test/report-release.test.ts`, 10 tests, synthetic): passed 10/10 on the first run.

They cover:
- routing rules;
- the production refusal;
- the full adult path;
- the minor/physician path;
- the toxic and missing-flag paths;
- quarantined and inconclusive files;
- correction and replacement;
- versioned personalisation, release replacement and revocation;
- DB immutability;
- customer isolation;
- the laboratory, collection staff and admin restrictions;
- partner branch isolation, separate download permission and MFA;
- email idempotency and content;
- audit without names;
- encrypted notes;
- the switch off.

**Full backend suite:** first run 417/418. The one failure was real: in `authz-matrix`, the new admin routes answered 404 (feature off) before authentication. The feature check was moved inside each handler, after authentication and authorisation, and the affected suites then passed. A later run failed only the portal page-count test (108 → 116 pages, expected); count updated. Final full run: **418/418** (41 files).

**Local browser check** (throwaway stack on :8795, synthetic data, stopped afterwards):
- My Reports in English and Arabic: three stages shown, View and Download, part assembly with SHA-256, `no-store`, an unknown id returns 404, the blocked-tab fallback link appears.
- Physician queue and record, and physician approval through the form.
- Partner released-reports page.

**Defects found in the browser check and fixed:**
- page path map and access table missing the new pages (broken "Open" link);
- report-only partner accounts shown the Dashboard and Scan menu items;
- the minor's consultation label.

**Not covered by a dedicated test:**
- Release refusal after a required consent withdrawal. The code path reuses the Milestone 4 `consentState` check, which is tested for laboratory processing.
- Personalisation and release through the browser forms. Covered by the API tests and the pilot journey only.

## 6a. Pilot deployment (30 Nov)

- Backend `traced-api:462c92a`; migration 0022 on `traced_preview` only; `vm_36` switch on.
- Website `dpl_HLcmgy2MUYt6XkeK5SU6tmCfBUd2`; gate verified.
- Journeys: `vm_13` 167/167 on the re-run. The first run was 161/167 because of a journey bug: an authenticator step was reused, and the app correctly refused it. `vm_28` 21/21.
- Note: a release attempt that is refused for unmet conditions still uses up that authenticator code (replay protection), so the user waits for the next code.
- Manual live check on www not yet done (needs the owner's pilot password).

## 7. Open decisions and approvals (unchanged requirements)

**Clinical release policy, needed before any real report:**
- whether every report needs local personalisation;
- the physician roster;
- consultation wording and booking contact;
- the turnaround time.

**C4 amendment:** delivery in TRACED My Reports, and authorised Partner report access (consent pack conflict K12).

**Cover template:** the final MENA cover template and the Arabic summary process need Medical Director approval. Only "LBM-TRC-RPT-COV v1.0" is accepted for now.

**Storage and delivery:**
- Production report storage (Oracle bucket and IAM) is unchanged: it still needs owner approval.
- Real-patient release stays disabled: the switch is refused in production.
