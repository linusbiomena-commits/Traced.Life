# TRACED: Decision Register

Last updated: 2026-11-26 (Phase 5 approved and implemented). Only **Approved** items may be treated as settled. Anything else needs the owner's explicit approval.

## Approved
| # | Decision | Source |
|---|---|---|
| A1 | Stack: static site + generated portal pages; Hono/TypeScript/Node backend; PostgreSQL (embedded locally, Cloud SQL in prod); `qrcode` 1.5.4; `@zxing/browser` for scanning; Resend Free behind the mailer/outbox; Playwright on Edge | Master handover §5 |
| A2 | Production target: Vercel (frontend) + Cloud Run + Cloud SQL + Secret Manager + Cloud Scheduler, region me-central2, dedicated GCP project, budget SAR 60–110/month. **Not provisioned.** | Master handover §6 |
| A3 | No AWS, Supabase or Render | Master handover §5 |
| A4 | Tracking ID `TRC-SA-MM/YY-XXXXX`, Asia/Riyadh, monthly sequence, no reuse | Phase 3 |
| A5 | 256-bit random QR token; QR carries no personal data or tracking ID; no automatic expiry; active until collected, cancelled, revoked or replaced | Phase 3–4 |
| A6 | QR revocation allowed for the customer (own registration), admin (reason required) and super admin; refused for staff, lab operator and auditor | Phase 4 |
| A7 | Collection staff receive only patient age and gender plus operational data; enforced by server allowlists | Master handover §7 |
| A8 | Six roles and the Phase 1 permission catalogue are preserved | Phase 1 |
| A9 | No National ID, Iqama or nationality in the initial implementation; account holder must confirm 18+; no arbitrary minimum patient age | Phase 2 |
| A10 | Header label "My Account" / "حسابي", person icon on mobile; footer Account link points to the local portal | Phase 2 |
| A11 | Standing authorisation: commit and push tested work to `feature/traced-portal`; never `main`, never deploy | Master handover §23 |
| A12 | Phase 5 (admin portal) approved, with the trusted-proxy fix first | Owner, 2026-11-26 |
| A13 | Branch transfers before collection by authorised admins: reason, from/to, who, when, audit, sessions invalidated, customer notified, tracking ID kept | Owner, 2026-11-26 |
| A14 | Only the super admin approves/publishes collection instructions; admins prepare drafts (new permission `instructions.draft`). Publishing in the app is not clinical approval | Owner, 2026-11-26 |
| A15 | PII exports: super admin only, fresh MFA, reason, date limits, audit, CSV-injection safe. **Deferred to Phase 7**; non-identifying operational CSV allowed in Phase 5 | Owner, 2026-11-26 |
| A16 | Admin search by patient name, customer name, email, mobile, tracking ID; audited without readable terms | Owner, 2026-11-26 |
| A17 | Customer account actions: resend verification, lock, unlock (reasons, audit). No deletion or unrestricted deactivation | Owner, 2026-11-26 |
| A18 | Admin patient corrections before collection only, with reason and encrypted history | Owner, 2026-11-26 |
| A20 | Phase 5 finalised (owner, 2026-11-26); committed evidence must never contain decodable QR tokens, MFA secrets or recovery codes | Owner, 2026-11-26 |
| A21 | Stage A: Staff/Admin login links on the customer sign-in page; local test accounts only via one-time links (no stored passwords, MFA unchanged) | Owner, 2026-11-26 |
| A22 | Phase 6 approved: physical sample ID `TRC-SA-MM/YY-XXXXX-SXX` (keeps the registration tracking ID); separate secure sample QR; scans never change status by themselves; 50×30 mm configurable label without personal data; append-only custody events with a server-enforced matrix; packaging/dispatch by branch staff; **no transport portal** (dispatch record + independent lab receipt); minimal lab-operator portal with MFA and no patient identity; rejection with provisional reason categories; admin-authorised recollection with new sample ID/QR and fresh identity verification; customer timeline; admin custody management; no report upload or LIS integration | Owner, 2026-11-26 |
| A23 | Phase 6 implementation choices: sample ID reuses `samples.sample_code`; `in_transit` reserved (no transport accounts, no fabricated custody); recollection issues a new customer QR (spent QR never reactivated); customer status emails behind `CUSTOMER_STATUS_EMAILS` (off until wording approved); report availability is status-only | Phase 6 |
| A24 | Phase 7 approved (owner, 2026-11-26) and implemented locally: migrations 0010–0011 additive; PII export super admin only with fresh TOTP; MFA reset by super admin only; Cloud Scheduler OIDC recommended for production; deployment templates kept under `docs/deploy/` (not repo root) | Owner / Phase 7 |
| A25 | Phase 7 accepted; Phase 8 **preparation** approved (owner, 2026-11-27). Architecture fixed: Vercel frontend, Cloud Run backend, Cloud SQL PostgreSQL in me-central2, Resend Free (subject to privacy approval), Secret Manager, Cloud Scheduler, Cloud Monitoring/Logging, GitHub; no AWS/Supabase/Render. Separate project "TRACED Production" on the existing company billing account; budget SAR 110 with 50/80/100% alerts (alerts never shut services down). No provisioning or public deployment until infrastructure, pricing and release decisions are approved | Owner, 2026-11-27 |
| A26 | Orphaned test PostgreSQL workers stay running for now; cleanup only with `--yes` and authorisation | Owner, 2026-11-26 |
| A27 | Public website (no portal) deployed to Vercel project `tracedlife` (team `linus-bio-mena`) | Owner, 2026-11-27 |
| A28 | Google Cloud abandoned for TRACED: Dammam (me-central2) refused for the available billing account (CNTXT access not granted). Empty project `traced-production` kept, not deleted | Owner, 2026-11-27 |
| A29 | Hosting on **Oracle Cloud**, tenancy `karamait` as the central KaRama IT account; region me-riyadh-1 (Jeddah alternative); one compartment `TRACED` only for now; cost tags `KaRamaIT.Project/Environment/CostCenter`; budget SAR 110 incl. VAT (EUR 23.25) with 50/80/100% + forecast alerts; no paid resources before approval of exact configuration and cost | Owner, 2026-11-27 |
| A30 | OCI hosting configuration and cost approved (`docs/deploy/oci-plan.md`); server launch paused after Out of host capacity; owner requested the Pay As You Go upgrade; no shape or region change | Owner, 2026-11-27 |
| A31 | Launch target 1 Dec 2026 (owner); security not traded for the date; restricted pilot with synthetic data if real-patient approvals are outstanding. Oracle A1 server launched after the Pay As You Go upgrade; SCCC kept as an assessed (not opened) backup | Owner, 2026-11-27 |
| A32 | Phase 8C approved: API at https://api.tracedmena.life; Resend with sender `TRACED <info@tracedmena.life>` and reply-to info@tracedmena.life (Tokyo sending region, privacy approval pending); restricted Vercel preview; monitoring alerts to info@karamaitco.com. Preview runs on a separate synthetic database `traced_preview` | Owner, 2026-11-27 |
| A33 | Restricted pilot only: two-step verification optional for sign-in (`PILOT_MFA_OPTIONAL`, refused in production); fresh MFA kept for personal-data export and other sensitive operations; the MFA super admin UAT test skipped at the owner's request (28 Nov). The export step-up was **not** relaxed | Owner, 2026-11-28 |
| A34 | Phase 8D: scope frozen; production switch, gate removal, real registration and collection only after explicit final approval. Proposals awaiting approval: consent release CLI (§4.3), identity-verification option (§5), TRACED-Audit compartment and lock timing (§9) | Owner, 2026-11-28 |
| A35 | Phase 8E (owner): consent publishing as a server-side command (no UI), built with migration 0012; reuse the existing instruction publishing; staff-led identity verification to be reviewed as a proposal first (not implemented); audit compartment/IAM/lock need separate approval | Owner, 2026-11-28 |
| A36 | Phase 8F (owner): consent tool deployed to the restricted pilot only (migration 0012 on `traced_preview`); production migration later with separate authorisation; single designated laboratory kept; Option A (blind match) under consideration, not approved for development | Owner, 2026-11-28/29 |
| A37 | Phase 9 (owner): TRACED MENA logo, LinusBio MENA / KaRama attribution footer, Arabic-only public landing page, three collection methods (home kit, Wareed home collection, Wareed branch). Approved consent pack LBM-TRC-CON-001 v1.0 is the source of truth; conflicts K1–K12 need DPO + Medical Director written approval. Landing changes are published only after owner review | Owner, 2026-11-29 |
| A39 | Phase 9 Stage C/D (owner): design approved for work; lab PDF upload, lab sees age + sex at birth only, questionnaires hidden from lab, automatic delivery design. New custody transitions, identity mechanisms, release policies, Oracle resources and IAM need approval of `docs/phase-9/stage-c-d-design.md` §16 first | Owner, 2026-11-29 |
| A40 | Phase 9 D12: lab sees **Patient age + Gender only**. Age = whole years (months omitted because years + months on a known date reveal the birth month/year); ≈ for birth-month records. **Owner correction 29 Nov: the label is "Gender" / "الجنس", the same as the registration form (not "Sex at birth")**; API key `patientGender` (same as the staff view; the never-deployed `sexAtBirth` key is removed); stored values unchanged (male/female), no schema change. Age/gender only on single-sample views, not on lists | Owner, 2026-11-29 |
| A41 | Phase 9 B1–B14 approved for RESTRICTED PILOT development (owner, 29 Nov) with conditions: synthetic content only; home self-collection never shown as staff-verified; minors' home kits off until clinical approval; B6 measure CPU/RAM/scan time/API+PostgreSQL impact and keep unscanned files quarantined; B7 name matching alone is not proof, inconclusive → pending review, no external AI/document services; B8 encrypted on-server storage for synthetic PDFs only with quota, disk monitoring, backup/restore test, temp cleanup; B9 roles granular, ordinary admins never open PDFs/answers; B10 manual release first, automatic only after the policy is approved and tested, no AI interpretation; B11 architecture only, no bucket/IAM until the owner approves an exact configuration and costs; B12 manifest never via the lab portal, lifestyle answers never leave KSA, transfers need DPO + contractual channel; B13 no courier APIs or payment gateway. Packages 1–6 order; each package: tests, push, pilot backup, pilot deploy, verify, handover | Owner, 2026-11-29 |
| A42 | Package 1 implementation choices: PDF checks run in a worker thread (pdf.js 4.10.38, native canvas addon blocked, 30 s / 384 MB); any image or scanned page → pending review (an allowlist for the lab's fixed template images can come once the real template is known); identity matches (patient/guardian name EN/AR, customer e-mail, phone, full birth date, also in metadata, hidden text, annotations, form values, file name) → quarantine; generic ID/phone/e-mail patterns → review; infected or unsafe files are refused and never stored; scanner unavailable → stored quarantined, admin rescan; privacy review of pending files waits for the reviewer roles (Package 5). Chunks are 2 MiB (≈ 2.8 MB base64) in JSON so the existing CSRF/JSON rule and Vercel's body limit both hold | Claude, 2026-11-29 |
| A43 | Owner's consolidated instruction (30 Nov): five independent identifiers (Kit `TRC-SA-00001` permanent physical QR; Customer ID; Order `TRC-SA-MM/YY-XXXXX`; external Partner ID; external LIS ID), admin kit inventory, partner organisations (Wareed first), order-level consent, expanded partner/lab views (initials, linked IDs, consent, questionnaires; pilot only, synthetic), partner final-report access. Supersedes earlier Kit ID and lab-view rules (D12 view stays the production default until amendments). Customer ID format and backward-compatibility strategy to be confirmed before migration (I1–I8) | Owner, 2026-11-30 |
| A44 | I1–I8 approved (owner, 30 Nov): Customer ID CUS-SA-00001 at email verification (deterministic repeatable backfill); Order ID = existing tracking ID; Kit ID TRC-SA-00001 (labelled "KIT", distinct from Order IDs); atomic kit counter without sacrificing reliability; historical sample IDs kept as custody keys; Wareed first partner, [DEV] branches attached, 83 directory branches imported with flags off; one synthetic laboratory; expanded views pilot-only behind production-refused switches. Implementation: counters are single-row locks (consecutive per batch, never reused); external Partner/LIS IDs corrected only by superseding with a reason; LIS entry needs a laboratory assignment | Owner + Claude, 2026-11-30 |
| A45 | Owner instruction (30 Nov): Package 2B first, then customer portal corrections (Wareed directory, approved Privacy Notice, C1–C4/O1–O3 consent, digital questionnaires) moved forward. Implementation: directory preview behind PILOT_BRANCH_DIRECTORY with routing to synthetic test branches (real branches never activated); kit allocation only to active TRACED-authorised branches; [DEV] branches are the authorised pilot branches; kit label screenshots with decodable QR codes are not committed | Owner + Claude, 2026-11-30 |
| A38 | Phase 9 Stage B (owner): birth month + year (no day) and optional mobile, pilot only (`PILOT_REGISTRATION_PHASE9`, refused in production); an uncertain minor (18th-birthday month) is never treated as an adult | Owner, 2026-11-29 |
| A19 | Client IP: count trusted proxy hops from the right (`TRUSTED_PROXY_HOPS`, optional CIDRs / proxy secret); production must set it explicitly | Phase 5 milestone 1 |

## Proposed / awaiting approval
| # | Item | Notes |
|---|---|---|
| M4-1 | FINAL visibility: collection staff indicators only; laboratory questionnaire without consent; admins by permission; home-visit coordinator role for contact data | Owner instruction 30 Nov 2026; implemented in API (0020 removes `questionnaire.read_sample` from collection staff, grants lab both questionnaire permissions) |
| M4-2 | Expanded laboratory questionnaire (incl. lifestyle answers) for overseas laboratory | Synthetic pilot only; real patients need DPO + legal + clinical approval (approved pack keeps lifestyle in KSA) |
| M4-3 | Home self-collection (adults only) and customer-declared collection | Pilot only; legal/clinical approval (K3) |
| M4-4 | 45 × 25 mm tube label | Not physically validated (owner trial on 1.7 mL tube) |
| M2-4 | Pilot keeps birth month + year (no day) vs the approved pack asking day/month/year | Owner confirmed for the pilot 30 Nov; formal approval needed before production |
| M2-5 | Pack placeholders: effective date, [90] days, Part D privacy email | Open; not invented |
| M2-1 | Consent pack r1-1: "Sex at birth" → "Gender"/"الجنس" in the pack and questionnaire | Owner requested; needs DPO + Medical Director confirmation (lab reference group). `docs/phase-9/consent-pack-r1.md` |
| M2-2 | Consent pack r1-2: remove Declaration item 3 (accuracy); C3 (US transfer) kept | **Interpretation confirmed by the owner 30 Nov**; legal confirmation still needed for production |
| M2-3 | Publish the privacy notice on the public website | Draft r1 shown only in the gated portal until approved |
| B1–B14 | Phase 9 Stage C/D decision sheet (consent model, collection methods + statuses, home mobile rule + no minor home kits, identity, interim Kit ID, ClamAV on demand, leak check, pilot encrypted report storage, roles, release policy with personalisation, production bucket config, manifest, home-kit hand-over, build order) | `docs/phase-9/stage-c-d-acceleration-plan.md` §3, recommendations included |
| P1 | OCI hosting configuration and cost; O1 Pay As You Go upgrade / company account; O2 A1 capacity; O3 TRACED-Audit sibling compartment; D9 API host name/DNS; recovery point (24 h vs WAL archiving) | `docs/deploy/oci-plan.md` §8–§9 |
| P7 | F-03: keep or purge historical screenshots with synthetic test QR tokens (history rewrite) | `docs/security/security-assessment.md`; keeping recommended |
| P8 | Data retention periods | `docs/security/privacy-review.md` §4 |
| P2 | Make GitHub repo `linusbiomena-commits/Traced.Life` **private** | Currently public; recommended |
| P3 | Identity-verification method per scenario (adult, child + guardian, dependent) | `docs/identity-verification.md`; production collection blocked until decided |
| P5 | API routing: Vercel rewrite vs. direct Saudi-hosted API domain | `docs/architecture.md` §2 |
| P6 | Exact proxy chain in production (`TRUSTED_PROXY_HOPS` 1 or 2; Vercel proxy secret) | `docs/architecture.md` §2a; verify in Phase 8 |

## Unresolved (business, legal or clinical; not technical)
- **M4c (30 Nov):** residence fields, expanded lab geographic access and numbered customer headings are pack revision 1.0-r2 amendments awaiting owner/DPO/legal/clinical approval; Privacy Notice §2 table, §5.1 and the Part C section-2 intro ("not sent to the laboratory") need legal updates; the Saudi city list is an unverified starter list (GASTAT/SPL licensing to check). Not international-transfer approval.
1. Official production sending domain.
2. Resend US data processing and storage (PDPL / cross-border transfer).
3. Vercel data transit if `/api` is proxied.
4. Approved consent and privacy wording (EN + AR).
5. Professional Arabic translation review.
6. Approved clinical hair-collection instructions and checklist.
7. Child and guardian identity verification.
8. TRACED patient eligibility criteria.
9. Real collection-branch data (Wareed).
10. Physical Android, iPhone and USB scanner validation.
11. Final GCP pricing in me-central2; `db-f1-micro` suitability (shared core, no SLA).
12. Backup/restore on Cloud SQL staging and checkpoint bucket lock (Phase 8; local drill and audit hardening done in Phase 7).
13. Production provisioning and deployment authorisation (Phase 8).
14. External GitHub deployment configuration (webhooks need repository-admin access to inspect).
