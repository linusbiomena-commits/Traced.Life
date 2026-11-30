# TRACED Platform: Permanent Instructions for Claude

TRACED (LinusBio MENA, Saudi Arabia; collection partner Wareed) extends the existing static TRACED website with customer registration, secure QR codes, a collection-staff portal, an admin portal (built in Phase 5) and physical-sample chain of custody (Phase 6).

**This is a continuing project. Never restart a completed phase.** The repository is the source of truth for continuity: read the handover files below before doing anything.

## 1. Startup procedure (every session, every account)
1. Read `docs/HANDOVER.md` (exact checkpoint and next action), then `docs/MASTER_HANDOVER.md`.
2. `git status -sb`, `git log --oneline -10`, and confirm the branch is `feature/traced-portal`. Never discard uncommitted work you did not create.
3. Read the latest `docs/phase-N-report.md` and `docs/DECISIONS.md` before changing behaviour.
4. Check whether a local server or database is already running (the user often runs `npm run dev:db` and `npm run dev` in their own terminals). Do not kill those servers.
5. Reconcile what the docs report against the actual code and test results before trusting it.

## 2. Handover procedure
Update `docs/HANDOVER.md` after every meaningful milestone (a module, a migration, an important fix, a test run, a commit, a push) and before stopping. Also update `docs/DEVELOPMENT_PROGRESS.md`, `docs/TEST_STATUS.md` and `docs/CHANGELOG.md` when they change. Never store credentials, keys or patient data in these files.

## 3. Stack (approved; do not replace without explicit approval)
- **Frontend:** the existing static site in `dist/` plus generated portal shells (`npm run build:portal`), vanilla JS under `dist/portal/`, EN/AR dictionaries in `dist/portal/js/i18n/`. Vercel hosts the static site.
- **Backend:** Hono + TypeScript on Node 22 (`server/src`), custom auth/RBAC, checksummed SQL migrations (`server/migrations`).
- **Database:** PostgreSQL. Embedded PostgreSQL (UTF-8) locally and in tests; self-managed PostgreSQL 18.7 (Docker, no published port) on the Oracle server in Riyadh: `traced` (production, 0 data rows) and `traced_preview` (synthetic, restricted pilot).
- **QR:** `qrcode` 1.5.4 (generation); vendored `@zxing/browser` 0.2.1 (scanning).
- **Email:** Resend (not yet approved for production) through the mailer abstraction and the `email_outbox` table; dev mailer writes to `.dev-mail/`.
- **Hosting (live, Oracle Cloud, owner-approved 27 Nov 2026):** tenancy `karamait`, region me-riyadh-1, compartment `TRACED`; VM `traced-app-1` (A1, 1 OCPU / 4 GB) runs the API container + Caddy (TLS, proxy-secret gate) at https://api.tracedmena.life, systemd timers (outbox every 5 min, audit checkpoint daily, checkpoint upload), Oracle Vault `traced-vault` for secrets, buckets `traced-db-backups` (encrypted nightly backups) and `traced-audit-checkpoints`, 7 monitoring alarms. Vercel serves the website and the portal (www.tracedmena.life, pilot gate) and proxies `/api/v1`. Managed only through OCI Run Command (`deploy/oci/vmrun.sh`); no SSH. Record: `docs/deploy/oci-plan.md`, `docs/deploy/oci-hosting-report.md`. The earlier Google Cloud plan (Cloud Run/Cloud SQL, `docs/architecture.md`, `docs/deploy/phase-8-preparation.md`) is superseded.
- **Do not introduce** AWS, Supabase, Render or new frameworks.

## 4. Non-negotiable rules
- **Existing public TRACED pages:** preserve branding, content, animations and EN/AR/RTL. The only permitted changes are the account-link patch (`scripts/patch-traced-account-links.mjs`). `npm run check:portal` must pass.
- **Laboratory privacy (Phase 6, amended by Phase 9 D12 on 29 Nov 2026):** the lab single-sample views (`POST /lab/samples/scan`, `POST /lab/samples/action`) return operational data plus **only** `patientAge` (whole years; `approximate: true` for birth-month records; never months) and `patientGender` (`male`/`female`, labelled **Gender / الجنس** as on the registration form), fixed by `LAB_SAMPLE_KEYS`. The lab lists (dashboard, history) carry neither. Never a name, any birth date/month/year, ID numbers, contacts, address, guardian data, questionnaires or consent responses (canary test in `custody.test.ts`).
- **Collection-staff privacy:** staff may receive only the patient's **age and gender** plus operational data (tracking ID, sample type, branch, QR validity, status, identity-verification status, instructions, timestamps, custody info). Never send names, email, phone, DOB, national ID/Iqama, nationality, address, or account-holder or guardian data. Enforce this with **server-side response allowlists**, in every endpoint, statistic, error and log.
- **Customers** see only their own data. **Admins** see personal data only through permission-checked, audited endpoints. **Auditors** do not get patient personal data. PII exports need `report.export_pii`.
- **Tracking ID** `TRC-SA-MM/YY-XXXXX` (Asia/Riyadh, monthly atomic sequence). Preserve the engine. It is not a credential.
- **QR tokens:** 256-bit random, never logged, never contain personal data or the tracking ID.
- **Client IP:** never trust the leftmost `X-Forwarded-For`; use `server/src/lib/client-ip.ts` and `TRUSTED_PROXY_HOPS`.
- **Migrations:** never edit an applied migration; add a new numbered one (latest: **0018**; 0014 reports, 0015 identifiers, 0016 kit inventory, 0017 preferred branch, 0018 consent pack + questionnaire). Applied: `traced_preview` 0001–0018, production `traced` 0001–0011 (0012/0013 reach production only with the owner's authorisation). Allocate the tracking ID before any audit write; the lock order is registration → patient → session/token → audit.
- **Provisional content** (consent text, collection instructions, identity verification) is not approved for production. Production config refuses provisional content and `DEV_IDENTITY_VERIFICATION`.
- **Committed evidence:** screenshots must never show decodable QR tokens, MFA secrets or recovery codes. The E2E `shot` helpers redact QR codes automatically (`server/test/e2e/redact-qr.ts`), and a test enforces it.
- **Phase 7 security rules:** evidence tables are INSERT + SELECT only for the runtime role (`server/sql/production-roles.sql`; re-run `db-roles.test.ts` after any migration that adds a table and extend the grants). Personal-data exports only through `POST /admin/exports/personal-data` (super admin, fresh TOTP, reason, limits, audited, never stored). Integrity: signed checkpoints + verification (`docs/security/audit-integrity.md`); never "fix" data after a failed verification. Camera browser tests use `cameraPage()` (one Edge instance per camera video). Screenshots are redacted in memory before writing.
- **Public website on Vercel (owner-authorised 2026-11-27):** https://tracedlife.vercel.app (team `linus-bio-mena`, project `tracedlife`, Git-connected, production branch `main`). Only the public pages are deployed: `vercel.json` runs `node scripts/build-public-site.mjs` (portal pages and `/portal` excluded, header Account link hidden) and serves `.vercel-public`; `.vercelignore` uploads only `dist/`, that script and `vercel.json`. Manual production deploy from the repo root: `vercel deploy --prod --scope linus-bio-mena`. Do not deploy the portal until its backend exists.
- **Phase 9 Stage B:** `PILOT_REGISTRATION_PHASE9` (month/year birth, optional mobile) is pilot-only; never set it in production; migration 0013 is on `traced_preview` only until the owner authorises production.
- **Phase 9 D12 (29 Nov 2026):** deployed to the pilot (`traced-api:3e5c26e`, `dpl_HsiwsisDarGoeF8HEbHh7zmzTMgu`). The deployed journey (`deploy/oci/e2e/preview-journey.mjs`) asserts the lab allowlist; upload journey files to `ops/` before `vm_13`/`vm_28`. Always pass `traced_preview` to `vm_02_migrate.sh` for pilot builds (its default database is production).
- **Phase 9 Package 1 (29 Nov 2026):** lab PDF reports. `PILOT_REPORTS` is pilot-only (refused in production); pilot files are AES-256-GCM on the server disk (`/var/lib/traced/reports`), synthetic only. Unsafe/infected files are never stored; unscanned files stay quarantined; identity found → quarantined; inconclusive → pending review. No route returns a report file to admins or the lab. Production storage needs the owner's approval of an exact B11 configuration first. Report content never goes to external services.
- **Phase 9 identifiers (30 Nov 2026, I1–I8):** Order ID = existing tracking ID (never a second generator); Customer ID issued once by `issue_customer_code()`; Kit IDs only via `generateKits()`/`allocate_kit_range()`; Partner ID and LIS ID are entered, never generated, corrected only by superseding with a reason; imported partner branches stay inactive with TRACED flags off until the partner confirms; expanded lab/partner views only behind production-refused pilot switches.
- **Pilot ClamAV (30 Nov 2026):** container `traced-clamav` (systemd `traced-clamav.service`, from `vm_29`) joins `traced-db` (API access) AND its own `traced-clamav-egress` network for signature updates only; never put PostgreSQL or the API on the egress network. Status: `vm_33_clamav_status.sh`. Upload journeys + the branch CSV to `ops/` before `vm_13`/`vm_28`/`vm_32`.
- **Kits + directory (30 Nov 2026):** kits are allocated only to active branches with a TRACED flag; never activate or flag the 83 imported Wareed branches without the partner's confirmation. The customer directory preview (`PILOT_BRANCH_DIRECTORY`) routes orders to [DEV] test branches and must never show [DEV] names to customers. Never commit screenshots with decodable kit QR codes.
- **Consent pack (30 Nov 2026):** `server/src/content/consent-pack/` holds the exact EN/AR text of LBM-TRC-CON-001 **draft r1** (never present it as approved v1.0; the source PDF is never committed). Any wording change is a NEW revision (the stored text is checksummed and immutable). `PILOT_CONSENT_PACK` is pilot-only. Lifestyle answers (incl. Q10 health) are admin-only and encrypted; staff see eligibility flags only.
- **Phase 9 Stage C/D:** design in `docs/phase-9/stage-c-d-design.md`; do not build new custody transitions, identity verification, report release, Oracle buckets or IAM until the owner approves §16; lab must never see identity, questionnaires or consents.
- **Phase 9 (29 Nov 2026):** public-page changes are allowed only as owner-requested branding (logo, footer attribution, Arabic-only landing, collection cards) via `scripts/patch-traced-brand.mjs`; Stage A was reviewed and published on 29 Nov; publish further landing changes only after owner review; never change approved consent-pack wording (LBM-TRC-CON-001) without written DPO + Medical Director approval.
- **Phase 8F (29 Nov 2026):** the pilot API image is recorded in `docs/HANDOVER.md` (`e035127` at 8F, since replaced); production migrations only with owner authorisation. Pilot image changes: `vm_23_preview_set_ref.sh`; back up the pilot DB first with `vm_22_preview_backup.sh`.
- **Phase 8E (28 Nov 2026):** approved consents are loaded only with `publish-consent` (`docs/deploy/consent-publishing.md`) and only with the owner's real approved texts and references; never synthetic or provisional texts into production. Identity verification: proposal only until approved.
- **Phase 8D (28 Nov 2026):** the release gate is `docs/deploy/production-release-readiness.md`. Never run the production switch (`vm_07 … production`), remove the pilot gate, or enable real registration/collection without the owner's explicit final approval.
- **Restricted pilot (28 Nov 2026):** live on www.tracedmena.life behind the pilot gate, preview DB, captured mail; final UAT report `docs/deploy/final-user-acceptance-report.md`. Claude never types passwords on www (not a test-labelled host): the owner types them in the browser pane. Synthetic UAT links come from `vm_18_captured_link.sh`.
- **Phase 8 hosting is Oracle Cloud** (tenancy `karamait`, region me-riyadh-1, compartment `TRACED`; record and plan in `docs/deploy/oci-plan.md`). **No paid OCI resource (VM, volume, bucket, vault, network, database) may be created without the owner's approval of the exact configuration and cost.** All database records, backups and audit evidence must stay in Saudi Arabia. Scripts: `deploy/oci/` (README has order and test status). Server `traced-app-1` runs (Riyadh); the database is live and verified (`docs/deploy/oci-hosting-report.md`). Phase 8C: the API runs at https://api.tracedmena.life in **restricted-preview mode** (synthetic DB `traced_preview`); Caddy forwards `/api/v1` only with the Vercel proxy secret. Never point the preview at `traced`; switch to production mode only after the release gate (`docs/deploy/phase-8c-report.md`). **Since 28 Nov the restricted pilot runs on https://www.tracedmena.life** behind the middleware pilot gate (all hosts, by path; branded access page + signed HttpOnly cookie + API rate limit; launch = `TRACED_PILOT_GATE=off` AND `TRACED_LAUNCH_APPROVED=yes`); production deploys use `vercel deploy --prod` from the reviewed checkout (`docs/deploy/www-pilot-rollout.md`). Never create another instance, change shape/region, or retry in bursts. Do not delete the empty Google project `traced-production`. Nothing may be deployed or changed on Vercel without explicit authorisation. Dates in tests and filters are Riyadh calendar dates (`riyadhToday()`), never `toISOString().slice(0, 10)`.
- **Windows E2E:** never stop the dev database (`postgres.exe -D …\.dev-db\data`). An orphaned test `io_worker` (parent gone) no longer blocks runs; stop it only with the owner's OK.
- Do not claim anything is done unless it is implemented **and tested**. Keep verified results separate from assumptions.

## 5. Git authorisation
- **Allowed without asking:** commit and push completed, tested work to `feature/traced-portal`.
- **Before every push:** confirm the branch; review the diff; run `npm run typecheck`, `npm test`, `npm run check:portal` (plus `npm run test:e2e` for UI changes); scan for secrets; make sure `.env`, `.dev-db/`, `.dev-mail/` and `test-results/` are excluded; confirm the push triggers no deployment (see `docs/HANDOVER.md` for the last check).
- **Never:** push or merge to `main`, force-push, rewrite history, change repository visibility, provision paid resources, set production credentials, run production migrations, deploy, or start an unapproved phase.
- Repo-local identity is already configured (`git config user.*` in the repo); don't change it.

## 6. Commands
| Task | Command |
|---|---|
| Local DB / API (+ static site on :8787) | `npm run dev:db`, then `npm run dev` |
| Typecheck | `npm run typecheck` |
| Unit + integration tests (real PostgreSQL) | `npm test` |
| Browser tests (Edge, simulated camera, port 8791) | `npm run test:e2e` |
| Local dev DB online backup + restore test (before any local upgrade) | `npm run dev:db-backup` |
| Performance run (synthetic, throw-away cluster) / backup drill | `npm run test:perf` / `npm run drill:backup` |
| Leftover test PostgreSQL workers (dry run; `--yes` only with the owner's OK) | `node scripts/cleanup-orphan-test-postgres.mjs` |
| Portal shells / nav patch | `npm run build:portal` / `npm run check:portal` |
| Create staff | `npm run create-user -- --email … --role collection_staff --name "…" --branch DEV-RUH-01` (or invite from the admin portal) |
| Local synthetic test accounts (one-time links, no stored passwords) | `npm run dev:test-accounts` (see `docs/manual-testing.md`) |
| Bootstrap the first super admin | `npm run create-user -- --email … --role super_admin --name "…"`, then sign in at `/traced/admin/sign-in/` and set up two-step verification |

More detail: `docs/development.md`.

## 7. Phase workflow
The user approves each phase separately. At the end of a phase: write `docs/phase-N-report.md`, update the handover files, commit and push (if safe), and **stop and wait for approval** before starting the next phase.
