# TRACED: Master Handover

Last updated: 2026-12-01 (migration 0025: LinusBio MENA Central Inventory between Wareed and the laboratory; see `docs/milestone-k/central-inventory-mena.md`). Permanent rules are in `/CLAUDE.md`; the exact checkpoint is in `docs/HANDOVER.md`.

## 1. Overview
Customer registration, secure QR and chain-of-custody platform for TRACED (LinusBio MENA, Saudi Arabia, collection partner Wareed), built on top of the existing static TRACED website. It has three portals (customer, collection staff, admin) over six roles. Context: `docs/PROJECT_CONTEXT.md`.

## 1a. Physical journey (since migration 0025)
Kit generated → allocated → dispatched to Wareed → received by Wareed → Partner ID + Kit ID linked → collected → packaged → **dispatched to LinusBio MENA** → **received / inspected at MENA** → **international shipment** (manual courier) → laboratory receipt (first Kit QR scan) → LIS ID, analysis → report upload (second Kit QR scan) → QA / physician review → two-user release → customer download. Five business identifiers only; one permanent Kit QR throughout. Roles add `mena_inventory`.

## 2. Completed phases
| Phase | Summary | Report |
|---|---|---|
| 0 | Repo inspection, architecture, DB/API/RBAC plan, roadmap | `phase-0-report.md` |
| 1 | PostgreSQL foundation, checksummed migrations, sign-up/verify/sign-in/reset, sessions, CSRF, lockout (10 attempts → 15 min), MFA + recovery codes, invitations, RBAC, audit hash chain, CLIs | `phase-1-report.md` |
| 2 | Customer portal (EN/AR, RTL, responsive), five-step registration, consents, ownership, duplicate-submit protection, account navigation patch | `phase-2-report.md` |
| 3 | Tracking ID engine, 256-bit QR (PNG/SVG), replace/revoke, public QR landing, bilingual email + outbox, patient correction history | `phase-3-report.md` |
| 4 | Staff portal, camera/USB/manual scanner, age/gender-only scan result, identity framework (dev simulation only), versioned instructions, transactional collection, admin QR revocation API, Cloud Scheduler outbox endpoint | `phase-4-report.md` |
| 6 | Physical sample IDs `TRC-SA-MM/YY-XXXXX-SXX`, sample QR, labels (**all retired 1 Dec 2026 by D10 final / migration 0024: five identifiers, Kit QR only — `milestone-k/five-identifiers.md`**), append-only custody, staff packaging/dispatch, laboratory portal, rejection + recollection, customer timeline, admin custody; migration 0009 | `phase-6-report.md` |
| 7 | Security hardening and production readiness (local only): threat model, MFA reset + recovery codes, least-privilege DB roles (tested), signed audit checkpoints + verification + OIDC scheduler auth (migration 0010), super-admin PII export, audit-integrity page, performance run + indexes (0011), backup drill, outbox/camera-test reliability, security probes, deployment templates, launch checklist, Phase 8 plan | `phase-7-report.md` |
| 5 | Trusted-proxy fix; admin portal (MFA, dashboard, audited search/records, transfers, cancellation, corrections, customer lock, QR, staff, branches, instruction drafts/publish, email monitor, audit viewer, operational CSV); migration 0008 | `phase-5-report.md` |

## 3. Current phase
**30 Nov (latest, Account 2):** Milestone 6 DEPLOYED (`traced-api:d6c53d0`, `dpl_AYeSV2R2n6191qn19TJGJPs4nncK`; journeys 169/169 + 21/21). Milestone 6 readiness work. Readiness matrix, approval register, security assessment, runbook and checklists in `docs/milestone-6/`. Not ready for production: approvals and physical tests outstanding.

**30 Nov (latest, Account 2):** Milestone 5 DEPLOYED to the pilot (`traced-api:462c92a`, `dpl_HLcmgy2MUYt6XkeK5SU6tmCfBUd2`, pilot DB 0001–0022; journeys 167/167 + 21/21). Earlier the same day: built and tested locally (migration 0022; review → physician → personalisation → release → My Reports/email/partner viewing; pilot switch `PILOT_REPORT_RELEASE`). Pilot deploy pending the Oracle sign-in. `docs/phase-9/milestone-5.md`.

**30 Nov (latest):** Milestone 4 built locally (migration 0020). **FINAL permission rules (owner, 30 Nov 2026; supersede all earlier ones):** Collection staff = completion indicators only (never consent choices, signatures or questionnaire answers; `questionnaire.read_sample` removed from the role). Laboratory = authorised questionnaire questions and answers (A + B, synthetic pilot), NO consent information, no name/birth data/contacts. Authorised admin = complete records according to permissions. Home-visit coordinator (new role) = the only partner role that sees minimum customer contact data. See `docs/phase-9/milestone-4.md`.

**30 Nov (latest):** Package 2C live in the pilot (backend `traced-api:fec91bf`, website `dpl_FXZ4HANUVDZhBMVtEhQUYai1QSsc`, pilot DB 0001–0019, production 0001–0011). See `docs/phase-9/package-2c.md`.

**30 Nov (later):** consent pack draft r1 + questionnaire live in the pilot (backend `traced-api:952397a`, website `dpl_7jsT8e7yPsgTxpHPUcsRNPZ3gP2A`, pilot DB 0001–0018, production 0001–0011).

**30 Nov:** Milestone 2 consent pack draft r1 + questionnaire built locally (migration 0018, `PILOT_CONSENT_PACK`); see `docs/phase-9/consent-pack-r1.md`. Not yet deployed.

**30 Nov:** Package 2B + directory preview live in the pilot (backend `traced-api:16c3d5c`, website `dpl_GX4UfQCTzC7uLJQNg6o1kPW9jNjV`, pilot DB 0001–0017, production 0001–0011).

**30 Nov:** Package 2B + Wareed directory preview built (`58aeb83`), not deployed. Milestone 2 consent/privacy/questionnaire needs the consent pack PDF + Word source + booklet from the owner.

**30 Nov:** Packages 1 + 2A live in the restricted pilot (backend `traced-api:f330b42`, website `dpl_HFjnXT7zMBFx79cLCt6o4GosVWFH`, pilot DB 0001–0015, production 0001–0011).

**Phase 9 Package 2A (30 Nov):** five-identifier foundation (migration 0015) built and tested locally; not deployed (Oracle sign-in blocked). I1–I8 approved.

**Phase 9 identifiers (30 Nov):** five-identifier architecture and expanded role views assessed (`docs/phase-9/identifier-architecture.md`); decisions I1–I8 pending; Package 1 deploy pending Oracle sign-in.

**Phase 9 Package 1 (29 Nov):** lab PDF upload + encrypted pilot storage built and tested, pushed `dadec2a`, pilot deploy pending (`docs/HANDOVER.md`). B1–B14 approved for pilot development (A41).

**Phase 9 Stage C/D acceleration (29 Nov):** three-group split, decision sheet B1–B14, sequence and ≈ 214–264 h in `docs/phase-9/stage-c-d-acceleration-plan.md`; awaiting owner approval.

**Phase 9 D12 (29 Nov):** lab Patient age + Gender deployed to the restricted pilot (backend `traced-api:3e5c26e`, website `dpl_HsiwsisDarGoeF8HEbHh7zmzTMgu`); production DB untouched (`docs/HANDOVER.md`).

**Phase 9 Stage C/D (29 Nov):** design awaiting owner decisions D1–D12: `docs/phase-9/stage-c-d-design.md`.

**Phase 9 (29 Nov):** updated business requirements (three collection methods, Arabic-only landing, TRACED MENA brand, approved consent pack LBM-TRC-CON-001 v1.0, questionnaire, booklet, report). Stage A built locally; conflicts in `docs/phase-9-impact-assessment.md`.

**Phase 8F (29 Nov):** pilot API on `e035127` with migration 0012 (`traced_preview` only); production unchanged. `docs/deploy/phase-8f-report.md`.

**Phase 8E (28 Nov):** consent publishing tool built and tested (not deployed); proposals for identity verification and audit protection, DNS and alert steps in `docs/deploy/phase-8e-launch-blockers.md`.

**Phase 8D (28 Nov):** release preparation complete; `docs/deploy/production-release-readiness.md` lists every outstanding requirement. Not ready for real patients until approved consents (plus a small upload tool), approved instructions, an identity-verification method, the Resend privacy approval, the branch list, named admins, device tests and the alarm subscription are done.

**28 Nov 2026:** restricted pilot live on https://www.tracedmena.life (preview DB, captured mail, pilot gate, optional MFA in pilot only). Final real-browser UAT for all six roles passed; Sign Out bug fixed (fddcc9c). Launch blockers: approved consents and instructions, a real identity-verification method, device tests, owner release decision.

Phases 0–7 and Stage A are complete. **Phase 8 preparation:** Stage 8A (local manual-testing upgrade to `dee1101`, dev DB at 0011) is done; Google Cloud could not be used (Dammam refused for the billing account). **Hosting moved to Oracle Cloud (owner decision, 27 Nov 2026):** tenancy `karamait`, home region **me-riyadh-1**, compartment `TRACED`, cost tags `KaRamaIT.*`, budget EUR 23.25/month (≈ SAR 110 incl. VAT), IAM groups/dynamic group/policies prepared. Hosting approved 27 Nov 2026. Server `traced-app-1` (A1, Riyadh) runs PostgreSQL 18.7 with migrations 0001–0011, verified permissions and tested encrypted backups (`docs/deploy/oci-hosting-report.md`). Phase 8C: the API is live at https://api.tracedmena.life in restricted-preview mode (synthetic `traced_preview`), with Resend email, background jobs and monitoring; the Vercel portal preview is protected by Vercel Authentication (`docs/deploy/phase-8c-report.md`). Launch target 1 Dec 2026 (`docs/deploy/launch-plan-1-dec.md`). The Google Cloud project `traced-production` stays (empty, not deleted). Earlier Google plan and decisions D1–D13: `docs/deploy/phase-8-preparation.md` (superseded for hosting; the release gate in §12 still applies). Manual testing guide (all portals incl. laboratory and a full synthetic journey): `docs/manual-testing.md`.

## 4. Architecture
- Local: one Node process serves the API (`/api/v1`) and the static site from `dist/` on :8787; embedded PostgreSQL on :54329 (`npm run dev:db`).
- Hosting (live, Oracle Cloud me-riyadh-1, compartment `TRACED`): VM `traced-app-1` (A1) runs the API container behind Caddy (TLS, proxy-secret gate) at https://api.tracedmena.life plus a PostgreSQL 18.7 container (no published port); systemd timers call the outbox and audit-checkpoint jobs; secrets in Oracle Vault; encrypted nightly backups and signed audit checkpoints in Object Storage; 7 alarms. Vercel serves the website and portal on www.tracedmena.life (pilot gate) and proxies `/api/v1`. The API currently runs in restricted-preview mode on `traced_preview`. Records: `docs/deploy/oci-plan.md`, `docs/deploy/oci-hosting-report.md`. (The Cloud Run/Cloud SQL plan in `docs/architecture.md` is superseded.) Details: `docs/architecture.md`.
- Database: migrations 0001–0013 (0008 = admin portal, 0009 = custody, 0010 = audit integrity, 0011 = performance indexes, 0012 = consent publishing, 0013 = birth month/year + optional mobile). Applied: `traced_preview` 0001–0013; production `traced` 0001–0011. Key tables: users/roles/permissions/sessions/auth_tokens, audit_logs, collection_branches, patients, registrations (+ status history), consent_documents/records, patient_revisions, tracking_sequences, customer_qr_tokens, staff_branch_assignments, email_outbox, collection_instructions, collection_sessions, identity_verifications, samples, registration_branch_transfers, collection_instruction_drafts, sample_qr_tokens, custody_events, sample_label_prints, recollection_authorizations, audit_checkpoints, audit_verifications.

## 5. Major technical decisions
See `docs/DECISIONS.md` (approved vs proposed vs unresolved).

## 6. Latest test results
See `docs/TEST_STATUS.md` (Phase 5 final run).

## 7. Roadmap
Phases 0–8 done (8 = Oracle hosting + restricted pilot). Phase 9: Stages A, B and D12 in the pilot; Stage C/D packages after D1–D11 (consent model → questionnaire → collection methods → identity verification → report storage/upload → release/My Reports → admin). Production switch only after the release gate.

## 8. Production blockers
1. GitHub repository is **public** (recommend private; owner action).
2. No approved identity-verification method, so production collection is blocked by design.
3. Provisional consent text and collection instructions; Arabic review.
4. Resend (US) and Vercel data transfer approval; sending domain.
5. Real branch data; physical-device validation.
6. Proxy chain (Vercel → Caddy → API, `TRUSTED_PROXY_HOPS=2` only with the proxy secret) is live and passed the X-Forwarded-For spoofing check in the pilot UAT; re-check at the production switch.
7. Phase 7 open items: audit-checkpoint bucket retention lock (Oracle, unlocked) and separate audit compartment (proposal), housekeeping purges, CI pipeline, staging drills (the Vercel proxy-secret middleware is done) (`docs/phase-7-report.md` §4).
8. Oracle hosting is approved and live (27 Nov); open: O1 company account, O3 audit compartment. Production switch only through the release gate `docs/deploy/production-release-readiness.md`.
9. Phase 9 Stage C/D decisions D1–D11 (`docs/phase-9/stage-c-d-design.md` §16) and production migrations 0012/0013.
