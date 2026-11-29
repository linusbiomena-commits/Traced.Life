# TRACED Phase 8F: consent tool on the pilot, remaining launch preparation (29 Nov 2026)

**Owner approval (28 Nov):** deploy the consent publishing tool to the **restricted pilot only**.

**Production untouched:**
- the clean database `traced` still has migrations **0001–0011** and 0 consent documents;
- the pilot gate is on, and real registration and collection are disabled;
- nothing merged into `main`, no paid resources.

## 1. Deployment record (29 Nov, Riyadh morning)

| Step | Result |
|---|---|
| Rollback checkpoint | pilot API `REF=15fb0fe`, `MODE=preview`, `DB=traced_preview` (recorded by `vm_22`). Rollback: `vmrun.sh vm/vm_23_preview_set_ref.sh 15fb0fe` (image kept on the server; migration 0012 is additive, so the old code runs on the new schema) |
| Target check before migration | `traced`: 0001–0011; `traced_preview`: 0001–0011 |
| Pilot database backup | `vm_22_preview_backup.sh`: encrypted (gpg AES-256), `db/preview/traced_preview-20261129T055637Z.dump.gpg`, sha256 `5b137312…dabb67`, 117,624 bytes, 34 table entries readable |
| Build | `vm_02_migrate.sh <vault> e035127 traced_preview`: image `traced-api:e035127` (arm64) from commit `e035127` |
| Migration | **0012 applied to `traced_preview` only** ("Applied 1 migration(s): 0012_consent_publishing.sql"); second run applied 0 (checksums verified); `production-roles.sql` re-applied to `traced_preview` |
| Single-database guarantee | `vm_02` migrates only the database named in its argument. The API has `AUTO_MIGRATE=false`, so a restart never migrates. **Verified afterwards:** `traced` still 0001–0011 |
| Switch | `vm_23_preview_set_ref.sh e035127`: healthy after 4 s; running image `traced-api:e035127`, `MODE=preview`, `DB=traced_preview` |
| Public site | `/` and `/traced/` 200; `/api/v1/*` via www 401 (pilot gate); API direct 403 (proxy-secret gate) |

**Migration status per database:**

| Database | Migrations | Consent publishing |
|---|---|---|
| `traced_preview` (pilot) | **0001–0012** | tool deployed and tested |
| `traced` (production) | **0001–0011** | not migrated; needs your authorisation |

## 2. Tests

| Suite | Result |
|---|---|
| Deployed API journey (`vm_13`, on `e035127`): registration, verification, collection, custody, rejection and recollection, admin, auditor, personal-data export with fresh MFA, role refusals, password reset, Arabic email | **61/61** |
| Deployed consent tool (`vm_24`, pilot database, synthetic documents effective 2027-10-25 so pilot users never see them) | **0 failures** (details below) |
| Local typecheck, portal consistency, full unit/integration suite (includes consent tool, registration, admin portal, Sign Out, CSRF, role-authorisation matrix) | **315/315**, typecheck clean, portal check passed (§2.1) |

**Consent tool on the server**, all as the least-privilege `traced_app` role:

**Accepted:**
- dry run of a valid release (4 types × EN/AR), with a checksum per document and **nothing written**;
- publish: **8 approved rows**, each with approval reference, publisher, publication time and effective date;
- **8 `consent.published` audit entries**; audit chain intact.

**Refused:**
- an admin publisher (no `consent.manage`) and an unknown publisher;
- an incomplete release (guardian authorisation missing);
- a provisional version and provisional/placeholder wording;
- target production on the pilot database, which also rejects synthetic content for production;
- a run with neither `--dry-run` nor `--publish`;
- the same version again (no overwrite).

**Protections:**
- historical consent records byte-identical;
- `traced_app` **denied** UPDATE, DELETE and TRUNCATE on consent documents;
- owner-level trigger refuses changes to text, approval reference, and provisional → approved;
- production database untouched.

**Atomic publication** is proven locally: a forced write failure on the last document leaves no document and no audit entry (`consent-publish.test.ts`, 13 tests).

### 2.1 Local regression

29 Nov, on the deployed code plus the atomicity test: `npm run typecheck` clean; `npm run check:portal`: portal and pilot pages up to date, all 56 public TRACED pages patched (public site unchanged); `npm test` **315/315** in 30 files. That run includes:
- consent tool (13);
- customer registration;
- admin portal;
- Sign Out (6 roles);
- CSRF;
- the role-authorisation matrix (every route × 7 roles).

## 3. Collection instruction protection

**Observation:** the trigger `collection_instructions_freeze` (migration 0007) blocks changes to an instruction's **text** (title, steps, checklist, version, language, checksum), but not to its **approval metadata**: `status`, `approval_reference`, `approved_by`, `approved_at`, `effective_from`, `published_by`, `draft_id`.

**Is it a material audit-integrity risk?** Low, but worth closing before production.

**Why low:**
- No application code updates `collection_instructions`, and the runtime role `traced_app` has only INSERT and SELECT, so nothing reachable through the portal or API can change these fields.
- Every publication is also recorded in the hash-chained audit log (`instructions.published` with status and reference). A later edit would contradict the audit trail and be detectable.

**Why still worth closing:**
- Someone with **database-owner** access could turn a provisional version into an "approved" one, or change its approval reference after samples were collected under it. Production would then use it.
- That would be detectable, but it isn't prevented.
- Consent documents are now protected against exactly this (migration 0012), and the two should match.

**Smallest correction (not implemented; about 1 hour with tests):** a migration that replaces only the trigger function, applying the same rules as 0012:
- text **and** approval fields are immutable;
- status may change only to `retired`;
- never `provisional` → `approved`.

No table, column, permission or behaviour changes for the portal.

## 4. Identity verification: Option A vs Option B (final comparison)

**Applies to both options:**
- **Staff must carry out an approved in-person identity check:** look at the original document, check that it is genuine and not expired, and **compare the photo with the person present**.
- Matching the name and date of birth **alone is never sufficient**. The match only confirms that the document belongs to the registered person.
- The QR code is never proof of identity.
- The development simulation stays refused in production.

| Topic | **A. Blind match** (staff types from the ID, system answers match / no match) | **B. Controlled reveal** (system shows registered name and DOB to staff in the check panel) |
|---|---|---|
| Staff workflow | Pick the document type, tick genuine/not expired and photo matches, type first name, last name and DOB as printed, press Check, see ✓/✗ per field, record the result. About 60–90 s | Pick the document type, tick both, read the registered name and DOB on screen, compare by eye with the ID, record the result. About 30–60 s |
| Customer experience | Hands over the ID briefly; nothing about them is shown on the staff screen | The same; their name and DOB appear on the staff screen during the check |
| Patient privacy | Staff see **no new personal data**; typed values are not stored | Staff see name and DOB for the patient (and child), for the active session only, audited |
| Arabic and English names | Normalised comparison (diacritics, alef forms, taa marbuta / haa, yaa / alef maqsura; case, spaces, hyphens). The screen says which script to type, without showing the name | Staff compare by eye across scripts |
| Transliteration differences | A main risk. "Mohammed / Muhammad / Mohamed" won't match if the registration is in Latin letters and staff type a different spelling. **Mitigation:** staff type in the **same script as the registration** (Saudi IDs and Iqamas show both); any remaining mismatch goes to escalation | Handled by human judgement, at the cost of showing the data |
| Date-of-birth matching | Exact date match (typed from the ID). Hijri dates on older IDs must be converted: the panel offers a Hijri → Gregorian input | Staff compare by eye; the same Hijri issue |
| Child registration | Guardian: name against the account holder's contact name (+ photo + validity). Child: name + DOB against the child document, or the approved **guardian attestation** if the child has no document | Same subjects; staff see the guardian's contact name and the child's name and DOB |
| Dependent registration | Representative as guardian, plus "proof of authority checked" (type only); dependent: name + DOB | Same, with the data revealed |
| Guardian authorisation | The guardian must attend (accepted at registration); if absent, Failed, reason "guardian absent" | Same |
| Identity mismatch | Any ✗ blocks "Verified"; staff may re-check (attempt limit), then Failed or escalate | Staff record Failed; escalate |
| False negatives | **Higher** (spelling and transliteration); handled by retry in the other script and by escalation; no remote override | **Lower** (human judgement); the risk shifts to false positives from a hurried visual check |
| Attempt limits | 3 checks per session, 15 per staff member per hour; the session locks after 3 failures | Not needed for discovery (data is shown); a reveal is logged each time |
| Admin escalation | "Ask an administrator" → admin contacts the customer, can correct details before collection (which forces re-verification) or cancel; **no remote "verified"** | Same |
| Unauthorised data discovery | Strong: nothing is revealed, and the limits stop staff guessing names or DOBs by trial | Weaker: any staff member with a valid QR session at their branch sees the name and DOB (audited) |
| Audit evidence | Per subject: document type, booleans (name, DOB, photo, valid), attempt number, outcome, reason, staff, branch, time; typed values never stored | Same, plus a "data revealed" event; no typed values |
| Effort | **33–41 h** | **25–31 h** |

**Recommendation:** **A**, with staff instructed to type in the registration's script, the Hijri helper, and escalation for the residual transliteration cases. Run 1–2 days of branch testing with synthetic registrations before real use.

### Representative screens (staff, phone width; Option A)

```
┌──────────────────────────────────────┐
│ Valid QR code ✓   TRC-SA-12/26-00042 │
│ Patient: 8 years · Male · Hair       │
│ Registration: child (guardian)       │
├──────────────────────────────────────┤
│ Identity check   step 1 of 2         │
│ Guardian (account holder)            │
│ Document  [National ID ▾]            │
│ [✓] Original seen, genuine,          │
│     not expired                      │
│ [✓] Photo matches the person present │
│ Type exactly as printed, in Arabic:  │
│ First name [            ]            │
│ Last name  [            ]            │
│            [ Check ]                 │
│ First name ✓   Last name ✓           │
│ Checks left this visit: 2            │
├──────────────────────────────────────┤
│ step 2 of 2: Child                   │
│ Document [Family card ▾]             │
│   (or) [ ] Guardian attests          │
│ First name [ ]  Last name [ ]        │
│ Date of birth [ ] [Hijri ⇄]          │
│            [ Check ]                 │
├──────────────────────────────────────┤
│ [✓] The person being sampled is the  │
│     registered patient               │
│ [ Record: identity verified ]        │
│ [ Record: failed ▾ reason ]          │
│ [ Ask an administrator ]             │
├──────────────────────────────────────┤
│ Collection checklist … (existing)    │
│ [ Confirm sample collected ]         │
│   (disabled until verified)          │
└──────────────────────────────────────┘
```

Mismatch state: `Last name ✗ (no match). Check the spelling in Arabic letters as printed. Checks left: 1.` After 3 failures: `This visit is locked. Record "failed" or ask an administrator.`

Admin (registration record): "Identity checks" table (time, subject, document type, name/DOB/photo/valid, outcome, staff, branch) plus "Escalations" (reason, raised by, **Resolve** form). No typed values are shown anywhere.

**Development starts only after your explicit approval of the final approach.**

## 5. Oracle monitoring alerts

**Checked 29 Nov:**
- the subscription for info@karamaitco.com is **still PENDING**: the confirmation link hasn't been clicked (re-sent 28 Nov 18:28 Riyadh);
- **7 of 7 alarms enabled**;
- no duplicate created.

**You:** click **Confirm subscription** in the Oracle email in the info@karamaitco.com mailbox (check spam). The link expires after a few days; if it has, ask and I'll resend it again (same subscription).

**Then Claude:** verifies the subscription is `ACTIVE`, publishes one test message to `traced-ops-alerts`, and you confirm receipt. The monitoring configuration is documented in `phase-8e-launch-blockers.md` §4 and `phase-8c-report.md`.

## 6. Email DNS (no automatic changes)

Exact records and steps: **`phase-8e-launch-blockers.md` §5**, unchanged.

| What | Host | Type | Value |
|---|---|---|---|
| Google SPF (new; no SPF exists at `@`, so no duplicate) | `@` | TXT | `v=spf1 include:_spf.google.com ~all` |
| Google DKIM | `google._domainkey` | TXT | generated in Google Admin → Apps → Google Workspace → Gmail → Authenticate email → Generate new record (2048, prefix `google`) → then Start authentication |
| DMARC reporting (replace the existing record; stays monitor-only) | `_dmarc` | TXT | `v=DMARC1; p=none; rua=mailto:dmarc-reports@tracedmena.life; adkim=r; aspf=r; pct=100` |

**Keep:** Google MX (5), `@` A `216.198.79.1`, `www` CNAME (Vercel), `api` A `84.13.153.140`, `send` CNAME `send.forge.rmta.net` (Resend SPF + bounces), `resend._domainkey` TXT (Resend DKIM), Google site verification.

## 7. Unchanged and ready for your review

- **Independent audit storage:** `phase-8e-launch-blockers.md` §6. Nothing created.
- **Laboratory:** single designated laboratory kept; no multi-lab work.

## 8. Remaining work, approvals, effort, next action

**Your approvals and actions:**
1. Confirm the Oracle alert email.
2. DNS records (§6).
3. Option A or B, plus the document lists and child-attestation rule.
4. Approved consent texts and references, and approved collection instructions with a clinical reference.
5. Resend PDPL approval.
6. Wareed branch list.
7. Production super admins.
8. Device tests.
9. The audit compartment (separately).
10. The instruction-trigger correction (§3, optional, about 1 h).
11. When ready: migration 0012 and image `e035127` (or later) for production.

**Effort still needed (Claude):**
- identity verification 33–41 h (A);
- instruction trigger 1 h;
- production switch and checks 3–4 h;
- alert test, DNS check, email E1–E5 about 2 h;
- MFA export check 0.5 h;
- audit setup 1–2 h after approval.

**Exact next action:** you confirm the Oracle email and decide on the identity-verification option.

**1 December:**
- **Real sample collection can't start on 1 Dec.** It depends on identity verification (about 4–5 working days after approval), approved instructions and device tests.
- **Registration-only** on 1 Dec remains possible only if the approved consent texts, the Resend privacy approval, the branch list and the named admins arrive in time, and you authorise the production switch.
- Otherwise the restricted pilot continues. Nothing has been bypassed for the date.
