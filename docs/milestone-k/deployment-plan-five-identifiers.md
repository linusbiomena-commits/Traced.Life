# Deployment plan: K4 + five-identifier correction (migration 0024) + P0 registration fix

**Status: PREPARED, NOT EXECUTED. Needs the owner's explicit deployment approval.** Oracle sign-in alone is not approval. Production (`traced`, 0001–0011) is never touched; there is no production deployment and no production migration.

## Current state (1 Dec 2026)
| Item | Value |
|---|---|
| Deployed backend (pilot) | `traced-api:c2222e1` (K3). K4 image `traced-api:78c394f` was switched on briefly in the morning, then **rolled back to `c2222e1`** at the owner's request (before the five-identifier decision); that image is built on the server but unused |
| Deployed website | `dpl_B2WYCfnvYTBNB1hWTJWE7UkscC3R` (K3) |
| Pilot database `traced_preview` | 0001–0023 as of the morning backup `vm_22` (`db/preview/traced_preview-20261201T035658Z.dump.gpg`, 861 KB); to be re-verified |
| Production `traced` | 0001–0011, untouched |
| Application commit to deploy | the latest commit on `feature/traced-portal` (`<APP>` below; see `git log -1`) |

## Historical data inventory (before migrating)
`vm_40_sample_id_inventory.sh` is read-only and reports counts and identifier shapes only. Run it first. Expected effects of 0024 on the pilot:
- Every sample keeps its record and relationships, and its old Sample ID is copied to `sample_legacy_refs`.
- Samples **with** a kit: unchanged apart from the dropped columns.
- Samples **without** a kit (journeys before Package 2C, Phase 6 era): **quarantined**, no Kit ID invented. They drop out of operational workflows: scan, upload, LIS, QA and release. They stay visible to administrators.
- Report files keep their frozen `kit_id`. Reports filed under an old sample code are on quarantined samples and can be neither approved nor released. All of this is synthetic pilot data.

## Steps (in this order, one at a time; never in parallel)
1. Owner signs in to Oracle.
2. `vm_40_sample_id_inventory.sh` (read-only). Record the result in HANDOVER.
3. `vm_22_preview_backup.sh`: the pre-0024 backup. Record the object name and sha256. **This backup is the rollback point.**
4. `vm_02_migrate.sh <vault> <APP> traced_preview`: builds the image and applies **0024 only** (expect "Applied 1"). The second run verifies checksums.
5. `vm_23_preview_set_ref.sh <APP>`: switch the backend.
6. Upload `preview-journey.mjs`, `phase9-registration-journey.mjs` and `uat-seed.mjs` to `traced-db-backups/ops/`.
7. `vm_13_e2e.sh <vault>`, the full pilot journey. Expect all PASS, including the new D10 checks.
8. `vm_28_phase9_journey.sh <vault>`, the outstanding Phase 9 journey (21/21).
9. Website: `npx vercel deploy --prod --yes --scope linus-bio-mena > <file>`. Then check the pilot gate: portals and `/api/v1` answer 401 without the pilot cookie, and marketing pages stay public.
10. Live registration check (owner, signed in through the pilot gate): a returning "Myself" order and the Review-page note (EN/AR).
11. `vm_27_pilot_flags.sh` (read-only), `vm_31_report_metrics.sh` (resources), `vm_30_report_store_backup.sh` (report recovery).
12. **UAT seed, in a different clock hour from step 7** (see the rate-limit note): `vm_38_uat_seed.sh <vault>`. Record the identifiers it prints in the UAT guide.

**Rate-limit note (K4):** with the K4 client-IP fix, every request from the server's internal containers counts against one address. Account setup is limited to 20 per address per clock hour. One `vm_13` run uses about 12 and the UAT seed about 13, so running them in the same clock hour fails. `vm_39_rate_limit_status.sh` (read-only) shows the current counters. This is expected security behaviour, not a defect.

## Rollback
0024 **drops columns**, so the previous backend `c2222e1` cannot run on a migrated database. Switching the image back is **not** a rollback.

| Situation | Action |
|---|---|
| Step 4 (migration) fails | The migration is one transaction: nothing changes. Stay on `c2222e1`; investigate. |
| Steps 5–9 fail **because of the new code** | Preferred: forward fix (new commit). The database stays at 0024. |
| The migrated data itself must be abandoned | 1. `vm_41_preview_restore_new.sh <step-3 backup> traced_preview_r_<stamp>` restores the pre-0024 backup into a **new** database. It never overwrites, and checks migrations (0001–0023), counts and the audit chain. 2. With the owner's approval, point the API at that database (`DB=` in `/etc/traced/api.conf`, then `vm_02` roles for it, then restart) and `vm_23_preview_set_ref.sh c2222e1`. 3. Website: promote `dpl_B2WYCfnvYTBNB1hWTJWE7UkscC3R`. 4. Data written between steps 4 and the rollback is lost (synthetic pilot only). |

`vm_41` is prepared and syntax-checked. It cannot be exercised until the owner signs in.

## Operational impact
- **Pilot only:**
  - About 1–2 minutes of API restart.
  - Historical kit-less synthetic samples become quarantined.
  - Sample labels are gone (the kit label is the only label).
  - Scanning and search use the Kit ID or Order ID.
- **No customer emails** (captured domain only).

## After deployment
- Owner UAT per `uat-guide.md`.
- Deactivate `uat-seed-admin` after UAT.
