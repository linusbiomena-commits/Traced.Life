# TRACED MENA: production laboratory report storage, review and release (PROPOSAL, 9 Dec 2026)

Owner request "Secure Laboratory Report Storage and Release" (Option 1). **Status: proposal for approval. Nothing below has
been created, no permission has been changed, and real report upload stays switched off** until the owner approves
sections 3–5 and the decisions in section 9.

## 1. What already exists (reused, not rebuilt)

The complete report workflow was built and tested on the restricted pilot (synthetic reports, Milestones 4–6), with
`vm_13` live checks covering report upload → virus scan → QA → physician review → release → customer download.

| Area | Existing implementation | Production today |
|---|---|---|
| Laboratory upload | Lab portal "Upload report" after **analysis complete** (`analysis_completed`/`report_available`); chunked upload (encrypted chunks); kit confirmation by second Kit QR scan or Kit ID (K4); one file per version, never overwritten | **Off** (`reports` config is pilot-only) |
| PDF validation | Real PDF structure parsed in an isolated worker (`pdf-inspect.worker.mjs`): rejects JavaScript, launch actions, embedded files, encryption, malformed files; size limit; SHA-256 of the plaintext; name-matching is never proof (B7) | Off |
| Malware scan | ClamAV (`clamav.ts`); files stay **quarantined** until scanned clean; release requires `scan_status = clean` | ClamAV **stopped** on the production server (7 Dec, `vm_75 clamav-stop`) |
| Storage | `ReportStore`: AES-256-GCM per file (key from `DATA_ENCRYPTION_KEY`, bound to report id + version + SHA-256), on the server disk; object names are random ids, no personal data | Refused in production (decision B11) |
| Review | Report Reviewer queue; secure in-portal PDF viewing; verifies Order (Tracking) ID, Kit ID, laboratory LIS/Sample ID; QA approve; **require correction** (lab re-uploads a new version); refer to physician (automatic for under-18 and high toxic results); physician decision; reassignment; revoke | Off (`PILOT_REPORT_RELEASE` pilot-only) |
| Personalisation | LinusBio MENA uploads the customer-facing **personalised** PDF (cover/explanations) for each approved lab report | Off |
| Release | Two different people (QA approver ≠ releaser), fresh authenticator code, every condition re-checked under lock; order → "report available" | Off |
| Customer delivery | "My Reports" EN/AR: view and download own released report (self + dependants on the account), authenticated, streamed in parts, every view/download audited; no public URLs; `report_ready` e-mail through Resend with **no attachment**, link to sign in | Off |
| History & audit | Versions kept (`superseded`/`revoked`), immutable columns enforced by triggers, hash-chained audit for upload, scan, view, QA, physician, release, revoke, download | Ready |
| Isolation | Lab sees only kits dispatched to its own laboratory (K1); collection staff, MENA inventory and ordinary admins have no report-content permission; partner access to report files is off (D5) | Ready |

## 2. Gap analysis (what must change for production)

| # | Gap | Change |
|---|---|---|
| G1 | Finished reports can only be stored on the server disk (pilot) | New storage driver `oci_object_storage` behind the existing `ReportStore` interface (`putReport`, `getReport`, `removeReport`). Files stay **AES-256-GCM encrypted by TRACED before upload** (bucket encryption is a second layer). Upload chunks stay transient on the server (encrypted, deleted after assembly). |
| G2 | Production config refuses reports and release | New production switches `REPORTS_ENABLED` + `REPORT_BUCKET`, refused unless the driver is object storage; pilot switches stay pilot-only. Release policy fixed to **two-person** in production (the synthetic single-reviewer policy stays refused). |
| G3 | Database allows only `pilot_local` | Migration **0042** (additive): allow `storage_driver = 'oci_object_storage'` on `report_files` and `report_personalised_files`. No data change. |
| G4 | Virus scanner stopped in production | Re-enable ClamAV on the production server (no cost; ~1 GB RAM; memory checked first, `vm_50` settings that prevented the earlier out-of-memory). |
| G5 | Server identity cannot reach a report bucket | One bucket-scoped permission for the existing server identity (section 5). |
| G6 | Report-ready and status e-mails off (`CUSTOMER_STATUS_EMAILS`) | Enable after the owner approves the EN/AR wording (existing templates; no attachment, sign-in link only). |
| G7 | Storage failure handling for a remote store | Upload is confirmed only after the object is written and read back (size + SHA-256); on failure nothing is recorded as uploaded and the lab sees a retry message; downloads fail closed. |
| G8 | Backups | Reports leave the database backups (they never were in them); bucket versioning + Jeddah replica (section 4). |

## 3. Proposed Oracle Cloud configuration (verified 9 Dec 2026)

| Item | Proposal |
|---|---|
| Tenancy / compartment | Existing tenancy, compartment `TRACED` |
| Region | **Saudi Arabia Central (Riyadh), `me-riyadh-1`** (same region as the server and database) |
| Bucket | `traced-production-reports`, Standard tier |
| Public access | `NoPublicAccess`; no pre-authenticated requests are ever created |
| Encryption at rest | Bucket encrypted with the existing customer-managed key `traced-master-key` in `traced-vault` (same as the backup buckets) **plus** TRACED's own AES-256-GCM per file |
| Encryption in transit | HTTPS only (Object Storage API); browsers only ever talk to the TRACED API |
| Object names | `lab/<random report uuid>/v<n>` and `personalised/<random uuid>/v<n>`: no names, Kit IDs, Order IDs or other personal data |
| Versioning | **Enabled** (an accidental overwrite or delete keeps the previous object version) |
| Retention | Retention rule **10 years** (Privacy Notice v1.1 §7: "reports: ten years from the report date"), created **unlocked** first; locking it is a separate owner decision (a locked rule can never be shortened) |
| Backup copy | Replication to a second private bucket `traced-production-reports-jed` in **Saudi Arabia West (Jeddah), `me-jeddah-1`**: data stays in Saudi Arabia; protects against loss of the Riyadh region |
| Application authentication | Existing **instance principal** (dynamic group `TRACED-Instances`): no API keys, passwords or tokens in code or config |
| Monitoring | Object Storage metrics + existing TRACED storage page (`/lab-reports/storage`) |

### Estimated monthly cost (Oracle list prices, USD, read from oracle.com/cloud/price-list on 9 Dec 2026)

Prices: Object Storage Standard **$0.0255 per GB-month**; requests **$0.0034 per 10,000**; outbound data transfer from
the Middle East **first 10 TB/month free**; software-protected Vault keys **free** (HSM keys: first 20 key versions free).
Paid accounts include 10 GB Standard Object Storage and 50,000 requests per month free (Oracle Always Free page).

Assumption: one lab PDF + one personalised PDF ≈ 4 MB per order, ×1.5 for corrections/versions ≈ **6 MB per order**.

| Volume | Stored after 1 year | Riyadh bucket | + Jeddah replica | Requests | Total / month (end of year 1) |
|---|---|---|---|---|---|
| 100 orders / month | ~7 GB | $0 (within 10 GB free) | ~$0.18 | ~$0 | **< $1** |
| 1,000 orders / month | ~72 GB | ~$1.84 | ~$1.84 | < $0.05 | **≈ $3.70** |
| 5,000 orders / month | ~360 GB | ~$9.18 | ~$9.18 | < $0.25 | **≈ $18.60** |

Storage grows over the 10-year retention (1,000 orders/month for 10 years ≈ 720 GB ≈ $37/month for both copies).
Replication between Saudi regions is billed as storage in the second bucket; the exact inter-region transfer charge for
Middle East regions was not shown on the price list and will be confirmed on the first monthly usage report (expected
to stay within the free outbound allowance at these volumes). The existing `traced-vault` key is reused: no new key cost.

## 4. Backup, recovery and deletion

- **Riyadh bucket**: versioning on; retention rule 10 years (unlocked until approved).
- **Jeddah replica**: continuous replication; restore = copy objects back (documented runbook + quarterly restore test).
- **Database** (report metadata, review decisions, audit): existing encrypted nightly backups with restore tests.
- **Restore test before go-live**: synthetic report uploaded → object deleted in Riyadh → restored from version / Jeddah
  → SHA-256 and decryption verified → downloaded by the customer account.
- **Deletion after 10 years**: a reviewed deletion job (no automatic lifecycle delete until the owner approves the
  procedure); revoked/superseded versions are kept for the same period (clinical record history).

## 5. Security and IAM (least privilege)

New statements in the existing `TRACED-Workload-Policy` (server identity only):

```
Allow dynamic-group TRACED-Instances to manage objects in compartment TRACED where all {target.bucket.name = 'traced-production-reports', any {request.permission = 'OBJECT_CREATE', request.permission = 'OBJECT_READ', request.permission = 'OBJECT_INSPECT'}}
Allow dynamic-group TRACED-Instances to read buckets in compartment TRACED where target.bucket.name = 'traced-production-reports'
```

- The server can **create and read** report objects only: **no overwrite or delete** (versions are new objects; revocation
  is a database state). Deletion after retention is an operator action, not an application right.
- Replication: `Allow service objectstorage-me-riyadh-1 to manage object-family in compartment TRACED` already exists in
  `TRACED-Services-Policy`; one extra statement for the Jeddah region's service if Oracle requires it for the replica.
- No users, API keys, auth tokens, customer secret keys or pre-authenticated requests are created.
- Application permissions unchanged: `report.upload` (lab operator, own laboratory only), `report.read_content`,
  `report.review`, `report.personalise`, `report.release` (reviewers), `report.physician_review` (physicians); collection
  staff, MENA inventory and ordinary admins cannot open report contents.

## 6. Database changes

- Migration **0042** (additive): `storage_driver` may also be `'oci_object_storage'` on `report_files` and
  `report_personalised_files`. Existing immutability triggers unchanged. Nothing else.

## 7. Interfaces (existing, switched on)

- **Laboratory portal**: kit → receipt → LIS / laboratory Sample ID → analysis started → analysis completed → **Upload report**
  (PDF, size shown, second Kit QR scan / Kit ID confirmation) → status "Received, being checked" → corrections requested
  by MENA appear on the kit.
- **Report Reviewer (Admin → Report review)**: queue with filters; record page with Tracking ID, Kit ID, LIS ID; secure
  PDF viewer; approve / require correction (comment) / refer to physician / personalised upload / release (second
  person, authenticator code); version history.
- **Customer (My Reports, EN/AR)**: stage timeline; "Results available" after release; view and download own report.
- EN and AR screenshots of all three will be in the implementation report (taken on synthetic data).

## 8. Implementation and deployment plan (after approval)

1. Code: object storage driver + config + migration 0042 + failure handling; tests for every item in the owner's list
   (synthetic PDFs, incl. invalid/malicious PDFs, wrong lab, wrong customer, storage outage simulation); EN/AR screenshots.
2. Oracle (owner-approved, one script, logged): bucket + versioning + retention (unlocked) + Jeddah bucket + replication
   + IAM statements; read-back of the configuration.
3. Production server: ClamAV back on (memory check), backup + restore test, `vm_02` (migration 0042), `vm_74 ref`.
4. Go-live verification with **synthetic** reports only, on a synthetic order: upload → scan → QA → correction → re-upload
   → personalise → release by a second reviewer → customer e-mail → customer view/download → unauthorised access refused
   → restore from version/Jeddah. Synthetic records then revoked (history kept, never shown to customers).
5. Only then: owner's go-ahead to accept real laboratory reports. Coordinated deploy windows with the other TRACED sessions.

## 9. Decisions needed from the owner

1. **Approve the Oracle configuration and cost** in sections 3–5 (bucket, versioning, unlocked 10-year retention,
   Jeddah replica, the two IAM statements).
2. **Customer-facing PDF**: keep the existing step where LinusBio MENA uploads a **personalised** report for the
   customer (cover template still awaiting the Medical Director), or release the **laboratory PDF itself** to the
   customer for now?
3. **Second reviewer**: production release needs two different people (QA approver ≠ releaser). Production has one
   Report Reviewer account today; name a second person with the release role.
4. **Physician review**: under-18 orders and high toxic results are routed to a physician before release. Name the
   physician reviewer account(s), or confirm such orders wait.
5. **E-mail wording**: approve the EN/AR "your results are available" e-mail (no attachment, sign-in link only).
6. **Retention lock**: keep the 10-year rule unlocked for now (recommended until the clinical retention is confirmed by
   the Medical Director/DPO), or lock it.
