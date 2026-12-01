# TRACED: Development Progress (evidence-based)

Last updated: 2026-12-01 (migration 0025 LinusBio MENA central inventory deployed to the pilot; live 203/203 + 21/21). Earlier: 2026-11-28.

| Phase | Scope | Status | Evidence |
|---|---|---|---|
| 0 | Inspection, architecture, roadmap | Complete | `docs/phase-0-report.md` |
| 1 | Auth, RBAC, audit, DB foundation | Complete | `cdcb44d`, `docs/phase-1-report.md` |
| 2 | Customer portal | Complete | `cdcb44d`, `docs/phase-2-report.md` |
| 3 | Tracking IDs, QR, email outbox | Complete | `66d4b00`, `docs/phase-3-report.md` |
| 4 | Collection staff portal, scanner, collection | **Complete for its scope** (physical devices pending) | `2debbf1`, `docs/phase-4-report.md`; re-verified 2026-11-26 |
| 5 | Authorized admin portal (+ trusted-proxy fix) | **Complete for the approved scope** | `898705e`, `405a1f0`, `b49a84d`, `9b4c3c2` + finalisation commit; `docs/phase-5-report.md` (200 unit + 22 browser tests) |
| 5A | Stage A: manual-testing preparation, login links, role routing | **Complete** | Stage A checkpoint commit; `docs/manual-testing.md` |
| 6 | Physical sample labels and chain of custody | **Complete for the approved scope** (printer/devices untested) | `9f39578` + final Phase 6 commit; `docs/phase-6-report.md` (216 unit + 27 browser) |
| 7 | Security hardening and production readiness | **Complete (local only)**; nothing provisioned | `91ea577`…`8682bb3` + docs commit; `docs/phase-7-report.md` |
| 8 | Production infrastructure and deployment | Oracle server + DB (8A/8B) done; **8C restricted preview live**: HTTPS API, Resend, jobs, monitoring, Vercel preview (proxy secret pending); production switch after the release gate | `docs/deploy/phase-8c-report.md`, `oci-hosting-report.md` |

| CI | LinusBio MENA central inventory, international shipment, laboratory two-scan workflow (migration 0025) | **Deployed to the restricted pilot** (manual UAT pending; physical scanners untested) | `50fa173`, `docs/milestone-k/central-inventory-mena.md`; backend 460/460, e2e 33/33, live 203/203 + 21/21 |
## Current phase
**30 Nov (latest, Account 2):** Milestone 6 (final technical milestone) done and DEPLOYED to the restricted pilot (169/169 + 21/21). All remaining production blockers are external approvals, physical tests, production storage and the production switch (`docs/milestone-6/production-readiness.md`).

**30 Nov (latest, Account 2):** Milestone 5 implemented, tested (418/418, e2e 33/33, local browser check) and DEPLOYED to the restricted pilot (journeys 167/167 + 21/21). Next: Milestone 6 (final testing, security, production readiness) after the pilot deploy.

**30 Nov (latest):** Milestone 4 built and tested locally (391/391); pilot deploy waits for the Oracle sign-in. **FINAL permission rules (owner, 30 Nov 2026; supersede all earlier ones):** Collection staff = completion indicators only (never consent choices, signatures or questionnaire answers; `questionnaire.read_sample` removed from the role). Laboratory = authorised questionnaire questions and answers (A + B, synthetic pilot), NO consent information, no name/birth data/contacts. Authorised admin = complete records according to permissions. Home-visit coordinator (new role) = the only partner role that sees minimum customer contact data.

**30 Nov (latest):** Package 2C (customer orders, order email, partner kit linking, read-only consent visibility) live in the pilot (`fec91bf`, `dpl_FXZ4HANUVDZhBMVtEhQUYai1QSsc`), verified 112/112 + 21/21. Next: Milestone 4 collection alignment.

**30 Nov (later):** consent pack draft r1 + questionnaire live in the restricted pilot (`952397a`, `dpl_7jsT8e7yPsgTxpHPUcsRNPZ3gP2A`), verified 101/101 + 21/21. Next: Milestone 3.

**30 Nov:** Milestone 2 consent pack LBM-TRC-CON-001 draft r1 (C1–C4, O1–O3, declaration 1/2/4, guardian, e-signature, withdrawal) + Part C questionnaire (encrypted) built and tested locally (375/375); pilot deploy waits for the owner's OCI sign-in. Details: `docs/phase-9/consent-pack-r1.md`.

**30 Nov:** Package 2B + Wareed directory preview live in the restricted pilot (`16c3d5c`, `dpl_GX4UfQCTzC7uLJQNg6o1kPW9jNjV`), verified 98/98 + 21/21. Next: consent/privacy/questionnaire (source files needed).

**30 Nov:** Package 2B (kit inventory) and the Wareed directory preview built and tested locally (361/361), pushed; deploy waits for the Oracle sign-in. Consent/privacy/questionnaire work waits for the approved source files.

**30 Nov:** Packages 1 + 2A deployed to the restricted pilot (`f330b42`, `dpl_HFjnXT7zMBFx79cLCt6o4GosVWFH`), verified 85/85 + 21/21. Next: Package 2B kit inventory.

**Phase 9 Package 2A (30 Nov):** identifier foundation built and tested locally (353/353, e2e 32/32); deploy with Package 1 once the Oracle sign-in works. Next: 2B kit inventory.

**Phase 9 Package 1 (29 Nov):** lab PDF upload + encrypted pilot storage + validation + scan + admin status built and tested locally (345/345, e2e 32/32), pushed `dadec2a`; pilot deploy next.

**Phase 9 Stage C/D (29 Nov):** acceleration plan done (`docs/phase-9/stage-c-d-acceleration-plan.md`); Group 1 (PDF upload, storage, admin reports, My Reports, email, questionnaire, consent, branches) buildable now in the pilot once B1–B14 are answered. Remaining ≈ 214–264 h.

**1 Dec (later): five-identifier correction (D10 final, migration 0024) and the P0 registration fix are complete and verified locally (445/445, 33/33, UAT dry run 124/0); deployment awaits the owner's approval** (`docs/milestone-k/deployment-plan-five-identifiers.md`).

**Milestone K (30 Nov–1 Dec):** Kit ID traceability audit (`d75125b`) → K1 privacy and laboratory isolation (deployed, `09473eb`), K2 report and kit lifecycle + migration 0023 (deployed, `f3ade3a`), K3 central Kit Details (deployed, `c2222e1`), K4 physical Kit ID confirmation and security fixes (committed `581d5d5`, **not deployed**: Oracle session expired). Owner UAT not started. Details `docs/milestone-k/`.

**Phase 9 D12 (29 Nov):** lab Patient age (whole years, ≈ for birth-month records) + Gender, **deployed to the restricted pilot** (backend `3e5c26e`, website `dpl_HsiwsisDarGoeF8HEbHh7zmzTMgu`); journeys 65/65 + 21/21. Stage C/D packages await D1–D11.

**Phase 9 Stage C/D (29 Nov):** design done (`docs/phase-9/stage-c-d-design.md`), awaiting approval; nothing built.

**Phase 9 (29 Nov):** Stage A (brand, footer, Arabic-only landing, cards, branded emails) **deployed 29 Nov** (www + pilot backend `19ca030`). Stage B (month/year, optional mobile) live in the pilot only; Stages C–E pending (`docs/phase-9-impact-assessment.md`).

**Phase 8F (29 Nov):** consent tool deployed and tested on the pilot; identity-verification approach awaits the owner (`docs/deploy/phase-8f-report.md`).

**Phase 8E (28 Nov):** consent publishing tool (migration 0012) built, 314/314 tests; server deployment awaits authorisation. Details: `docs/deploy/phase-8e-launch-blockers.md`.

**Phase 8D (28 Nov):** release preparation done (`docs/deploy/production-release-readiness.md`); production switch awaits owner approval.

**28 Nov:** restricted pilot live on www.tracedmena.life; final real-browser UAT passed for every role (`docs/deploy/final-user-acceptance-report.md`); Sign Out fixed (fddcc9c); tests 302/302. Remaining before real patients: approved consents/instructions, real identity verification, device tests, owner release decision.

Phase 8: Oracle server and database live (27 Nov). Next: API + HTTPS + Vercel integration once decisions D-A…D-H arrive; launch target 1 Dec 2026.

## In progress
- **Milestone 4 corrections** (30 Nov): DEPLOYED to the restricted pilot (`67caff3`, `dpl_GKGFnKwD`; journeys 133/133 + 21/21). Next: Milestone 5. See `docs/phase-9/milestone-4-corrections.md`.
Nothing in progress.

## Remaining before production (beyond Phases 5–8)
The approvals listed in `docs/DECISIONS.md` ("Unresolved"): identity verification, clinical instructions, consent wording, Arabic review, Resend/Vercel data transfer, real branches, device validation, and costs.

## Production readiness
**Not ready.** Nothing is provisioned or deployed. Production collection is deliberately blocked until an approved identity-verification method and approved instructions exist.

## Estimated completion
About **96%** of total development effort (Phases 0–7 + Phase 8 preparation, public website and OCI governance ≈ 365 h of ≈ 375–400 h; remaining ≈ 10–20 h: deployed UI regression, consent-text loader, bug fixes, production switch, launch support). This counts engineering effort only and excludes business, legal and clinical approvals.
