# Production readiness matrix (Milestone 6, 30 Nov 2026)

**Status values:** Passed · Failed · Implemented but not verified · Requires physical testing · Requires external approval · Not applicable.

"Passed" means verified by an automated test, the live synthetic journey, or a documented check in this milestone; the evidence column says which. No completion percentage is given.

## 1. Platform status

| Question | Answer |
|---|---|
| 1. Technically implemented? | **Yes** for the approved scope (Milestones 1–5 plus M6 fixes). Production-only pieces still to configure after approval: report storage bucket, approved consent texts, production switch. |
| 2. Verified in the restricted pilot? | **Yes, by automated synthetic journeys** on the M6 build `traced-api:d6c53d0` (169/169 and 21/21, first runs) and API-level checks. **Not yet by an authenticated manual walk-through on www**: that needs the owner's pilot password in the browser pane (checklist §1). |
| 3. Ready for user acceptance testing? | **Yes**, on the restricted pilot with synthetic data (checklists §1–§2). |
| 4. Ready for production activation? | **No.** Legal, clinical and operational approvals (approval register A–C), physical label, scanner and inbox tests, production storage and the production switch remain. |

## 2. Milestone 5 implementation audit

| Function | Status | Evidence / note |
|---|---|---|
| Laboratory coded PDF upload | Passed | `reports.test.ts`; live P1 checks |
| Association with the five identifiers (D10 final, 1 Dec: no Sample ID; migration 0024 local, pilot pending approval) | Passed locally | Report row → sample → order (Order ID, Customer ID); permanent Kit ID via `samples.kit_ref`; LIS ID must match the recorded one at upload; partner ID shown on the review record (`report-release.test.ts`, live M5) |
| Malware scanning / quarantine / encrypted storage / integrity | Passed | ClamAV on the pilot; quarantine on identity or pending scan; AES-256-GCM; SHA-256; `vm_30` restore test 12/12 |
| QA review / correction / replacement | Passed | `report-release.test.ts`; live M5 checks |
| Physician review (under 18; flag yes or missing) | Passed | Tests + live (child routed and approved by the physician) |
| Local personalisation | Implemented (upload of the final PDF with 4 confirmations) | **Arabic summary and cover content are prepared by authorised people outside the system**: no generated text. Final cover template and process: approval B3 |
| Authorised release / versioning / revocation / replacement | Passed | Tests (fresh code, refused-release code not consumed, replay refused, DB immutability) + live |
| My Reports, dependents, secure view and download | Passed | Tests (isolation, random id 404, checksum, no-store) + live + local browser check (EN/AR) |
| Report-ready e-mail | Passed (captured mail) | Once per release, generic, no attachment; real inbox check pending (checklist §3.3) |
| Partner viewing and separate download | Passed | Tests (branch isolation, MFA, download permission) + live |
| **Clinical release policy, consultation wording, cover template** | **Requires external approval** | B1–B3 |

**Latest totals:**

| Suite | Result |
|---|---|
| Backend | **418/418** (41 files) on the first M6 run. `report-release.test.ts` 10/10. |
| Browser | **33/33** on the first M6 run (full suite). The full-chain camera spec was also repeated: 1–6 runs with two isolation bugs (fixed), then 8/8. The camera decode itself passed 19 of 20. |
| Live (Milestone 5 deploy) | `vm_13` 167/167 after re-run (first run 161/167, journey code-reuse bug); `vm_28` 21/21 |
| Live (Milestone 6 deploy, `d6c53d0`) | `vm_13` **169/169** first run, incl. M6 code checks (refused release keeps the code; replay refused; physician cannot release); `vm_28` **21/21** |

## 3. Readiness matrix

| # | Requirement | Status | Evidence | Outstanding action | Responsible | Production impact | External approval |
|---|---|---|---|---|---|---|---|
| 1 | Kit generation, permanent QR, inventory, allocation, dispatch, partner receipt | Passed | `kit-inventory` tests, e2e kit spec, live P2B checks | — | — | Core | No |
| 2 | Physical kit label 45 × 25 mm | Requires physical testing | PDF verified in software (size, visible Kit ID, QR payload; see checklists §3.1) | Print, measure, adhesion, curved scan | LBM operations | Labels / procurement | No |
| 3 | Customer sign-up, verification, Customer ID, order wizard (consent, questionnaire, residence, lifestyle, review) | Passed | `milestone4-corrections`, consent and questionnaire tests, local EN/AR browser checks (M4), live journey | Live manual walk-through | Owner + Claude | Core | Wording: yes (A1–A7) |
| 4 | Consent C1–C4 (4/4), O1–O3, signature, guardian, withdrawal, Part D | Passed | Consent-pack tests, live | — | — | Core | Yes (A2, A13–A17) |
| 5 | Required questionnaire: 8 source fields, 48 h rule + reassessment, area "Other" note | Passed | Tests; live journey check on area "Other" | — | — | Core | Wording (A17) |
| 6 | Optional Q1–Q10 skipping, draft resume, history | Passed | Tests, M4 local browser check | — | — | — | Lab disclosure (A7–A8) |
| 7 | Geographic directory | Requires external approval | 13 regions verified against ISO 3166-2:SA. **City list is a starter list, not complete or verified** | Select an authoritative licensed dataset (D4) | Owner + DPO | Data quality | Yes |
| 8 | Wareed in-store collection | Passed | `milestone4`, `custody`, e2e, live | Physical device run | Wareed | Core | Branch authorisation (C1) |
| 9 | Wareed home collection (mobile mandatory, coordinator, schedule, assignment) | Passed | `milestone4` tests, live M4 checks | — | — | — | No |
| 10 | Home kit (adult only, declared collection, Wareed/DHL/Aramex return, no false verification) | Passed | `milestone4` tests, live | — | — | — | Yes (A5) |
| 11 | Identity blind match, guardian verification, no document numbers or images | Passed | Tests (3 attempts, rate limits, no override) | Physical staff training | Wareed | Core | No |
| 12 | Payment status recording (manual), "coming soon" online shipping payment | Passed | Tests | — | — | — | No |
| 13 | Laboratory receipt, LIS ID, questionnaire view, analysis, upload; no consent data | Passed | Lab allowlist + canary tests, live D12 and M4 checks | Lab acceptance | Laboratory | Core | Yes (A7, C2) |
| 14 | Report review, physician review, personalisation, release, My Reports, e-mail, partner viewing | Passed (synthetic) | §2 | Clinical policy | MD | Real release disabled | Yes (B1–B3, A11–A12) |
| 15 | Role-permission enforcement (11 roles, every route) | Passed | `authz-matrix.test.ts` (extended in M6), object-level tests | — | — | — | No |
| 16 | API security (BOLA, BFLA, injection, XSS, CSRF, sessions, rate limits, proxy, errors, logs) | Passed | `security-assessment.md` | — | — | — | No |
| 17 | MFA (mandatory, fresh code, single-use, replay refused) | Passed | `rbac-mfa`, `auth-hardening`, `report-release` tests | Production: `PILOT_MFA_OPTIONAL` refused | — | — | No |
| 18 | Report file security | Passed | `reports.test.ts`, `report-release.test.ts`, live | Production storage | Owner | Storage | Yes (D1) |
| 19 | Simulated camera scanning | Passed with one known intermittent case | 19/20 repeated runs; isolation bugs fixed | Physical devices | LBM + Wareed | Scanning | No |
| 20 | Physical scanners (phones, USB) | Requires physical testing | — | Checklist §3.2 | LBM + Wareed | Collection | No |
| 21 | E-mail templates, branding, links, dedupe, retries, no medical content | Passed (captured mail) | `email`, `outbox-reliability`, `report-release` tests | Real inbox check | Owner | Notifications | No |
| 22 | SPF / DKIM / DMARC | Implemented but not verified for delivery | DKIM + return-path SPF present; DMARC `p=none` | Reporting address + stricter policy (D3) | Owner | Deliverability | Owner DNS change |
| 23 | Production DB backup + isolated restore | Passed | 30 Nov: 34/34 tables, audit chain intact, 212 s | Nightly continues | — | Recovery | No |
| 24 | Pilot report-store backup + restore | Passed | After the M6 deploy: 16/16 files restored into an isolated temporary folder and verified (13 laboratory + 3 personalised; decrypt + SHA-256; count equals the active store) | Schedule it (`infrastructure-proposals.md` §3 R3) | Owner | Recovery | No |
| 25 | Point-in-time recovery | Not applicable (not implemented) | Nightly dumps only (RPO ≤ 24 h) | Decide if needed | Owner | RPO | No |
| 26 | Audit evidence and integrity | Passed | `audit-integrity` tests; chain intact on production (`vm_20`) | Retention lock (D2) | Owner | Evidence | Yes (D2) |
| 27 | Performance / capacity | Passed (conservative) | Live `vm_31`; local 12k-registration load test, no errors | Re-measure before launch volume | Claude | Capacity | No |
| 28 | Production configuration isolation | Passed | All 9 pilot switches refused in production (config tests); production DB 0001–0011 untouched, 0 users | — | — | Safety | No |
| 29 | Secrets in Vault; network has no management ingress; HTTPS via Caddy; proxy secret | Passed | `oci-hosting-report.md`, Phase 8 checks | — | — | — | No |
| 30 | Monitoring alarms | Passed | 7 alarms enabled; e-mail subscription ACTIVE (read-only check after the M6 deploy) | Close the gaps in `infrastructure-proposals.md` §4 | Owner | Alerting | No |
| 31 | Browser and mobile acceptance (EN/AR, viewport simulation) | Passed (automated) | E2E suite incl. Arabic RTL and 375 px | Physical devices | LBM | UX | No |
| 32 | Authenticated live manual verification on www | Implemented but not verified | — | Owner enters pilot password in the browser pane | Owner + Claude | Confidence | No |
| 33 | Legal, clinical and operational approvals | Requires external approval | `approval-register.md` | Obtain in writing | LBM / DPO / MD / Wareed / Laboratory | Blocks production | Yes |
