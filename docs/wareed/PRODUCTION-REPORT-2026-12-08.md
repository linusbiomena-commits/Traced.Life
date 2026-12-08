# TRACED production report, 8 Dec 2026: Wareed integration, registration opening, pilot gate removal

Prepared by the Wareed session. Production work was shared with the consent session, which owns the consent pack.
Each VM window was handed over explicitly, and only one script ran on the server at a time.
**Verified** below means checked against production; anything not checked is listed as such.

## 1. What is running in production

| Item | Value |
|---|---|
| Branch | `feature/traced-portal` (origin), head `e613852` |
| API image | `traced-api:e613852` (cutover by the consent session, 0 failures) |
| Website (Vercel) | `dpl_G1jAiVmZebaBQp2fEQY67yMwkHWp`, built from `a951f30`, alias www.tracedmena.life. The later commit `e613852` is server-only. |
| Database | `traced` (production); migrations 0001–0040 applied |
| Consent pack | LBM-TRC-CON-001 **v1.1** published 2026-12-08 10:56:16Z (row 9f996446…); v1.0 (row 830f8d4f…) remains for the 3 earlier orders |
| Website access password | **Removed** (owner instruction, superseding "keep it enabled") |
| Customer registration | Open |

### Migrations applied today (in order, all additive)
| Migration | Content | Applied by |
|---|---|---|
| 0038_partner_branch_network | Branch directory fields, organisation-wide staff access, kit transfers, `branch.authorize` | Wareed session (vm_02 at eb35cf5) |
| 0039_consent_pack_approval | Approval record on consent pack versions | Consent session |
| 0040_kit_receipt_at_branch | Physical kit receipt separate from clinical collection | Consent session (vm_02 at dc7a77d) |

### Backups (each restore-checked before the change)
- `traced-20261207T220842Z`: before 0038, restore PASS (70 tables).
- `db/traced-20261208T024100Z.dump.gpg`: before 0039, PASS (71 tables).
- `db/traced-20261208T095308Z.dump.gpg`: before 0040, PASS (71 tables).
- `db/traced-20261208T104032Z.dump.gpg`: before v1.1, PASS.

## 2. Wareed branches
- **Imported (vm_77):** 102 of 102 published Wareed branches, checked against the file's SHA-256 (e085240f…). Dry run first, then the import. All arrived inactive and not authorised; 0 problems; audited (`branch.directory_imported`).
  - Production had none of the 13 earlier pilot records, so nothing needed adopting or deleting.
- **Authorised:** owner decision, asked directly and confirmed twice: "All 101, not Hail 2" and "Keep all 101".
  - 101 are active and authorised for collection and drop-off; home visits are not authorised.
  - vm_79 at `70bc313` made 100 activations and 100 authorisations, each audited per branch with actor `system` and reason "Owner approval 8 Dec 2026…".
  - WAR-044 had already been authorised by the owner in Admin and was left unchanged.
- **Inactive:** WAR-087 "Hail Branch 2". Wareed publishes no map entry for it; it may be the map's King Saud Rd store. It stays inactive until Wareed confirms it.
- **Readiness (consent session, vm_76):** 101 branches customers can select.

## 3. Customer access (pilot gate removal): verified
Commit `dc7a77d`, plus Vercel. The gate code was deleted, not switched off:
- middleware only rewrites API calls to the server;
- the access pages, `/api/pilot/access`, the server's `/api/v1/pilot/attempt` and the build's password check are removed;
- `TRACED_PILOT_PASSWORD` is deleted from Vercel Production.

Checked live with no cookies (curl, and a separate browser that never had a pilot cookie):
- `/traced/account/`, sign-in and sign-up (EN and AR) and `/traced/c/` return 200 with TRACED's own sign-in. "My Account" opens sign-in; "Create an account" opens sign-up.
- `/traced/pilot-access/` redirects (308) to `/traced/`; `/api/pilot/access` returns 404.
- `/api/v1/auth/me` returns 401 `UNAUTHENTICATED`, the normal sign-in check.
- Admin, Staff, Lab and the other portals keep their own sign-in and roles. Two-step verification stays optional (owner policy).

## 4. Registration changes (commit `a951f30`, website only)
- **Privacy Notice:** the "Print or save a copy" button is removed.
- **Saved person:** choosing someone registered before shows their saved details as a summary instead of the form, with "Edit details". Registering "Myself" with one saved record selects it automatically.
- **Unchanged:** steps, questionnaires, conditional questions, consent and server validation.
- **Tests:** browser test suite 42/42 before this change. The extended Arabic and English test (second "Myself" registration) passes; the full suite was not re-run after it was added.
- **Live check:** the new code is served on production. The saved-person summary has not yet been used with a real account.

## 5. Consent document and Privacy Policy
- **v1.0:** published 04:20:41Z by the consent session (owner-approved PDF text and final values; approval reference withheld by the owner).
- **v1.1:** published 10:56:16Z on the owner's instruction. Verified by me as the owner's signed-in customer on a new registration form:
  - the §2 "Identity check" row is gone;
  - "gender" / "الجنس" replaces "sex at birth" in §2, §5.1, consent C3 and the questionnaire label, in both English and Arabic;
  - the server reports pack version 1.1.
  - "sex at birth" remains only in the pack's internal change log, which is not shown to customers.
- **Public Privacy Policy page** (`/traced/policies/privacy-policy/`): still marked **"under review"**. The approved Privacy Notice is the one inside the consent pack shown in registration. Publishing a final public Privacy Policy page is an open owner decision.

## 6. Registration verification
- **Owner's test order `TRC-SA-12/26-00001`:** checked read-only by the consent session (vm_80):
  - registered at branch WAR-001;
  - QR code active;
  - `registration_confirmation` email sent (Resend);
  - consent v1.0 approved, signer customer, declaration items 1–4, C1–C4 true;
  - questionnaire complete;
  - audit `registration.created` + `qr.issued`, audit chain intact.
- **Production order count:** 3 (vm_76).
- **Not done by me:**
  - I did not allocate a separate "dedicated test kit"; the owner placed the test registration from their own account.
  - No registration has yet been placed on v1.1.

**Conclusion: customers can register.** The site is open without the pilot password, registration is Open, consent v1.1 is published and 101 branches are selectable. A full order was verified end to end on v1.0.

## 7. Kit and staff functions
- **Server tests:** organisation-wide staff access, working branch, cross-branch collection, organisation-level kit allocation and transfers.
  - 577/577 at `eb35cf5`; 592/592 at `dc7a77d`.
  - The consent session reports 596/596 at `e613852`.
- **Kit receipt** (consent session, 0040): live; `POST /receive-kit` route present.
- **Production screenshots of Admin and Staff:** **not taken**. The Admin portal check needs a Super Admin sign-in in the browser, which was not available while I verified. The EN/AR screens of these functions are in `docs/wareed/screenshots/w01–w12`, taken on a throwaway test database.

## 8. Blockers and open decisions
1. **Collection instructions:** 0 approved. This blocks clinical sample collection, not registration or kit receipt. It needs owner/clinical approval, and no placeholder text will be published.
2. **WAR-087 Hail Branch 2:** stays inactive until Wareed confirms its location.
3. **Public Privacy Policy page:** still "under review" (see §5).
4. **Production Admin and Staff screenshots:** still to take with a Super Admin sign-in.
5. **Kit-receipt test:** the consent session notes 1 kit in `received` status that could be used, but only if the owner authorises it.

## 9. Rollback
| Change | Rollback |
|---|---|
| Website | Promote a previous Vercel deployment: `dpl_DZVvq8N2ZQDXc4cnzzFnnsq7XBPx` (dc7a77d) or `dpl_3eLT3uKKgq7SfzTjA2XzqepR1ieA` (eb35cf5, still has the pilot gate, which needs `TRACED_PILOT_PASSWORD` set again) |
| API | `vm_74_production_cutover.sh <previous ref>`: `dc7a77d`, `70bc313`, `eb35cf5` (migrations are additive; older images ignore new columns) |
| Branch authorisation | Admin → Branches → withdraw/deactivate, per branch (audited) |
| Consent pack | Published rows are immutable. Earlier orders keep their version; a replacement needs a new version published |
| Database | Restore from the backups listed in §1 (last resort; would lose later orders) |

## 10. Restrictions respected
- No database reset; no sequence counters reset.
- No Kit ID or QR changed; no branch or laboratory deleted.
- No security validation disabled; no consent bypass.
- No unapproved clinical instructions published.
- No new infrastructure; no IAM or DNS change.
- Every production write was backed up first and audited. VM scripts ran one at a time, coordinated with the consent session.
