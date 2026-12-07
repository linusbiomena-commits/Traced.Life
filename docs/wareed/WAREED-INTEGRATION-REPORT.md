# Wareed branch integration, kit allocation and staff access: local implementation report

Date: 8 Dec 2026. **Implemented and verified locally only. Nothing has been deployed.** Production needs the owner's approval
(see `DEPLOY-AND-ROLLBACK.md`).

## 1. Branch directory extracted
- Source: Wareed's public branch pages (EN/AR), read in a normal browser one request at a time. No bot protection bypassed.
- **102 branches** in 6 regions and 36 cities. The count matches the page's own region headings.
- Coordinates for 66; map links for all 102 (from the published Google Place ID); 54 valid postal codes.
- Not published by Wareed: branch phone numbers (0) and opening hours (0 verified). They are left empty, not invented.
- Files: `wareed-branches.json`, `wareed-branches.csv`, `WAREED-BRANCH-VERIFICATION.md`. The verification file lists the
  discrepancies: Western Region 23 vs 19 expected, two probable duplicate map entries, and one map store that may be
  "Hail 2".

## 2. Organisation model
- One parent organisation `WAREED` ("Wareed Medical Laboratories" / "مختبرات وريد الطبية", SA) with child branches in the
  one central branch table. The UI has no hard-coded branch lists.
- Wareed is the only selectable organisation for customers, staff organisation access and kits (server-enforced).
- Other partners stay supported in the data model. No laboratory or branch record was deleted.

## 3. Database (migration 0038, additive)
- New directory columns on branches: region, city key, district, postal code, coordinates, external reference, source,
  verified hours, authorisation time and actor.
- `staff_partner_assignments`: organisation access. It cannot be deleted, and revoking keeps the history.
- `staff_effective_branches` view: direct branches plus all active authorised branches of the staff member's organisation.
- `kit_events.from_branch_id` for transfers.
- New permission `branch.authorize`.
- "Authorised for TRACED" = active and approved for at least one TRACED service (collection, drop-off, home).

## 4. Import
- `import-branch-directory --dry-run | --import` runs as one transaction, with a change report: new, updated, unchanged,
  no longer listed, relisted, earlier records not matched, and problems.
- New branches arrive **inactive and not authorised**, with permanent codes (`WAR-001`, …).
- Re-running is idempotent. A branch missing from a later listing is flagged, never deleted or deactivated.
- Local run on the dev database:
  - 102 read; 70 matched to the earlier Phase 9 records, which keep their codes; 32 new; 13 earlier records not matched
    (kept as they are, for review); 0 problems.
  - Second run: 0 added, 0 updated, 102 unchanged.

## 5. Customer portal
- Wareed is shown as "selected automatically".
- Region and city filters plus a search over name, district and code; map link per branch.
- Hours appear only when an administrator has verified them.
- Only active authorised branches are listed, filtered by service: collection for a branch visit, drop-off for a home kit.
- No branch is asked for a home visit or a courier return.
- The preferred branch is saved, and the review and confirmation pages show it with its code and map link. A note says
  any authorised Wareed branch may collect.

## 6. Admin kits
- Option A: "Wareed Medical Laboratories – All Branches" is an organisation pool. Kits keep status `allocated` with no
  branch and need a destination branch at dispatch.
- Option B: allocate to one branch.
- Transfers between Wareed branches are audited (`kit.transferred`, event `transferred` with the from and to branch).
  - A kit that was only allocated stays allocated.
  - A dispatched kit is re-routed.
  - A received kit goes back to dispatched to the new branch, which confirms receipt.
- All actions work on single kits and in bulk. Kit IDs and QR codes are never changed (tested byte-for-byte). Reconciliation
  is unchanged.

## 7. Staff assignment
- Admin → Staff member → Organisation: Wareed or none, with an optional primary branch and a reason (audited
  `staff.organization_changed`). The invite form has the same option.
- Text shown:
  - EN: "This staff member has access to all authorized Wareed Medical Laboratories branches."
  - AR: "يتمتع هذا الموظف بصلاحية الوصول إلى جميع فروع مختبرات وريد الطبية المعتمدة."
- Newly authorised branches are included automatically. Deactivated or withdrawn branches drop out at once.
- Roles and permissions are unchanged; this is not a privilege elevation (tested).

## 8. Staff portal
- Working branch: the saved branch, else the primary one, else the first.
- "Change branch" panel with region and city filters and a search.
- The server re-validates the branch on every scan, collection, kit and custody action.

## 9. Cross-branch collection
- Same QR. The working branch must be in the staff member's access and belong to the same organisation as the customer's
  preferred branch; otherwise the server returns 403 `BRANCH_NOT_AUTHORIZED`.
- The sample records the actual branch; the registration keeps the preferred branch.
- The scan view shows both branches and a notice.
- Audit `sample.collected` records actualBranchId, preferredBranchId, crossBranch, partnerId, previous and new status.
- Duplicate-collection and QR rules are unchanged (a second scan returns `ALREADY_COLLECTED`).

## 10. Privacy
- Staff scan responses keep the existing allowlist (age and gender), plus `crossBranch` and the preferred branch (id,
  name and city only). No customer name, e-mail, phone, ID, full date of birth or address.
- Cross-organisation access is refused without revealing patient data. There is no bulk export for staff.
- Existing behaviour, unchanged: the order panel shows patient initials (K3).

## 11. Audit
- New actions: `branch.authorization_changed`, `branch.authorization_withdrawn`, `branch.exported`,
  `branch.directory_imported`, `staff.organization_changed`, `kit.transferred`.
- All of them have EN/AR labels in the audit log.

## 12. Admin branch management
- Search and filters: status, authorisation, no longer listed, region, city.
- Totals; add, edit and activate/deactivate.
- Approve for TRACED per service (withdrawal ends open sessions).
- Hours verification: changing the hours clears it.
- Kit counts by status; cross-branch collection count; staff with organisation access.
- Audit history per branch; formula-safe CSV export (audited).

## 13. Tests
- Type-check clean. Backend **577 / 577** (62 files). Browser (Playwright, Edge) **42 / 42**; the first full run had 41/42 because
  one older spec still expected the replaced branch dropdown; the spec was updated and re-run.
- Section 13 coverage: organisation access, automatic inclusion and removal of branches, no privilege elevation,
  cross-branch collection with audit, cross-organisation denial, privacy of the scan view, organisation-level kits,
  dispatch destination, transfers with unchanged Kit IDs and QR codes, import idempotency and change report, earlier-record
  adoption, branch authorisation, and customer branch filtering.
- New: `server/test/wareed-network.test.ts` (8 tests) and `server/test/e2e/wareed.spec.ts` (EN/AR screens).

## 14. Restrictions respected
- No database reset; no patient record or sample status changed as a workaround.
- No laboratory or branch deleted; no Kit ID or QR regenerated.
- No security validation disabled; no paid service or infrastructure change.
- The local dev database was backed up (verified) before migrating. Nothing was deployed.

## 15. Screenshots (throwaway E2E database)
`docs/wareed/screenshots/w01`–`w12`: admin branches, staff organisation, admin kits, staff working branch, cross-branch scan
and customer branch finder, each in EN and AR.

Only in that throwaway database, three published Wareed branches were activated and authorised so that the screens have
data. This is not a TRACED authorisation decision.

## Open decisions for the owner
1. Approve deployment to production (procedure and rollback in `DEPLOY-AND-ROLLBACK.md`).
2. After deployment, choose which Wareed branches to authorise. Until then customers cannot pick a branch for an
   at-branch collection; home visits are unaffected.
3. Review the 13 earlier Phase 9 records that the directory did not match unambiguously, and the discrepancies in
   `WAREED-BRANCH-VERIFICATION.md` §4.
