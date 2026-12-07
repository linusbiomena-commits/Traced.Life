# Wareed branch network (migration 0038): deployment and rollback plan

Status: **implemented and verified locally only, 8 Dec 2026. Not deployed.** Production needs the owner's explicit approval.

## What changes

| Area | Change | Data effect |
|---|---|---|
| Database (0038) | New nullable or defaulted columns on `partners`, `collection_branches` and `kit_events`. New table `staff_partner_assignments` (no delete, history kept). New view `staff_effective_branches`. New permission `branch.authorize`. | Additive only. No existing row is rewritten, no column removed, no status reset, no Kit ID or QR touched. |
| Directory import | `server/src/cli/import-branch-directory.ts --file docs/wareed/wareed-branches.json (--dry-run / --import)` | New branches are **inactive and not authorised**. Existing branches: published directory fields only. Branches missing from a later listing are flagged, never deleted. |
| API | Organisation-wide staff access; working branch validated per request; cross-branch collection within the same organisation; organisation-level kit pool, dispatch destination, transfers; branch authorisation, history, CSV export; Wareed-only customer branch list. | New audit actions: `staff.organization_changed`, `branch.authorization_changed`, `branch.authorization_withdrawn`, `branch.exported`, `branch.directory_imported`, `kit.transferred`. |
| Portal | Admin Branches, Admin Kits, Admin Staff, Staff working-branch picker and scan view, customer branch finder. EN/AR. | None. |

## Behaviour to know before deploying

1. **Customers only see authorised branches.** After deployment, the customer branch list holds Wareed branches that are active
   **and** authorised (collection, or drop-off for home kits). Until an administrator authorises branches in Admin →
   Branches, a customer who chooses "collection at a Wareed branch" has nothing to choose. Home visits and courier-returned
   home kits need no branch and are unaffected. The pilot "directory preview" mode is unchanged.
2. **Staff with one-by-one branch assignments keep exactly what they have.** Organisation access is opt-in per staff member
   (Admin → Staff → member → Organisation).
3. **Kits:** existing allocations are unchanged. Allocation, transfer and dispatch accept Wareed branches only (server-enforced).

## Production order (only after approval)

1. Verified backup of the production database (the usual backup procedure), and record the current API commit for rollback.
2. `npm run migrate` against production (applies 0038 only). Re-apply `server/sql/production-roles.sql` so that `traced_app`
   gets the grants on the new table, view and function.
3. Deploy the API and the website (portal files) from the approved commit.
4. Smoke checks: `/health`; admin sign-in; Admin → Branches loads; Staff sign-in; a customer registration form loads.
5. `import-branch-directory --dry-run` with the production `DATABASE_URL`. **Review the change report** (new / updated /
   earlier records not matched / problems) before importing.
6. `import-branch-directory --import`. Run it a second time: expect `added 0, updated 0, unchanged 102`.
7. An administrator authorises the branches TRACED will use (each approval is audited) and, optionally, gives collection
   staff organisation access.

## Rollback

The migration is additive and the previous API version ignores the new columns and table. So **rollback does not touch the
database schema or data.**

1. **Application rollback (first choice):** redeploy the previous API commit and the previous portal files. Effects while
   rolled back:
   - staff who had **only** organisation access lose access (the old code reads one-by-one branch assignments). Assign
     branches directly if they need to work during the rollback;
   - kits allocated to "Wareed – All Branches" (status `allocated`, no branch) cannot be dispatched by the old code. Before
     rolling back, either dispatch them to a branch or return them to stock (Admin → Kits → Return to stock). Both actions
     are audited and keep the Kit ID and QR code;
   - samples collected cross-branch keep their recorded actual branch; nothing is rewritten.
2. **Directory import:** never deleted. If an imported branch must be withdrawn, deactivate it or withdraw its
   authorisation in Admin → Branches (audited).
3. **Schema:** leave 0038 in place. Dropping it would delete organisation assignments and transfer history, which the
   audit trail references. A schema downgrade needs a separate, reviewed plan and a fresh backup.

## Local verification evidence (8 Dec 2026)

- Local dev database: verified backup, then migration 0038 applied (37 earlier migrations already applied).
- Directory import dry run: read 102, new 32, matched to earlier Phase 9 records 70, earlier records not matched 13 (kept,
  inactive, for review), problems 0. Import, then second import: `added 0, updated 0, unchanged 102`.
- Backend test suite and the new `server/test/wareed-network.test.ts`: see `docs/TEST_STATUS.md` and the change report.
