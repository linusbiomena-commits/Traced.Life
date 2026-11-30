# TRACED: Project Context

**What:** TRACED customer registration and chain-of-custody platform for LinusBio MENA in Saudi Arabia (collection partner: Wareed). Customers register patients for a hair-sample test, receive a tracking ID and a secure QR code, collection staff scan the QR at a branch and confirm collection, admins manage operations, and (Phase 6) the physical sample is tracked to the lab.

**Where:**
- Milestone 6 readiness (matrix, approvals, security, runbook, checklists): `docs/milestone-6/`.
- Phase 9 Milestone 5 (report review, release, My Reports, partner viewing): `docs/phase-9/milestone-5.md`.
- Phase 9 Stage C/D design: `docs/phase-9/stage-c-d-design.md`; Wareed directory `docs/phase-9/wareed-branch-directory.csv`.
- Phase 9 Milestone 2–4: consent pack draft r1 `docs/phase-9/consent-pack-r1.md`, orders + kit linking `docs/phase-9/package-2c.md`, collection workflows + FINAL role-permission matrix `docs/phase-9/milestone-4.md`.
- Phase 9 source documents: consent pack LBM-TRC-CON-001 v1.0, sample report (LBM-TRC-RPT-COV v1.0), US booklet LBL-027-V0; assessment `docs/phase-9-impact-assessment.md`. Public landing is Arabic-only (`/ar/traced/`).
- Pilot API version and per-database migration status: `docs/deploy/phase-8f-report.md` §1.
- Phase 8E launch blockers: `docs/deploy/phase-8e-launch-blockers.md`; consent loading guide: `docs/deploy/consent-publishing.md`.
- Release gate and production procedure: `docs/deploy/production-release-readiness.md`.
- Restricted pilot (28 Nov 2026): https://www.tracedmena.life; portals and `/api/v1` behind the pilot gate, API on Oracle Cloud Riyadh in preview mode (`traced_preview`). UAT: `docs/deploy/final-user-acceptance-report.md`.
- Public site: https://linusbiomena.vercel.app/traced/ (the existing static site; its pages must be preserved)
- Repo: `linusbiomena-commits/Traced.Life`. Development happens on `feature/traced-portal`; `main` is production and must never receive direct pushes.
- Local: `http://localhost:8787` (API + static site), customer portal `/traced/account/`, staff portal `/traced/staff/` (incl. Samples), admin portal `/traced/admin/`, laboratory portal `/traced/lab/`.

**Layout:**
| Path | Contents |
|---|---|
| `dist/` | Static site (byte-exact) plus generated portal shells under `traced/{account,staff,admin,lab,c,s}` and `ar/traced/...`; portal JS/CSS in `dist/portal/` |
| `server/src/` | Hono app: `modules/{auth,accounts,rbac,audit,registrations,consents,tracking,qr,collection,custody,mail,admin,dev}`, `middleware/`, `db/`, `cli/` |
| `server/migrations/` | `0001`–`0020` (checksummed; never edit applied ones). Pilot `traced_preview` 0001–0020 applied, production `traced` 0001–0011 |
| `server/test/` | Vitest suites (real embedded PostgreSQL) and `e2e/` Playwright specs |
| `scripts/` | Portal page generator and account-link patcher |
| `docs/` | Phase reports, architecture, identity verification, device testing, audit hardening, handover files |

**Identifiers (Phase 9, `docs/phase-9/identifier-architecture.md`):** Kit ID `TRC-SA-00001` (physical, admin-generated), Customer ID `CUS-SA-00001`, Order ID `TRC-SA-MM/YY-XXXXX` (= tracking ID), external Partner ID, external LIS ID.

**Roles:** customer, collection_staff, lab_operator, admin, super_admin, auditor (see `server/migrations/0003_seed_roles_permissions.sql`).

**Key documents:** `docs/architecture.md` (GCP plan), `docs/development.md` (developer guide), `docs/identity-verification.md`, `docs/device-testing.md`, `docs/audit-hardening-plan.md`, `docs/phase-{0..7}-report.md`, `docs/security/`, `docs/deploy/` (current hosting plan: `docs/deploy/oci-plan.md` on Oracle Cloud Riyadh; Google plan `phase-8-preparation.md` superseded), `docs/manual-testing.md`, `docs/phase-5-plan.md`.

Idea and business ownership: LinusBio MENA. Volume expectation: about 100 registrations per month initially.
