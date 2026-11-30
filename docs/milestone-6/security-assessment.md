# Milestone 6: Security assessment (30 Nov 2026)

**Scope:** the API and portals on the local stack (synthetic data) and the restricted pilot.
- No third-party system was tested.
- No load or attack traffic was sent to the live server beyond the scripted synthetic journeys.

## 1. What was tested and how

| Area | Evidence | Result |
|---|---|---|
| **Function-level authorisation** | `server/test/authz-matrix.test.ts` calls **every registered API route as every role**. Extended in M6 from 7 to 11 roles: home-visit coordinator, report reviewer, physician reviewer and partner report viewer added. Each role may reach only its own area. Reviewers and physicians reach only `/admin/report-review*` plus the read-only report-status routes; partner viewers only `/staff/reports*`. | Passed (no violations, no 5xx) |
| **Object-level authorisation** (cross-customer, branch, laboratory, partner) | `report-release.test.ts`: other customers get 404 for reports; partners at another branch see none; download needs its own permission. `milestone4.test.ts` / `orders-kit-link.test.ts`: another branch's kit looks unknown; lab isolation by destination laboratory. `privacy` / `custody` canary tests. | Passed |
| **Identifier enumeration** | Random report and registration UUIDs return 404. Order IDs, Kit IDs and tracking IDs are not credentials; the QR holds only an opaque 256-bit reference. | Passed |
| **Unauthorised state transitions** | Custody transition matrix (`custody.test.ts`). Lab "report available" refused under the release switch. Review states guarded by server checks plus DB triggers; release preconditions re-checked under lock. | Passed |
| **Mass assignment / input validation** | Request bodies use `z.strictObject` (unknown fields refused). Oversized and malformed bodies get a 4xx, never a 500. | Passed (`security-probes.test.ts`) |
| **SQL injection** | Parameterised queries only; probes with SQL metacharacters. | Passed |
| **XSS** | The portal renders text only (`h()` and textContent, no innerHTML from data); strict CSP `script-src 'self'`; markup probes. | Passed |
| **CSRF** | Writes need the CSRF token and our Origin. | Passed |
| **Sessions** | HttpOnly, SameSite and Secure cookies. Sign-out ends the server session (`sign-out.test.ts`, 6 roles). Idle and over-age expiry; sessions of suspended users dropped (`auth.test.ts`). Privileged sessions 12 h absolute / 30 min idle (`rbac-mfa.test.ts`). Suspended admin/staff lose access immediately; the last super admin cannot be removed or suspended (`admin.test.ts`). A new session is issued at sign-in (cookie set on sign-in), so a pre-set session id is not reused. | Passed |
| **Rate limits** | Sign-in, sign-up, uploads, report reads and the pilot gate are rate-limited (DB-backed counters). | Passed (tests) |
| **Proxy headers** | Client IP counted from the right (`TRUSTED_PROXY_HOPS`); production requires it to be set explicitly (`client-ip` tests). Caddy forwards `/api/v1` only with the Vercel proxy secret. | Passed |
| **Error and log hygiene** | Unknown routes give JSON 404 without internals. Audit metadata carries codes and IDs, never names, answers or PDF content (asserted in `report-release.test.ts` and `reports.test.ts`). | Passed |
| **Nested response leakage** | Lab response key allowlist (`LAB_SAMPLE_KEYS`) plus restricted-string canaries in the live journey (`D12 no restricted patient data in any lab response`). The collection-staff allowlist forbids consent choices and answers. | Passed (167/167 live) |
| **MFA** | Mandatory for privileged roles in production. Fresh code for exports, revocation and release; a code is single-use (`claimTotpStep`); replay refused (M6 regression test). | Passed |
| **Report files** | PDF-only, size limit, structure and JavaScript/attachment/encryption rejection, ClamAV, quarantine, AES-256-GCM at rest, SHA-256 integrity. 2 MiB parts, no-store, no public URL. Revoked or unreleased files are not served to customers or partners. The lab never gets personalised files. | Passed |
| **Production configuration** | All 9 pilot switches (`PILOT_*`, `DEV_IDENTITY_VERIFICATION`, `MAIL_CAPTURE_DOMAINS`, `SERVE_STATIC`) throw at start-up when `NODE_ENV=production`, and every derived flag is also forced off in production. | Passed (config tests) |

## 2. Findings in Milestone 6 and fixes

| # | Finding | Severity | Fix | Regression test |
|---|---|---|---|---|
| F1 | The report-store recovery check (`verifyReportStore`, used by `vm_30`) did not verify the locally personalised final reports. The pilot store held 14 files; only the 12 laboratory files were checked. A broken personalised file would not have been detected after a restore. | Medium (recovery assurance) | Personalised files are now verified too (decrypt + SHA-256), and the result reports both counts. | `report-release.test.ts` (verify after release) |
| F2 | A release refused for unmet conditions used up the authenticator code. Replay protection was correct, but the user had to wait for a new code without knowing why. | Low (UX) | Unmet conditions are now reported **before** the code is checked. The code stays single-use; conditions are re-checked under lock. The release and revoke forms now say "each code works once; wait for the next one". | `report-release.test.ts` (refused release → same code works later; a used code is refused) |
| F3 | (Milestone 5, already fixed) New admin routes answered 404 "feature off" before authentication. | Low (disclosure) | Feature check moved after authentication and authorisation. | `authz-matrix.test.ts` |
| F4 | Browser test isolation: two locators in `tracking-custody.spec.ts` matched rows from earlier runs when the spec was repeated. | Test-only | Scoped to the current sample's row. | Repeat run 8/8 |

No confirmed vulnerability allowing cross-customer, cross-branch, cross-laboratory or unauthenticated access was found.

## 3. Open risks (not fixed; recorded)

**R1 (scanner test intermittency).** In 20 repeated runs the simulated-camera decode in `tracking-custody.spec.ts` failed once: the camera was running, but there was no decode within 20 s.
- Root cause not identified (likely timing or CPU in the per-test Edge instance).
- Manual entry and USB scanner paths are unaffected.
- Physical device testing is still required (acceptance checklist §3).

**R2 (DMARC monitoring only).** `_dmarc.tracedmena.life` is `p=none` with no reporting address.
- DKIM (`resend._domainkey`) and the return-path SPF (`send.tracedmena.life`) exist.
- Recommendation: add a reporting address, monitor, then move to `quarantine`. DNS changes need owner authorisation.

**R3 (pilot database backups are manual).** The nightly encrypted backup timer covers the production database `traced` only. `traced_preview` is backed up by `vm_22` before each deploy. Acceptable for synthetic data; production is covered.

**R4 (audit checkpoint retention not locked).** `traced-audit-checkpoints` has 400-day retention, still **unlocked**, pending the owner's decision on a lock and a separate audit compartment.

**R5 (production report storage).** Reports currently live encrypted on the server disk (pilot). Production storage (private Oracle bucket and IAM) still needs the owner's approval of the exact configuration (B11).

**R6 (single server, single region, single availability domain).** There is no high availability. Recovery is by restore. See the runbook.

**R7 (alert delivery): resolved.** Re-checked on 30 Nov after the deploy: the 7 alarms are enabled and the e-mail subscription is ACTIVE. Remaining monitoring gaps are listed in `infrastructure-proposals.md` §4.
