# TRACED MENA operations runbook (30 Nov 2026)

Usable without the conversation history. Commands run from the repository root in Git Bash unless noted.

## 1. Architecture

```
Browser ──HTTPS──> Vercel (www.tracedmena.life)
                    ├─ static public site + portal shells (dist/)
                    ├─ middleware.ts: pilot gate (signed cookie), /api/v1 rewrite + proxy secret
                    └─> HTTPS api.tracedmena.life ──> Oracle Cloud Riyadh, VM traced-app-1 (A1, 1 OCPU / ~4 GB, 50 GB disk)
                                                      ├─ Caddy (TLS; forwards /api/v1 only with the proxy secret; blocks /internal)
                                                      ├─ traced-api (Hono/TypeScript, Node 22) ── private network ──> traced-postgres (PostgreSQL 18)
                                                      │     databases: traced (production, clean) · traced_preview (synthetic pilot)
                                                      ├─ traced-clamav (virus scan; own egress network for signature updates)
                                                      ├─ /var/lib/traced/reports (AES-256-GCM encrypted pilot report files)
                                                      └─ timers: outbox 5 min, health 5 min, nightly backup, daily audit checkpoint, checkpoint upload 15 min
Oracle Vault (secrets) · Object Storage traced-db-backups (35-day lifecycle) · traced-audit-checkpoints (400 days, unlocked)
Resend (transactional e-mail, sender TRACED <info@tracedmena.life>) · 7 monitoring alarms → topic traced-ops-alerts
```

- **Management:** only through OCI Run Command (`deploy/oci/vmrun.sh vm/<script> …`). There is no SSH and no inbound management port.
- **Data residency:** database, backups, report files and audit evidence stay in Riyadh (me-riyadh-1). E-mail content passes through Resend (US); see the privacy review.

## 2. Portals and roles (enforced on the server; the UI only mirrors)

| Role | Portal | Can | Cannot |
|---|---|---|---|
| Customer | `/traced/account/` | Own orders and dependents, consent, questionnaire, progress, Part D, My Reports (released only) | Other customers' data |
| Collection staff | `/traced/staff/` | Identifiers, initials, age, gender, completion indicators, identity and guardian checks, payment status, collection, custody, report availability flag | Consent choices, signatures, answers, confidential residence, reports |
| Home-visit coordinator | `/traced/staff/` | Minimum customer contact data for visits at assigned branches | Answers, consent details, reports |
| Partner report viewer / downloader | `/traced/staff/reports/` (MFA) | Released final reports of assigned branches (view; download only with the downloader role) | Unreleased reports, other branches |
| Laboratory operator | `/traced/lab/` (MFA) | Identifiers, initials, age, gender, authorised questionnaire answers and residence (synthetic pilot), custody, LIS ID, coded PDF upload | Consent information, name, birth data, contacts, address, guardian data, personalised reports |
| Report reviewer | `/traced/admin/report-review/` (MFA) | QA review, personalised upload, release, revoke (fresh code) | Other admin areas |
| Physician reviewer | same (MFA) | Physician review, correction requests | QA approval, release |
| Admin | `/traced/admin/` (MFA) | Registrations, samples, kits, staff, branches, report status metadata | Report content, super-admin actions |
| Super admin | `/traced/admin/` (MFA) | Everything administrative incl. role grants (report roles), revocations, exports (fresh code) | — |
| Auditor | `/traced/admin/` (MFA) | Audit log, statistics, operational CSV | Personal data |

**Detail:**
- Rules: `docs/phase-9/milestone-4.md` and `docs/phase-9/milestone-5.md`.
- Observed matrix: `docs/security/permission-matrix.md`.
- Route sweep: `server/test/authz-matrix.test.ts` (11 roles).

## 3. Identifiers (see `docs/phase-9/identifier-architecture.md`)

| Identifier | Format | Source |
|---|---|---|
| Permanent Kit ID | `TRC-SA-00001` | Generated before distribution; the same opaque permanent kit QR is used by admin, partner and laboratory |
| Customer ID | `CUS-SA-00001` | Issued at e-mail verification |
| Order ID | `TRC-SA-MM/YY-XXXXX` | Existing tracking engine, Riyadh monthly sequence |
| External Partner ID | — | Entered by partner staff; never generated |
| External Laboratory LIS ID | — | Entered by laboratory staff; never generated |

## 4. Customer journey and workflows

**Customer:** sign-up → e-mail verification (Customer ID) → order wizard. The wizard steps:
1. Privacy Notice;
2. patient;
3. details;
4. contact;
5. collection method;
6. consent and signature;
7. required questionnaire;
8. current residence;
9. optional lifestyle questionnaire;
10. review;
11. confirmation (Order ID + e-mail).

**Collection** (`docs/phase-9/milestone-4.md`):
- **Wareed branch:** kit QR link, identity check (blind match, 3 attempts), guardian check, area of collection, payment status, collection, packaging, dispatch with courier and tracking number.
- **Wareed home:** mobile mandatory; coordinator schedules and assigns staff; then as at the branch.
- **Home kit:** adults only; admin assigns, prepares and dispatches; customer confirms receipt, declares the collection and records the return method (Wareed drop-off, DHL, Aramex); branch receipt. Recorded as customer-declared, never staff-verified.

**Laboratory:** receipt (kit QR, condition), LIS ID, questionnaire view, analysis, completed, coded PDF upload.

**Report** (`docs/phase-9/milestone-5.md`): QA → physician (under 18, or laboratory flag yes or missing) → personalised final PDF → release (fresh code) → My Reports + one report-ready e-mail → partner viewing. Revoke and replace keep the history.

## 5. Deployment procedure (restricted pilot)

**Prerequisites:**
- The owner signs in to Oracle in a terminal tab: `& "C:\Users\muzza\oci-cli-venv\Scripts\oci.exe" session authenticate --region me-riyadh-1 --profile-name TRACED`. The session lasts about 1 hour.
- Get the Vault OCID with `source deploy/oci/lib.sh; vault_id`.

**Steps:**
1. Local: `npm run typecheck`, `npm test`, `npm run test:e2e`, `npm run check:portal`. Run `npm test` and `test:e2e` one after the other, never together.
2. Restore the regenerated screenshots, scan for secrets, commit, push `feature/traced-portal`:
   `git checkout -- docs/phase-4/screenshots docs/phase-5/screenshots docs/phase-6/screenshots docs/phase-7/screenshots`
3. Back up: `deploy/oci/vmrun.sh vm/vm_22_preview_backup.sh`.
4. Migrate the PILOT database only: `deploy/oci/vmrun.sh vm/vm_02_migrate.sh <vault> <commit> traced_preview`. **Never omit `traced_preview`: the default is production.**
5. Switch the image: `deploy/oci/vmrun.sh vm/vm_23_preview_set_ref.sh <commit>`.
6. Pilot switches if new: `vm_29` (reports + ClamAV), `vm_34` (branch directory), `vm_35` (consent pack), `vm_36` (report release).
7. Upload `deploy/oci/e2e/preview-journey.mjs` and `phase9-registration-journey.mjs` to `ops/` in `traced-db-backups`. Then run `vmrun.sh vm/vm_13_e2e.sh <vault>` and `vmrun.sh vm/vm_28_phase9_journey.sh <vault>`.
8. Website: `vercel deploy --prod --scope linus-bio-mena --yes` from the clean checkout. Do not pipe it to `tail`.
9. Gate check with curl, unauthenticated:
   - new portal pages → 303;
   - `/portal/js/*` and `/api/v1/*` → 401;
   - `/ar/traced/` → 200.
10. Resources: `vmrun.sh vm/vm_31_report_metrics.sh`. Production untouched: `vmrun.sh vm/vm_20_prod_db_inspect.sh` (read-only).

## 6. Rollback

**Backend:** `vmrun.sh vm/vm_23_preview_set_ref.sh <previous>`.
- Current `462c92a`; previous `67caff3`.
- Migrations are additive and forward-only. `67caff3` runs on a 0022 schema: it ignores the new tables and the unknown `PILOT_REPORT_RELEASE` variable.
- Never roll back below `3cb8f7c` once birth-month records exist.

**Website:** promote the previous Vercel deployment.
- Current `dpl_HLcmgy2MUYt6XkeK5SU6tmCfBUd2`; previous `dpl_GKGFnKwDiJ9WRZiVh7bQHXYe2po9`.

**Switch off a pilot feature:** remove its line from `/usr/local/sbin/traced-api-env` on the VM, then restart `traced-api.service`. Scripted equivalents exist for each switch.

**Database:** restore only into a NEW database; never overwrite `traced` or `traced_preview` without a separate decision.

## 7. Backup and recovery

| Item | Mechanism | Retention | Last verified |
|---|---|---|---|
| Production DB `traced` | Nightly encrypted `pg_dump` (GPG) to `traced-db-backups/db/` (timer ~22:30 UTC) | 35 days (bucket lifecycle) | 30 Nov 2026: backup now + restore into a temporary database. **34/34 tables match, audit chain intact.** Run time 212 s end to end (incl. Run Command overhead) |
| Pilot DB `traced_preview` | Manual `vm_22` before each deploy | 35 days | `traced_preview-20261130T181239Z` (59 entries, sha256 ce5474e1…) |
| Pilot report files | `vm_30`: archive of encrypted files to `reports/preview/`, download and verify every row | 35 days | 30 Nov 2026: 12/12 laboratory files restored and verified (239 s). Personalised files added to the check in M6 (F1); next run checks them too |
| Audit checkpoints | Signed daily checkpoint, uploaded every 15 min | 400 days (unlocked) | Audit chain intact (`vm_20`) |
| Secrets | Oracle Vault; fetched at each API start | Vault-managed | API started normally after each deploy |

**Recovery point:**
- Production: up to 24 h (nightly dump).
- Pilot: since the last manual backup.
- **There is no point-in-time recovery.**

**Recovery procedure:**
1. Download the dump.
2. Decrypt it (key in Vault).
3. Restore it into a new database (`traced-restore-check` shows the steps).
4. Verify table counts and the audit chain.
5. Point the API to it only with a decision.
6. Report files: extract the archive into a new folder and run `node --import tsx server/src/cli/verify-report-store.ts --dir <folder>`.

**Open risks:**
- Single server and region.
- Pilot DB not on the nightly timer.
- Checkpoint retention not locked.

## 8. Monitoring

- 7 OCI alarms to topic `traced-ops-alerts`. The e-mail subscription was last recorded PENDING: the owner must confirm it.
- A health timer every 5 min.
- Admin e-mail monitor (`/traced/admin/emails/`).
- Audit integrity page.
- The API logs JSON without personal data.

## 9. Cost and capacity

**Cost:**
- Oracle: within Always Free limits (A1 1 OCPU / 4 GB, 50 GB block, Object Storage under 20 GB). Budget alert `TRACED-monthly` EUR 23.25.
- Vercel and Resend: current plans.
- No new paid resource was created in Milestones 1–6.

**Measured on the live pilot (30 Nov, `vm_31`, during a scan):**
- **Memory:** 1.85 GB of 3.9 GB used. ClamAV ~960 MiB of a 1.5 GiB limit, API ~145 MiB, PostgreSQL ~88 MiB.
- **Disk:** 22% of 48 GB.
- **API health:** p50 72 ms (max 140).
- **PostgreSQL:** 97 ms (max 171).
- **Per synthetic report:** PDF inspect ~0.6 s plus scan ~0.7 s.

**Local load test** (`docs/performance/results.md`, 12,000 registrations, 240,000 audit rows; local machine, not the server):
- every request path, sequential and 10 concurrent, no non-OK responses;
- typical p95 under 250 ms.

**Realistic capacity on the current VM:** a few hundred orders per day and a small number of concurrent staff users.
- ClamAV memory is the main constraint.
- Report scans are serialised on 1 OCPU.
- This is an estimate from the measurements above, not a stress test. No uncontrolled load was run on the live server.
