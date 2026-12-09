# TRACED MENA — Secure Laboratory Report Storage and Release: final report

Date: 9 December 2026 · Owner approvals: proposal `a7cd6a9` ("Approve as proposed"), "Riyadh now, Jeddah later", "Yes, deploy it".
Live: API `traced-api:f61637d` (scripts `52b807e`), migration 0042, production reports **on**. Website text changes in `f05c537`.

## 1. Gap analysis (what existed, what was added)

| Area | Before | Now |
|---|---|---|
| Lab upload, PDF checks (structure, size ≤25 MB, scripts/forms/attachments/password refused, identity text, checksum, Kit ID confirmation, duplicate/replace reason) | Built, pilot only | Unchanged, now on in production |
| Virus scan (ClamAV) | Stopped in production on 7 Dec | Running, verified (clean file OK, EICAR test string FOUND) |
| File storage | Encrypted files on the server disk (pilot only) | Private Oracle bucket; files encrypted by TRACED (AES-256-GCM) **and** by Oracle with `traced-master-key` |
| Review: QA, physician referral, corrections, personalisation, version history, revoke | Built, pilot only | Unchanged, now on in production |
| Release | Pilot switch | Production: always two people (QA approver cannot release) |
| Customer: Results Available, My Reports (self + dependants), view/download in parts, EN/AR | Built, pilot only | Now on in production |
| Report-ready email | Built: no attachment, link to My Reports only | On; wording still to be approved (section 12) |
| Lab "Mark report available" | Shown but refused when release was on | No longer shown; upload is the only path |
| Staff pages | Said "restricted pilot, synthetic only" | Production wording (EN/AR) |

New code: `server/src/modules/reports/object-store.ts`; changes in `storage.ts`, `reports.service.ts`, `review.service.ts`, `config.ts`, `custody.service.ts`.

## 2. Storage configuration (created 9 Dec 2026, `deploy/oci/create-report-bucket.sh`)

| Setting | Value |
|---|---|
| Bucket | `traced-production-reports`, me-riyadh-1 |
| Tier / access | Standard · NoPublicAccess · no pre-authenticated (public) links · HTTPS only (Oracle endpoint) |
| Encryption | Oracle: customer-managed `traced-master-key` (traced-vault). TRACED: AES-256-GCM before upload, key from `DATA_ENCRYPTION_KEY` |
| Retention | Rule `keep-10-years-unlocked`: 10 years from each upload, **not locked** (Privacy Notice v1.1 §7: reports 10 years from the report date) |
| Versioning | **Suspended** — change from the proposal: Oracle refuses a retention rule while versioning is enabled. While the rule stands nobody can overwrite or delete a report, and the app always writes each version as a new object |
| Object names | `reports/<random-uuid>/v<n>.trc` — no names, Kit IDs, Order IDs or other personal data |
| Jeddah replica | **Not created** — me-jeddah-1 is not subscribed for this Oracle account (owner: "Jeddah later"). Re-running `create-report-bucket.sh apply` after subscribing creates `traced-production-reports-jed` + replication; existing reports are then copied |
| Upload parts | Encrypted, temporary, on the server (`/var/lib/traced/reports/production`), deleted as soon as read |

## 3. Cost (Oracle price list read 9 Dec 2026)

Standard storage $0.0255/GB-month; requests $0.0034 per 10,000; Middle East outbound first 10 TB/month free; software Vault key free.
Same assumption as the proposal (≈6 MB per order incl. personalised versions and corrections; 10 GB free). Without the Jeddah replica, after the first year: **100 orders/month ≈ $0** (≈7 GB, within the free 10 GB), **1,000 ≈ $1.84/month** (≈72 GB), **5,000 ≈ $9.20/month** (≈360 GB). The replica, when added, adds about the same again (proposal totals: < $1, ≈ $3.70, ≈ $18.60). Storage keeps growing over the 10-year retention (1,000 orders/month for 10 years ≈ 720 GB ≈ $18/month for the Riyadh copy). The scanner runs on the existing server (no new cost; ≈1 GB memory, 1.8 GB still free).

## 4. IAM (least privilege, workload identity)

The server signs in as itself (instance principal, dynamic group `TRACED-Instances`): no keys, passwords or tokens in code or configuration. Two statements added to `TRACED-Workload-Policy` (now 9):

```
Allow dynamic-group TRACED-Instances to manage objects in compartment TRACED where all {target.bucket.name = 'traced-production-reports', any {request.permission = 'OBJECT_CREATE', request.permission = 'OBJECT_READ', request.permission = 'OBJECT_INSPECT'}}
Allow dynamic-group TRACED-Instances to read buckets in compartment TRACED where target.bucket.name = 'traced-production-reports'
```
No delete or overwrite permission. Verified from inside the API container (lookup of a non-existent object returns "absent"; nothing written).

## 5. Database changes

Migration `0042_report_object_storage.sql` (additive): `storage_driver` may also be `oci_object_storage` on `report_files` and `report_personalised_files`. No data changed; the immutability triggers are unchanged. Applied in production after a backup and restore check (`db/traced-20261209T085807Z.dump.gpg`, 71 tables matched).

## 6. Interfaces (screenshots: `docs/reports/production-report-storage-screenshots/`, EN and AR, synthetic data on a local throwaway database)

- **Laboratory** (`01-lab-upload-*`): after Analysis completed, scan the kit or type the Kit ID, then "Upload the completed report (PDF)": confirm the Kit ID from the physical label, laboratory test ID, report date, the two laboratory declarations, PDF. The lab sees age, gender and initials only.
- **LinusBio MENA reviewer** (`02-review-queue-*`, `03-review-ready-for-release-*`, `04-review-released-history-*`): queue with counts and filters; record with identifiers, coded lab report, routing, review steps, physician referral, personalisation, release summary, return for correction, reassign, revoke, version history and review history.
- **Customer** (`05-customer-my-reports-*`): My Reports with Results Available, issue date, version, View report and Download PDF; own and dependants' reports only.

## 7. Workflow and controls

Lab upload → checks + virus scan → stored (encrypted, never overwritten) → QA review (Kit ID re-confirmed) → physician if required → personalised final report uploaded (scanned again) → release by a **second** authorised person with a fresh code or password confirmation → sample becomes Report available → one email with a sign-in link (no attachment, no results) → customer views/downloads in parts. Correction = new laboratory version; earlier reviews are marked replaced, history kept. Storage outage: the uploader is told nothing was saved; nothing is recorded; reads fail closed. Collection staff, MENA inventory, laboratory and ordinary admins cannot open report contents. Every upload, rejection, review step, opening, download and release is in the audit log, without names.

## 8. Regression results

Full suite **624/624 passed** (68 files), plus the new `report-object-storage.test.ts` (5 tests: production configuration rules; full lab → QA → personalisation → two-person release → My Reports on the bucket backend with encrypted objects and no personal data in names; storage outage; no overwrite + tamper detection; staff without access refused). Registration, questionnaires, consent pack, Privacy Notice, 101 Wareed branches, kit receipt/linking, pickup, shipment, Kit IDs/Tracking IDs/QR codes, custody and two-step suites all pass. Production verification (`vm_74 verify`): 0 failures.

## 9. Backup and recovery

- Report files: 10-year retention rule (no delete/overwrite), Oracle durability within Riyadh; Jeddah copy once the region is added.
- Database (report records, review history, audit): existing encrypted nightly backups with restore check (vm_05).
- Recovery check: `verifyReportStore` reads every stored file back, decrypts it and checks its SHA-256 (tested, incl. a tampered file).
- Key: losing `traced-prod-data-encryption-key` (Vault) makes the files unreadable — it is in Vault and must never be rotated without re-encryption.

## 10. Deployment record and rollback

Done 9 Dec 2026 in a coordinated window: vm_05 backup ✓ → vm_02 migration 0042 ✓ → vm_74 `f61637d ref` ✓ → vm_82 `enable` ✓ (generator installed, ClamAV verified, REPORTS=on) → vm_74 verify 0 failures.
Rollback: `vmrun.sh vm/vm_82_reports.sh disable` (reports off, scanner stopped, stored files kept), then `vm_74 b4ff827 ref` if needed. Migration 0042 is additive and needs no rollback.

## 11. Live verification

Server-side checks done (bucket reachable from the API with its own identity, scanner, settings, health). The end-to-end synthetic upload needs the owner: there is one report reviewer account, so two-person release cannot complete until a second reviewer exists. A one-page synthetic PDF (no patient data) was provided for the lab upload check. Production has one sample already marked "report available" (before this release); any report uploaded to it stays invisible to the customer until released.

## 12. Remaining approvals

1. Second reviewer (release role) — name/e-mail, so two-person release can work.
2. Physician reviewer account.
3. EN/AR wording of the "results available" email.
4. Jeddah: subscribe me-jeddah-1 (irreversible account change), then re-run `create-report-bucket.sh apply`.
5. Locking the retention rule (irreversible) — currently unlocked by design.
6. Final go-ahead for real patient reports, after the synthetic end-to-end check.
