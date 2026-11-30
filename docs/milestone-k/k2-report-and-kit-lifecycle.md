# K2 — Report withdrawal and kit lifecycle integrity (1 Dec 2026)

**Status:** implemented and tested locally. Deployment details are recorded in `docs/HANDOVER.md`.
**Migration:** `0023_kit_integrity.sql`, additive only (triggers, one nullable column, one `NOT VALID` check, three indexes; no new tables, no data changes).
**Approval:** owner decisions D6, D7 and D9 of 1 Dec 2026.

## 1. Changes

| Decision / finding | Implementation | Files |
|---|---|---|
| **D7: revoking a released lab report** | `POST /admin/lab-reports/:id/revoke` (`report.correct`, fresh authenticator code, reason of at least 10 characters) now runs as **one locked transaction**. It revokes the laboratory file **and** its review, whether released or not (`withdrawReviewForRevokedReport`), so the customer (My Reports and files) and partners lose access immediately. The original file, personalised versions, reasons, review events and audit entry are kept, and nothing is deleted. Reports are served only as authenticated API parts with no signed or public URLs, so no earlier link stays usable. Audit records `reviewWithdrawnFrom`. | `reports.service.ts`, `review.service.ts`, `reports.routes.ts` |
| **D6: separation of duties** | A release is refused (`SAME_USER_APPROVED`) when the releaser is the QA approver of that report version. The check runs before the authenticator code, so the code is not consumed. Without a second authorised user the report stays pending. `qa_by` and `released_by` are recorded and audited. | `review.service.ts` |
| **D9: damaged kits** | Permanently retired. No status change is possible afterwards, including to `revoked` (enforced by the application and by the database trigger `kits_guard`). | `inventory.ts`, `0023` |
| **D9: missing kits** | Quarantine status. `POST /admin/kits/:id/recover` requires `kit.manage` (admin, MFA), a reason, `confirmUnused: true` and `confirmUncompromised: true`. It is refused if the kit has a sample or an active link. The kit returns to the stock status it had before it went missing, with kit event `recovered` and audit entry `kit.recovered`. The database only allows missing → generated/allocated/dispatched/received/revoked. The admin kit page has a "Recover a quarantined kit" panel. | `inventory.ts`, `kits.routes.ts`, `admin-kit.js`, `0023` |
| **Order cancellation** | The order's unused kit is released in the same transaction (back to `received` at its branch; event `unlinked`). For home-kit orders the kit is **quarantined** instead (it may be with the customer). | `admin/registrations.routes.ts`, `kit-link.ts` (`releaseOrderKit`) |
| **Branch transfer** | The kit linked at the old branch is released there. The new branch links its own kit. | `admin/registrations.routes.ts` |
| **Home-kit cancellation** | Kit released. If the kit was already dispatched to the customer, it is quarantined. | `operations.service.ts` |
| **Replacement lineage** | A replacement link stores `replaces_assignment_id`, pointing to the link it replaced. The new kit keeps its own permanent Kit ID; the old kit is never reused for another customer once consumed. | `kit-link.ts`, `0023` |
| **Database integrity** | `kit_assignments` rows are permanent: only the release columns can be written, once, and a release must be complete (time, who, why). `samples.kit_ref` is frozen once set. | `0023` |
| **Custody corrections** | A correction can never set `report_available`. This is refused at the route (input validation) and again in the service. | `custody.service.ts` |
| **Translations** | Kit history labels added for linked, unlinked, consumed, quarantined and recovered (EN/AR). They were previously missing. | `i18n/en.js`, `i18n/ar.js` |

## 2. Defect found and fixed during K2

A first version of D7 made `reports.service.ts` import `review.service.ts`, which already imports from `reports.service.ts`. Because of this circular import, a constant arrived undefined and **report file parts came back empty**. The report-release regression test caught it. The route now passes the withdrawal step in, so there is no circular import; tested.

## 3. Tests

| Test | Covers |
|---|---|
| `server/test/k2-kit-lifecycle.test.ts` (5) | Cancellation releases the kit, which can then serve another order. Three concurrent cancellations give exactly one success and one release. A branch transfer releases the kit, and replacement lineage is recorded. A home kit cancelled after dispatch is quarantined, refused for linking, then recovered by an admin. Database guards: no re-pointing, no incomplete release, no reopening, no delete. A collected sample keeps its kit. A consumed kit cannot be reused. A correction to `report_available` is refused. |
| `server/test/report-release.test.ts` (+2) | D6: the QA approver is refused with `SAME_USER_APPROVED` and the code is not consumed; a second user releases. D7: revoking a released report removes customer file access, the My Reports entry and partner visibility, and keeps history, reasons and files; a second revocation is refused. |
| `server/test/kit-inventory.test.ts` (updated) | A damaged kit cannot be revoked or changed (application and database). Missing-kit recovery requires both confirmations and a reason and is admin-only; it restores the previous status, records history and is audited. |
| `deploy/oci/e2e/preview-journey.mjs` | Now uses a second reviewer to release, and checks D6 on the pilot. |

Results (local, 1 Dec 2026): typecheck clean; backend **431/431**.

## 4. Known limitations (documented, not changed)

- After a released report is revoked, the sample stays at status `report_available` (custody history is append-only). The customer no longer sees the report. A re-release follows the normal workflow.
- The report-ready email already sent cannot be recalled. It contains no results and links to My Reports, which no longer shows the report.
- `assignHomeKit` still accepts a received kit from any branch. Restricting it is a policy choice and has not been changed.
