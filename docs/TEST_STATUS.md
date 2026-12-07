# TRACED: Test Status

Last updated: **2026-12-01**, five-identifier correction + P0 registration fix verified locally (pilot still K3).

**Final UAT (28 Nov, real browser on www.tracedmena.life, all six roles):** passed; details, observations and not-tested items in `docs/deploy/final-user-acceptance-report.md`. Deployed journey `vm_13`: 61/61. Phase 8D (28 Nov): production DB read-only inspection passed (`vm_20`); physical devices still **not tested**.

| Check | Command | Result |
|---|---|---|
| Wareed branch network, migration 0038 (local, 8 Dec, NOT deployed) | `npm run typecheck` / `npx vitest run` / `npx playwright test` | typecheck clean; backend **577 / 577** (62 files; new `wareed-network.test.ts` 8 tests); browser **42 / 42** after one fix: the first full run had 41/42, `staff.spec` still expected the old "Collection branch" dropdown (replaced by the working-branch panel; spec updated, staff spec 7/7, portal + Wareed specs 14/14). Earlier backend run 569/577 before fixes: customer branch ordering, a new branch now needing authorisation, cross-branch expectations |
| TypeScript | `npm run typecheck` | clean |
| MENA central inventory (1 Dec, Account 2, migration 0025) | local + `vm_13` / `vm_28` / `vm_30` | backend **460/460**; browser **33/33** (final full run; earlier: first full run 32/33 — outdated timeline label fixed; one spec rerun hit the known flaky lab camera decode, next rerun 4/4); live **203/203** and **21/21** first runs on `traced-api:50fa173`; report store **35/35** |
| Live UAT seed (1 Dec 11:13, Account 2) | `vm_38` + `vm_45` | **124 / 124 OK**; 13 synthetic accounts, scenarios A, A2, B, C1, C2, D, E with five identifiers, 0 quarantined |
| Deployed journeys after K4 + 0024 (1 Dec, Account 2) | `vm_13` / `vm_28` / `vm_30` | **184 / 184** and **21 / 21** on `traced-api:38bceb4` (first runs); report store **27 / 27**; local `npm test` 446/446, e2e 33/33 |
| Five identifiers + P0 (local, 1 Dec) | `npm run typecheck` / `npm test` / `npm run test:e2e` / UAT seed dry run | typecheck clean; **445 / 445** (46 files; new `five-identifiers.test.ts` incl. migration-0024 test on a 0023 database, `registration-p0.test.ts` 14 scenarios); browser **33 / 33** in one full run. Initial runs: 62 backend failures (kit-less collection, `sampleId` expectations) → tests rewritten to the D10 flow; then 3 failures: portal page count (112, label pages removed), and 2 load/timing flakes (passed in isolation); then `decisions.test` (expected code now `PATIENT_DETAILS_DIFFER`) and a pre-existing parallel role-setup race in the test harness (fixed with a cluster-wide lock, 3× parallel runs green). Browser initial: 4 failures — export column rename (fixed) and 3 flakes (page-load timeouts, camera decode) that passed on rerun. UAT seed (fresh throwaway database): **124 OK / 0 failed**, scenarios A, A2, B, C1, C2, D, E; Scenario D then **released by `uat-reviewer`** with password via reset link + authenticator (local) |
| Pilot after the morning K4 switch (1 Dec) | `vm_13` | 182/183 on `78c394f` (journey not yet sending the K4 MFA-reset code; journey fixed); rerun hit the account-setup rate limit (K4 internal-IP effect, 21/20 in one clock hour); backend rolled back to `c2222e1` |
| K4 (local, 1 Dec) | `npm test` / `npm run test:e2e` / local UAT seed dry run | **434 / 434**; browser **33 / 33** (MFA-reset spec fixed and rerun); UAT seed dry run **105 OK / 0 FAIL** (before the Scenario D QA-actor fix, which was syntax-checked only) |
| Deployed journeys after K3 (1 Dec) | `vm_13` | **183 / 183** on `traced-api:c2222e1`; `vm_28` **not run** (OCI session expired) |
| Deployed journeys after K2 / K1 (30 Nov–1 Dec) | `vm_13` / `vm_28` | K2 **183 / 183** + **21 / 21** (`f3ade3a`); K1 **177 / 177** + **21 / 21** (`09473eb`) |
| Owner UAT (K1–K4) | `docs/milestone-k/uat-guide.md` | **not started**: needs Oracle sign-in, K4 deployment and the UAT seed |
| Deployed journeys after Milestone 6 (30 Nov, Account 2) | `vm_13` / `vm_28` / `vm_30` | **169 / 169** and **21 / 21** on `traced-api:d6c53d0` (first runs; 2 new M6 MFA checks plus a physician-cannot-release check); report-store restore **16 / 16** (13 laboratory + 3 personalised) |
| Milestone 6 (local, 30 Nov, Account 2) | `npm test` / `npm run test:e2e` / repeats / `test:perf` | **418 / 418** first run; browser **33 / 33** first run. Camera spec repeated 6+6+8: two test-isolation bugs found and fixed; camera decode 19/20 (one unexplained miss, R1). Local perf (12k registrations) no non-OK responses. Server: production backup + isolated restore 34/34; report-store restore 12/12 |
| Deployed journeys after Milestone 5 (30 Nov, Account 2) | `vm_13_e2e.sh` / `vm_28_phase9_journey.sh` | **167 / 167** (re-run; first run 161/167, a journey bug that reused a claimed authenticator step; fixed `1e13048`) and **21 / 21** on `traced-api:462c92a` |
| Milestone 5 (local, 30 Nov, Account 2) | `npm test` / `npm run test:e2e` | **418 / 418** (41 files; report-release 10, first run 10/10). Full-suite first run 417/418: authz-matrix caught new routes answering 404 before auth (fixed); later run failed only the portal page count 108 → 116 (fixed). Browser **33 / 33** first run. Local throwaway browser check EN/AR (3 UI defects found and fixed). Not yet deployed |
| Deployed journeys after Milestone 4 (30 Nov) | `vm_13_e2e.sh` / `vm_28_phase9_journey.sh` | **128 / 128** and **21 / 21** on `traced-api:b145913` (first run) |
| Milestone 4 (local, 30 Nov) | `npm test` | **391 / 391** (39 files; milestone4 10). Earlier full runs during development: 7 then 4 failures (old visibility rules in tests, authz route guards), all fixed. Browser **33 / 33** after one fix: first full run 31/33 (a test helper ticked every checkbox on the staff screen, now limited to the collection checklist); camera specs passed both runs |
| Package 2C (local + pilot, 30 Nov) | `npm test` / `npm run test:e2e` / `vm_13` / `vm_28` | **381 / 381** (38 files; orders-kit-link 6), **33 / 33** browser (camera spec re-run once), live **112 / 112** and **21 / 21** on `traced-api:fec91bf` |
| Deployed journeys after the consent pack (30 Nov) | `vm_13_e2e.sh` / `vm_28_phase9_journey.sh` | **101 / 101** and **21 / 21** on `traced-api:952397a` |
| Milestone 2 consent pack + questionnaire (local, 30 Nov) | `npm test` | **375 / 375** (37 files; consent-pack 14) and **33 / 33** browser tests; pack flow checked by hand on localhost (EN + AR) |
| Deployed journeys after Package 2B + directory (30 Nov) | `vm_13_e2e.sh` / `vm_28_phase9_journey.sh` | **98 / 98** and **21 / 21** on `traced-api:16c3d5c` |
| Package 2B + directory preview (local, 30 Nov) | `npm test` / `npm run test:e2e` | **361 / 361** (36 files; kit-inventory 5, branch-directory 3) and 33 browser tests (kit flow passes; Arabic staff camera test intermittent: 1 failure, re-run 7/7) |
| Deployed journeys after Packages 1 + 2A (30 Nov) | `vm_13_e2e.sh` / `vm_28_phase9_journey.sh` | **85 / 85** and **21 / 21** on `traced-api:f330b42` (live PDF upload validated through ClamAV in 866 ms); report-store backup/restore `vm_30` passed; `vm_31` resource measurements recorded in HANDOVER |
| Phase 9 Package 2A (local, 30 Nov) | `npm test` / `npm run test:e2e` | **353 / 353** (34 files; identifiers 8) on two full runs, and **32 / 32** browser. One earlier full run: setup-only failure of `account-email-change.test.ts` (passed alone and in both later runs; intermittent). Not run on the pilot yet |
| Phase 9 Package 1 (local, 29 Nov) | `npm test` / `npm run test:e2e` | **345 / 345** (33 files; + report-inspect 5, reports 12) and **32 / 32** browser (lab upload + admin lab-reports page added to the custody spec). Not yet run on the pilot |
| Deployed journeys after the D12 pilot deploy | `vm_13_e2e.sh` / `vm_28_phase9_journey.sh` | **65 / 65** (incl. 4 D12 lab checks) and **21 / 21** on `traced-api:3e5c26e` (29 Nov) |
| Browser E2E after the Gender label | `npm run test:e2e` | 31/32 in the full run (Arabic staff camera decode timeout, known intermittent); re-run of staff + custody specs 10/10 (29 Nov) |
| Unit + integration after Phase 9 D12 | `npm test` / `npm run test:e2e` | **328 / 328** (31 files; +3 D12 lab tests) and **32 / 32** browser (29 Nov, local; not run against the pilot yet) |
| Deployed pilot journey (month/year) | `vm_28_phase9_journey.sh` | **21 / 21 pass** (29 Nov, `traced-api:3cb8f7c`) |
| Unit + integration (Vitest, real embedded PostgreSQL 18) | `npm test` | **325 / 325 pass**, 31 files (29 Nov, Phase 9 Stage B: +9 month/year + optional-mobile tests; portal e2e 11/11; deployed journey 61/61 on `traced-api:3cb8f7c`); **316 / 316** (Phase 9 Stage A); **315 / 315** (29 Nov, Phase 8F: 13 consent publishing tests incl. atomicity; deployed journey 61/61 and consent tool server test 0 failures on `e035127`); **314 / 314**, 30 files (28 Nov night, Phase 8E); **302 / 302**, 29 files (28 Nov, after the Sign Out fix); earlier **296 / 296 pass**, 28 files (two consecutive clean runs on 28 Nov after fixing the parallel `traced_app` password race that caused the earlier intermittent failures) (27 Nov 2026: + oci-db-layout (9); Phase 7 added authz-matrix, auth-hardening, audit-integrity, db-roles, pii-export, outbox-reliability, security-probes) |
| Portal shells + account-link patch | `npm run check:portal` | 86 portal shells up to date; all 56 TRACED pages patched (no public page changed) |
| Dependencies | `npm audit` | 0 vulnerabilities |
| Secrets / sensitive data in tracked files | `git grep` pattern scan + screenshot QR check | none found |
| **Browser E2E (Playwright, Edge, simulated camera)** | `npm run test:e2e` | **29 Nov after deployment: 32/32.** Lab camera test: 1 failure in 4 runs (intermittent). **29 Nov (Phase 9 Stage A, before deployment): 31/32 in the full run; the one failure (lab simulated-camera decode timeout in `tracking-custody.spec.ts`) passed 2/2 when re-run alone (6/6), so it is load-related, not a regression. New test: Arabic-only landing, logo, attribution, 3 cards.** Earlier: **30 / 30 pass** (re-run 27 Nov 2026, 4.6 min) |
| Performance (synthetic, throw-away cluster) | `npm run test:perf` | pass; `docs/performance/results.md` |
| Backup/restore drill | `npm run drill:backup` | pass; `docs/backup/drill-results.md` |

## Latest (2026-11-30, Milestone 4 corrections)
- typecheck clean; `npm test` **408/408** (new `questionnaire-in-order.test.ts` 17/17); `check:portal` pass; browser EN + AR journeys on localhost (synthetic). Live on the pilot: `vm_13` 133/133, `vm_28` 21/21.

## Suites
| File | Area |
|---|---|
| `auth.test.ts`, `rbac-mfa.test.ts` | auth, sessions, lockout, CSRF, MFA, roles |
| `database.test.ts` | migrations, checksums, UTF-8 |
| `registrations.test.ts`, `decisions.test.ts` | customer registrations, approved rules |
| `tracking.test.ts` | tracking ID engine |
| `qr.test.ts`, `email.test.ts` | QR, outbox |
| `privacy-verification.test.ts`, `staff.test.ts` | staff privacy and collection |
| `proxy.test.ts` (Phase 5) | trusted-proxy client IP, spoofing, config |
| `admin.test.ts` (Phase 5) | admin access matrix, MFA, every admin feature, concurrency, privacy canary |
| `frontend.test.ts`, `unit.test.ts` | generated pages, translations, helpers |
| `dev-accounts.test.ts` (Stage A) | local test-account CLI safety |
| `custody.test.ts` (Phase 6) | sample IDs, sample QR, labels, transition matrix, concurrency, lab, rejection/recollection, admin custody, privacy |
| `authz-matrix.test.ts` (Phase 7) | every route × 7 roles; writes `docs/security/permission-matrix.md` with `UPDATE_MATRIX=1` |
| `auth-hardening.test.ts`, `pii-export.test.ts` (Phase 7) | MFA reset, recovery codes, production config guards, personal-data export |
| `audit-integrity.test.ts`, `db-roles.test.ts` (Phase 7) | checkpoints, tamper detection, scheduler OIDC; app running as `traced_app` |
| `outbox-reliability.test.ts`, `security-probes.test.ts` (Phase 7) | outbox concurrency; OWASP probes |
| `e2e/security.spec.ts` (Phase 7) | audit integrity, export, recovery codes, MFA reset in the browser |
| `e2e/portal.spec.ts`, `e2e/staff.spec.ts`, `e2e/admin.spec.ts`, `e2e/login.spec.ts`, `e2e/tracking-custody.spec.ts` | browser flows EN/AR/mobile, simulated camera |

## Notes and limitations
- **Windows browser-test stability:** close every extra browser context a test opens; screenshots are redacted in memory and written with retries (`saveScreenshot`). **Phase 7 root cause of camera flakiness:** Edge opens the fake-camera file once per browser process, so camera steps now run in their own Edge instance with their own file (`cameraPage()` in `fake-camera.ts`).
- Do not run `npm test` and `npm run test:e2e` at the same time: the evidence test reads screenshots while the browser run rewrites them.
- **Windows harness issue (mitigated):** Playwright force-kills the E2E server, and an embedded-PostgreSQL `io_worker` can survive as an orphan holding files in its data directory. This used to block the next run. Since Phase 5 finalisation, each run uses its own `test-results/e2e-pg/run-…` directory and old ones are removed best-effort, so a leftover can't block a run (tested with a locked directory). An orphan may still linger until stopped: it's a `postgres.exe --forkchild="io_worker"` from this project whose parent process no longer exists. Never stop the dev database (`-D …\.dev-db\data -p 54329`).
- Browser runs regenerate `docs/phase-4/screenshots/` and `docs/phase-5/screenshots/`. All screenshot helpers redact sensitive QR codes automatically (`server/test/e2e/redact-qr.ts`); the MFA key and recovery codes are masked before capture.
- `pg pool error ECONNRESET` lines at the end of an E2E run come from database teardown and are expected.
- No physical-device or printer tests; no Cloud SQL `db-f1-micro` measurement (local synthetic run only); no OWASP ZAP run (automated probes instead); backup drill is a local cold copy, not Cloud SQL PITR.
- **Observed once, not reproduced (Phase 7):** in one full browser run the staff "full collection with the simulated camera" test failed a visibility check; it passed alone and in the next two full runs (30/30 each). Details were overwritten by the following run. Watch for it; if it recurs, keep `test-results/e2e-artifacts` before re-running.
- **Fixed 2026-11-27:** `admin.test.ts` audit-log filter test built "today" as a UTC date while the filter uses Riyadh dates, so it failed between 00:00 and 03:00 Riyadh. It now uses `riyadhToday()`.
- **Not yet proven:** `server/sql/production-roles.sql` on the production database. Hosting is now a self-managed PostgreSQL on Oracle Cloud (real superuser), the same model as the local tests; it still has to be run on the real server.
- **Oracle database layout (new, 27 Nov 2026):** `server/test/oci-db-layout.test.ts`, 8 tests on a dedicated PostgreSQL 18 cluster. Non-superuser `traced_migrator` owns and migrates the schema (second run verifies checksums). The superuser applies `production-roles.sql`. `traced_app` and `traced_readonly` log in with passwords and are refused evidence changes, DDL, role switching, `COPY TO PROGRAM`, writes and personal data. Outsiders cannot connect. The restore-check query works.
- **Ran on the Oracle server (27 Nov 2026):** `vm_00`–`vm_06`: PostgreSQL setup, migrations 0001–0011 (checksums re-verified), production roles, security verification (all denials as expected), real encrypted backup and restore (34/34 tables), hardening. External port scan: 22/80/443/5432/111 closed. Details: `docs/deploy/oci-hosting-report.md`. `vm_07` (API) not run yet.
- **Deployed (27 Nov, Phase 8C):** HTTPS/TLS 1.3, redirect, headers, proxy-secret gate (403 without it), ports closed; 9/9 transactional emails accepted by Resend (retry verified); audit checkpoint signed + append-only upload (overwrite/delete refused); health metrics + 7 alarms. **Deployed end-to-end journey 61/61** through the real API on the preview database (`vm_13_e2e.sh`, all roles). The visual browser pass on the preview is pending the owner's Vercel sign-in. `docs/deploy/phase-8c-report.md` §7.
- **Superseded note:** the VM scripts in `deploy/oci/vm/` (Docker, `psql` meta-commands, cloud-init, ARM image build, gpg, systemd). No Docker/psql on the admin PC; they run first on the VM. All scripts pass `bash -n`. No cloud server exists yet.
- All test data is synthetic (`example.com`, `[DEV]` branches).
