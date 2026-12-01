# TRACED MENA — Final Inventory, Logistics and Laboratory Workflow Deployment Report

1 December 2026, Riyadh time. Restricted pilot only; production (`traced` 0001–0011) untouched; pilot gate on.
Legend: **Implemented** (code) · **Deployed** (pilot) · **Automated verification** (tests/journeys) · **Manual acceptance** (owner, not yet done).

## 1. Status at a glance

| Item | Result |
|---|---|
| Git | `feature/traced-portal`; application commit `50fa173` (docs commit follows) |
| Backend image | `traced-api:50fa173` (healthy) — rollback `vm_23_preview_set_ref.sh 2251ca6` |
| Website | `dpl_6VSoVDWWa76LcjHaKudKBSNgAydk` — rollback `dpl_HpKBfySWNtujDd2LW9QKt8b4rdtm`; public-website branch NOT included |
| Pilot DB | `traced_preview` 0001–**0025** (Applied 1, re-run 0, roles applied) |
| Production DB | `traced` 0001–0011, unchanged |
| Backup / rollback DB | `db/preview/traced_preview-20261201T122503Z.dump.gpg` (sha256 ea2b56db…) restored into NEW `traced_preview_r_20261201_pre0025` (chain intact). Earlier rollback DB `traced_preview_r_20261201_pre0024` kept |
| Backend tests | **460/460** (full suite) |
| Browser tests | **33/33** (final full run; earlier full run 32/33, label fixed; one spec rerun flaked on the known lab camera decode, then 4/4) |
| Live journey `vm_13` | **203/203** first run (previous 169/187 was the ClamAV outage) |
| Phase 9 journey `vm_28` | **21/21** |
| Report store `vm_30` | 35/35 verified (24 laboratory + 11 personalised) |
| Server `vm_31` | memory 1.89 / 3.9 GB (2.0 GB available), disk 22 % (11 / 48 GB), API 57 ms, PostgreSQL 84 ms (77 / 103 ms during a scan) |
| ClamAV | **Recovered** (see §6) |
| Oracle session | sign-ins at 14:4x (valid to 15:31:59) and 15:2x (valid to 16:20:12) |

## 2. What was built (Implemented → Deployed → Automated verification)

- **Collection Staff portal preserved.** Registration QR, Partner ID → Kit ID, single Link kit, eligibility, collection and packaging are unchanged (backend tests and e2e still pass). Only changes: **Dispatch to LinusBio MENA / إرسال العينة إلى لينوس بيو مينا** (package condition required; domestic courier, reference and notes optional; destination shown, no laboratory choice) and a **Kits category filter** (incoming, available, linked, collected, sent to MENA).
- **Admin kit generation, allocation, unused-kit dispatch, partner receipt:** existing functionality, re-verified by the live journey and e2e (generate, labels, allocate, dispatch, partner receipt, admin scan). Allocated-only kits are not visible/linkable at the branch until the admin's dispatch and the partner's receipt.
- **LinusBio MENA Central Inventory** (Admin portal → *Central inventory*): database-derived counts and lists, samples (awaiting receipt, received, on hold, ready for shipment, dispatched internationally, in transit, at laboratory, rejected) kept apart from unused kits (available at MENA, allocated/dispatched to partners, received by partners, linked, damaged/missing). Logistics data only.
- **MENA receipt scanner** (camera, USB scanner, typed Kit ID; scan changes nothing): Confirm receipt (package condition, discrepancies), Accept for shipment preparation, Hold for investigation (reason), Reject (reason → existing recollection workflow).
- **International shipments:** individual or consolidated; manual courier company, tracking/AWB, laboratory, shipment and expected-delivery dates, notes; **Dispatch to Laboratory** is all-or-nothing, each kit keeps its own records; prepared shipments can be cancelled (history kept). No courier API, booking or charges.
- **Laboratory:** a kit becomes visible ONLY after the international dispatch, only to that laboratory (K1). Incoming list shows Kit ID, Customer ID, Order ID, Partner ID, LIS ID, courier, AWB, dispatch date. First scan → **Confirm Laboratory receipt**; LIS ID; analysis; second scan of the same Kit QR → upload with the kit confirmation pre-filled from that scan (server re-verifies; K4 kept).
- **Central Kit Details:** every custody step shows the responsible organisation (partner / LinusBio MENA / laboratory) and transport reference.
- **Customer progress:** "Received for shipment preparation", "Sent to the laboratory"; report "available" only after release (unchanged).
- **Five identifiers only**; no Sample ID or sample QR; courier numbers are logistics references.
- **Customer corrections:** Country/City search inputs removed; orange provisional consent badges removed from customer pages (records unchanged). **Wareed directory:** already integrated on the pilot (83 branches, inactive; orders route to synthetic branches) — verified, not changed.

## 3. Database migration (0025, additive)

Status values `dispatched_to_mena`, `received_at_mena`, `on_hold_at_mena`, `ready_for_shipment`; location type `central_inventory`; tables `central_locations` (one generic LinusBio MENA location), `lab_shipments`, `lab_shipment_items`; column `samples.central_location_id`; role `mena_inventory` and permissions `mena.view` / `mena.receive` / `mena.ship` (admins: view). No data changed; 0024 archive, Kit IDs, reports, rejected/replacement kits and the audit chain preserved.

## 4. Existing records (read-only investigation)

- **TRC-SA-00001 / TRC-SA-12/26-00035:** directly dispatched 13:43 to **DEV-LAB-01** (DHL / DHL-00001) under the retired workflow; status `dispatched`; no laboratory-side request recorded; DEV-LAB-01 is assigned only to synthetic lab accounts and `uat-lab`, and the owner's account has only the collection-staff role — hence "not recognised" (K1). **Not changed.** Owner decision: correct via Samples → Correct to *Dispatched to LinusBio MENA* (appended event with reason; tested), then MENA receipt and shipment to DEV-LAB-01; or let `uat-lab` receive it as a legacy shipment.
- **TRC-SA-00091…00097:** allocated 14:10, dispatched by the admin 14:13, received by collection staff 14:15–14:16. Visible to the branch only after dispatch — working as designed.

## 5. Negative checks (automated)

Refused and tested: direct Wareed→laboratory dispatch; MENA receipt before partner dispatch; duplicate MENA receipt; MENA receipt by collection staff or admins; shipment before acceptance; shipment of held/rejected kits (all-or-nothing); a kit in two prepared shipments; shipment to another laboratory than a fixed one; international dispatch outside a shipment; laboratory visibility before international dispatch; cross-laboratory access; duplicate laboratory receipt; collection staff creating shipments; unauthorised MENA summary access. Existing report-security, five-identifier, K1–K4 and audit-integrity suites pass.

## 6. ClamAV recovery

clamd had been OOM-killed (container "unhealthy", only freshclam running). `ConcurrentDatabaseReload no` was already configured (supported by ClamAV 1.4.7). Lasting correction: `TestDatabases no` for freshclam, which otherwise loads each new signature set for testing next to clamd's copy (~2 × 1 GB > 1.5 GB cap); clamd still verifies every database it loads. Config backed up, scanner restarted: ClamAV 1.4.7, signatures 28198 (1 Dec 06:26), ~970 MB, clean PDF `OK`, EICAR test string `FOUND`, no OOM after the journeys. Live journey report steps (upload → scan → QA → physician → release → download) pass. Reports quarantined during the outage: reprocess through the admin **Rescan** action (not marked safe manually).

## 7. Screenshots

`docs/milestone-k/screenshots-mena/`: MENA incoming queue, receipt, shipment prepared/dispatched (EN), central inventory, shipments and receipt in **Arabic (RTL)**, staff samples after dispatch to MENA. Collection Staff screens: `docs/milestone-k/screenshots-collection-staff/`. Mobile/tablet: the existing e2e mobile/RTL layout checks pass; MENA pages use the same responsive components (simulated browser testing only).

## 8. Remaining manual acceptance (owner) and open items

- **Manual UAT** per `docs/milestone-k/uat-guide.md` (MENA section added). The existing seven UAT scenarios and accounts are preserved; for MENA testing, grant the `LinusBio MENA inventory` role to a synthetic account from the Staff page (super admin) and set its password via `vm_18`.
- **Physical scanners/devices:** not tested (simulated camera and typed input only).
- **TRC-SA-00001:** owner decision (§4).
- **Quarantined reports from the outage:** admin Rescan.
- **`vm_42` comparison script:** its table-count query still references the pre-0024 `sample_code` column (integrity checks pass); update before the next restore comparison.
- **External approvals unchanged:** consent-pack amendment for Area of Collection and identity procedure; public website T&C, Privacy Policy, footer logo and commercial/regulatory approvals (website branch `website/public-update-dec-2026`, not published); production activation not authorised.
