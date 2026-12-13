# Production approval register (30 Nov 2026)

**No item below is approved unless evidence is recorded.** The pilot implements several items for synthetic testing only; that is not approval.

Status values:
- **Open:** no decision.
- **Owner instruction (pilot only):** owner asked for it in the pilot; formal approval missing.
- **Approved:** written evidence recorded.

**Roles:**

| Abbreviation | Role |
|---|---|
| DPO | Data Protection Officer |
| MD | Medical Director |
| LBM | LinusBio MENA management |
| Legal | LinusBio MENA counsel |

## A. Legal and privacy

| # | Item | Status | Needed from | Production impact |
|---|---|---|---|---|
| A1 | "Gender / الجنس" instead of "Sex at birth" (pack amendment r1-1) | Owner instruction (pilot only) | MD + DPO | Consent text and lab field label |
| A2 | Removal of Declaration item 3 (accuracy) (r1-2) | Owner instruction (pilot only) | DPO + Legal | Consent pack wording |
| A3 | Birth month/year instead of a full date of birth (r2-3; conflicts with pack, C3 and the report cover) | Owner instruction (pilot only); refused in production | DPO + MD + laboratory | Registration, lab manifest, report cover |
| A4 | Optional mobile number (pack: required) | Owner instruction (pilot only); refused in production | DPO | Registration; home collection keeps mobile mandatory |
| A5 | Home self-collection (pack: staff collect and check ID) | Owner instruction (pilot only) | MD + DPO + Legal | Custody evidence; adult-only rule |
| A6 | Current residence fields (country, region, city, district, postal code) (r2-2) | Owner instruction (pilot only) | DPO + Legal (Privacy Notice §2) | Data collected |
| A7 | Expanded laboratory view of required and optional questionnaire answers and residence | Owner instruction (synthetic pilot only) | DPO + Legal + MD | **Conflicts with the source pack** (lifestyle answers "not sent to the laboratory"); Privacy Notice §2, §5.1 |
| A8 | Optional lifestyle information shared with the overseas laboratory | Open | DPO + Legal | International transfer of extra data |
| A9 | Expanded geographic disclosure to the laboratory | Open | DPO + Legal | Same |
| A10 | International data-transfer arrangement (SDAIA standard contractual clauses or equivalent) with the US laboratory | Open (no evidence in repo) | Legal + DPO | Required for C3 transfers |
| A11 | Direct customer report delivery in TRACED My Reports (pack C4 says "through the Wareed app") | Open | Legal + DPO + MD | Milestone 5 delivery channel |
| A12 | Authorised partner (Wareed) access to final reports | Open | Legal + DPO + Wareed | Partner viewer roles |
| A13 | Effective date (`[1 December 2026]` placeholder) | Open | Legal | Consent and Privacy Notice |
| A14 | Bracketed 90-day period (`[ninety (90)]`) | Open | Legal | Privacy Notice |
| A15 | Official privacy e-mail (`[privacy email ●]`) | Open | DPO | Part D |
| A16 | Public Privacy Notice publication (public pages show "under review") | Open | Legal + DPO | Public website |
| A17 | Word source of LBM-TRC-CON-001 for exact Arabic text | Open | LBM | Arabic text fidelity |
| A18 | Retention and disposal arrangements (10 years per Part A §7; report files; backups 35 days; audit checkpoints 400 days, unlocked) | Open | DPO + Legal | Retention rules and locks |
| A19 | External processor agreements: Resend (US e-mail), Oracle (Riyadh hosting), Vercel (website and proxy), laboratory | Open (Resend privacy review in `docs/security/resend-privacy-review.md`) | Legal + DPO | Processor contracts |
| A20 | Website cookie consent banner, EN/AR wording and layout (`dist/traced-consent.js` at `e910230`; screenshots `docs/website/consent-screenshots/`) | Approved: owner, 13 Dec 2026 ("Approve the banner") | LBM | Public website consent; not yet live |
| A21 | Privacy Policy section 15 "Cookies and website analytics" EN/AR: essential cookies, optional Google Analytics 4 via Google Tag Manager, what is never collected, cookies and durations, Google as processor, transfer outside the Kingdom, consent and withdrawal, rights (`docs/website/PRIVACY-COOKIE-DISCLOSURE-DRAFT.md`, git blob `288d6a0`, commit `e910230`) | Approved: Legal, as relayed by the owner on 13 Dec 2026 ("Our legal team has approved the privacy disclosures"); the written approval itself is kept by LinusBio MENA | Legal (+ DPO) | Published only together with analytics go-live (`scripts/patch-privacy-cookies-2026-12.mjs`) |

## B. Clinical

| # | Item | Status | Needed from | Production impact |
|---|---|---|---|---|
| B1 | Clinical report-release policy (personalisation required for every report?; physician roster; turnaround) | Open | MD | Real release stays disabled |
| B2 | Adult consultation offer wording and booking contact | Open | MD | My Reports text |
| B3 | Final MENA report cover template (only `LBM-TRC-RPT-COV v1.0` accepted) and the Arabic summary process | Open | MD | Personalisation |
| B4 | Physical collection instructions (home kit, Wareed home, Wareed branch; Saudi booklet localisation) | Open (provisional instructions refused in production) | MD + laboratory | Collection |
| B5 | Laboratory confirmation that birth month/year is sufficient (A3) and of the coded manifest fields | Open | Laboratory | Lab processing |

## C. Operational

| # | Item | Status | Needed from | Production impact |
|---|---|---|---|---|
| C1 | Wareed branch authorisation (83 imported branches inactive, TRACED flags off) | Open | Wareed | Real collection |
| C2 | Laboratory operational acceptance (portal, LIS ID format, upload, flags) | Open | Laboratory | Lab workflow |
| C3 | Physical label validation (45 × 25 mm, 1.7 mL tube, printer, adhesion, curved-surface scan) | Requires physical testing | LBM operations | Kit labels; no bulk procurement before |
| C4 | Physical scanner validation (smartphones, USB scanner) | Requires physical testing | LBM + Wareed | Collection and lab receipt |
| C5 | Real inbox checks for the branded e-mails (Gmail/Outlook, EN/AR) | Requires physical testing | Owner | E-mail deliverability |
| C6 | Production super admins and MFA enrolment | Open | Owner | Launch |
| C7 | Alarm e-mail subscription confirmation | Last recorded PENDING | Owner | Monitoring |
| C8 | Payment and courier services (manual recording only; "Coming soon") | Not in scope | — | None |

## D. Technical (owner decisions)

| # | Item | Status | Needed from |
|---|---|---|---|
| D1 | Production report storage: private Oracle bucket and IAM (B11) | Open | Owner |
| D2 | Audit compartment and retention lock for `traced-audit-checkpoints` | Open | Owner |
| D3 | DMARC policy hardening (reporting address, then quarantine) | Open (DNS change needs authorisation) | Owner |
| D4 | Authoritative Saudi city directory and its licence (city list is a starter list) | Open | Owner + DPO |
| D5 | Production migrations 0012–0022 on `traced` | Not authorised | Owner |
| D6 | Production switch (`vm_07 … production`), pilot gate removal, `TRACED_LAUNCH_APPROVED` | Not authorised | Owner |
