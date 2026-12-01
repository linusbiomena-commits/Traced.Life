# K4 — Physical Kit ID verification, security fixes and UAT preparation (1 Dec 2026)

**Status:** implemented and tested locally, committed and pushed. **Not deployed:** the OCI session expired overnight, so the owner's sign-in is needed (see `docs/HANDOVER.md`). No migration.

## Changes

| Finding | Change | Files |
|---|---|---|
| R8: Kit ID confirmation was a copy of a value on screen | The laboratory upload form confirms the Kit ID from the **physical label**. The operator either scans the permanent kit QR (new camera button, or a USB scanner) or types the Kit ID printed on it. **Pasting into the field is blocked.** USB scanners type keystrokes, so they still work. The server resolves a scanned kit label (`k1_` token) to its Kit ID. Only this sample's own Kit ID matches (scanned label or typed). **D10 final:** the legacy sample ID is no longer accepted; the upload request carries `sampleRecordId` (internal reference). | `reports.service.ts`, `reports.routes.ts`, `lab-report-upload.js` |
| S5: client IP could be forged from inside the server network | When a proxy secret is configured, a request **without** it no longer gets one trusted forwarded hop. The API uses the socket peer address only. Internal containers can no longer choose their client IP, which closes the per-IP rate-limit workaround and stops forged IPs in audit entries. Requests through Vercel and Caddy carry the secret and are unchanged. This is a code fix only: no infrastructure, DNS or IAM change. | `server/src/lib/client-ip.ts` |
| S6: super-admin MFA reset without a fresh code | `POST /admin/staff/:id/mfa-reset` requires `code`, a fresh single-use authenticator code, even when MFA is optional in the pilot. A wrong code is refused and audited as `staff.mfa_reset_denied`. The admin staff page has a code field. | `staff.routes.ts`, `admin-staff-member.js` |
| S11: only the first part of a file download was audited | Every report file part read is now audited, with the part number, for reviewers, customers and the (disabled) partner path. | `review.service.ts` |
| UAT seed | Reviewed: synthetic data only; captured domain `@preview.tracedmena.test` (mail is written to files, never sent); no rate-limit workaround; no shared passwords (random, discarded; the owner sets each one by reset link). The seed-only releaser is deactivated at the end. Reruns are refused once `uat-*` accounts exist, so there are no duplicates. **Partial failure:** the wrapper then refuses to rerun; see the UAT guide for the clean-up procedure. **Remaining privileged account:** `uat-seed-admin` (super admin; its password and authenticator secret are discarded, so nobody can use it). The owner should deactivate it from their own super-admin account after UAT. | `deploy/oci/e2e/uat-seed.mjs`, `deploy/oci/vm/vm_38_uat_seed.sh` |

**UAT seed fix (after the K4 commit):** while writing the UAT guide I found a problem. `uat-reviewer` approved Scenario D's QA, so under D6 the owner's own account could never release D, and the seed-only releaser is deactivated. Scenario D is now QA-approved by the seed-only reviewer. The seed also checks that `uat-reviewer` is not blocked: a deliberately wrong code must be refused without `SAME_USER_APPROVED`. This change was syntax-checked only; the local dry run below came before it. Owner guide: `docs/milestone-k/uat-guide.md`.

## Tests (local, 1 Dec 2026)

- Backend: **434/434**, typecheck clean.
  - New: a scanned kit label is accepted and another kit's label is refused (`report-release`).
  - MFA reset: refused without a code or with a wrong code, which is audited; works with a fresh code (`auth-hardening`, `db-roles`).
  - Proxy: forged forwarded headers are ignored without the secret (`proxy`).
- Browser: 32 of 33 passed on the first run. The failure was the MFA-reset spec: the first UI used a browser prompt, which the test could not answer. The prompt was replaced with a code field and the spec updated; the rerun passed.
- **Local UAT seed dry run:** 105 steps OK, 0 failed. It ran against the local database with the pilot switches, report release, and a local virus-scanner stand-in like the one the automated tests use. Scenarios created:
  - A: adult, branch, released;
  - B: child, waiting for the physician;
  - C1: home visit, staff assigned;
  - C2: adult home kit, returned, customer-declared;
  - D: adult dependent, ready for release.
