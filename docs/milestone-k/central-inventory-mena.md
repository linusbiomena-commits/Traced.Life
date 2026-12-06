# LinusBio MENA Central Inventory, international shipment and laboratory workflow (migration 0025)

> **Superseded in part by D16 (6 Dec 2026, migration 0026):** partners no longer dispatch by domestic courier. LinusBio MENA physically picks ready kits up at the partner branch, then confirms arrival. See `partner-pickup.md`. Inspection, international shipment and the laboratory steps below are unchanged.

Owner instructions of 1 Dec 2026 ("Mandatory Central Inventory, International Shipment and Laboratory Workflow
Correction" and "Final Central Inventory, Courier Logistics, Laboratory Workflow and Live Deployment"). Supersedes the
direct partner-to-laboratory dispatch. The Collection Staff portal (registration QR, Partner ID → Kit ID, single Link
kit, eligibility, collection, packaging) is unchanged except for the dispatch destination.

## 1. Physical journey (same permanent Kit QR throughout)

| # | Step | Who | Sample status | Location type in custody |
|---|---|---|---|---|
| 1 | Kit generated (unused, at LinusBio MENA) | LinusBio MENA admin (`kit.manage`) | kit `generated` | — |
| 2 | Allocated to partner branch | admin | kit `allocated` | — |
| 3 | Dispatched to partner (unused kit) | admin | kit `dispatched` | — |
| 4 | Received by partner (scan/tick) | collection staff (`kit.receive`) | kit `received` (only now linkable) | — |
| 5 | Partner ID + Kit ID linked (one action) | collection staff | kit `assigned` | — |
| 6 | Sample collected / packaged / ready | collection staff | `collected` → `packaged` → `ready_for_dispatch` | branch |
| 7 | **Dispatch to LinusBio MENA** (package condition required; domestic courier/reference and notes optional) | collection staff | `dispatched_to_mena` | branch |
| 8 | **Receipt at MENA** (scan Kit QR; package condition; discrepancies) | MENA inventory (`mena.receive`) | `received_at_mena` | central_inventory |
| 9 | **Inspection**: accept / hold (reason) / reject (reason → existing recollection workflow) | MENA inventory | `ready_for_shipment` / `on_hold_at_mena` / `rejected` | central_inventory |
| 10 | **International shipment** prepared (one or many kits; manual courier, AWB, lab, dates, notes) | MENA inventory (`mena.ship`) | unchanged | — |
| 11 | **Dispatch to Laboratory** (all kits of the shipment, all-or-nothing); destination laboratory fixed here | MENA inventory | `dispatched` | central_inventory |
| 12 | Laboratory **first scan → Confirm Laboratory receipt** | lab operator of THAT laboratory | `received_by_laboratory` | laboratory |
| 13 | LIS ID entered (lab's own ID), analysis start/complete | lab operator | `analysis_in_progress` → `analysis_completed` | laboratory |
| 14 | Laboratory **second scan → report upload**; the second QR scan pre-fills the K4 kit confirmation for THIS upload (server re-verifies) | lab operator | report `quarantined` → scanned | — |
| 15 | QA review, physician review (children/flagged), personalisation, two-user release | LinusBio MENA reviewers | `report_available` only on release | — |

Refused (tested): direct partner→laboratory dispatch (`DIRECT_LAB_DISPATCH_NOT_ALLOWED`), MENA receipt before partner
dispatch, duplicate MENA receipt, MENA receipt by collection staff or by admins without `mena.receive`, shipment of a kit
not accepted / on hold / rejected / already in another prepared shipment, shipment to a laboratory other than a fixed one,
international dispatch through the generic action endpoint, laboratory visibility before the international dispatch, other
laboratories (K1), duplicate laboratory receipt.

## 2. Roles and permissions (least privilege)

| Permission | mena_inventory (new, MFA) | admin | super_admin | collection_staff | lab_operator |
|---|---|---|---|---|---|
| `mena.view` (queues, counts, shipments, logistics kit scan) | ✓ | ✓ (monitor) | ✓ (monitor) | — | — |
| `mena.receive` (receipt, accept, hold, reject) | ✓ | — | — | — | — |
| `mena.ship` (prepare, dispatch, cancel shipments) | ✓ | — | — | — | — |
| `custody.record_branch` (package, ready, dispatch to MENA) | — | ✓ (unchanged) | ✓ | ✓ | — |
| `custody.record_lab` (receipt, analysis, rejection) | — | ✓ (unchanged) | ✓ | — | ✓ (own laboratory only) |

MENA inventory sees logistics data only: Kit ID, Customer ID, Order ID, Partner ID, origin partner/branch, custody steps,
transport references. Never names, initials, age, gender, birth data, questionnaire answers or consent information
(`MENA_SAMPLE_KEYS`, tested). A super admin grants the role (Staff page).

## 3. Database (migration `0025_central_inventory.sql`, additive)

- Status checks widened on `samples`, `registrations`, `custody_events` (`dispatched_to_mena`, `received_at_mena`,
  `on_hold_at_mena`, `ready_for_shipment`); `custody_events.location_type` adds `central_inventory`.
- `central_locations` (one row `LBM-MENA-CI` "LinusBio MENA Central Inventory"; no address invented);
  `samples.central_location_id` (receiving location chosen at partner dispatch).
- `lab_shipments`, `lab_shipment_items` (one open shipment per kit; never deleted).
- Role `mena_inventory`, permissions `mena.view`/`mena.receive`/`mena.ship`; grants in `server/sql/production-roles.sql`.
- No data changed. Five identifiers only; courier/AWB are logistics references (handover JSON + shipment row), never a
  business identifier. Migration 0024 and its archive untouched. **Rollback:** the old backend (2251ca6) refuses nothing in
  the wider checks, but it would show unknown statuses for MENA-stage samples; a full rollback is the 0024-era procedure:
  restore the pre-0025 backup into a NEW database (`vm_41`) and switch with owner approval. Switching the image back alone
  is safe only while no sample has entered a MENA status.

## 4. Existing records (pilot investigation, 1 Dec 2026, read-only `vm_48` / `vm_49`)

- **TRC-SA-00001 / TRC-SA-12/26-00035** (DEV-RUH-01): kit generated/allocated/dispatched 30 Nov, received + linked 13:10,
  collected 13:41, packaged/ready 13:42, **directly dispatched 13:43 to DEV-LAB-01** (DHL / DHL-00001) under the old
  workflow. Status `dispatched`, laboratory DEV-LAB-01. No laboratory-side request for this sample was recorded. Only
  synthetic laboratory accounts and `uat-lab` are assigned to DEV-LAB-01; the owner's account `mohdmz@karama.tech` has only
  the collection-staff role. K1 makes the sample "not recognised" to any other account — the reason it could not be
  retrieved. **Not changed.**
- **Correction procedure** (owner decision per record; tested in `mena-central-inventory.test.ts`): an administrator with
  `custody.correct` appends a correction to `dispatched_to_mena` with a reason (Samples → sample → Correct; the original
  dispatch event stays), LinusBio MENA records the real physical receipt, accepts, and ships it to its already-fixed
  laboratory (DEV-LAB-01; any other laboratory is refused). Alternatively, `uat-lab` can receive it as a legacy direct
  shipment. Nothing is fabricated.
- **TRC-SA-00091…00097**: allocated 14:10, dispatched by the admin 14:13, received by collection staff 14:15–14:16.
  Kits become visible to the branch only after the admin's dispatch; before that they were "allocated" only. Working as
  designed; no change.

## 5. ClamAV (`vm_50_clamav_recover.sh`, 1 Dec 14:56 Riyadh)

clamd had been OOM-killed (container "unhealthy", only freshclam left). `ConcurrentDatabaseReload no` was already set;
`TestDatabases no` added to freshclam (it loaded every new signature set to test it next to clamd's copy, ~2 × 1 GB over
the 1.5 GB cap). Backups `/root/traced-config-backups/*.20261201T115633Z`. Result: ClamAV 1.4.7, signatures 28198
(1 Dec 06:26), 970 MB / 1.5 GB, clean PDF `OK`, EICAR test string `FOUND`. Reports quarantined during the outage are
reprocessed only through the admin **Rescan** action (never marked safe manually).

## 6. Also in this change

- Collection Staff Kits: category filter (incoming, available, linked, collected, sent to MENA).
- Laboratory incoming list: Kit ID, Customer ID, Order ID, Partner ID, LIS ID, courier, AWB, international dispatch date.
- Central Kit Details: each custody step shows the responsible organisation (partner / LinusBio MENA / laboratory) and the
  transport reference.
- Customer progress: "Received for shipment preparation" and "Sent to the laboratory"; timeline without logistics
  internals; "available" only after release (unchanged).
- Customer UI: Country/City search inputs removed (lists, Other city, District, postal code unchanged); orange
  provisional consent badges removed from customer pages (records unchanged; admins still see the exact status).
- Wareed directory: already integrated on the pilot (`PILOT_BRANCH_DIRECTORY`, 83 branches, inactive/unauthorised;
  orders route to synthetic test branches). Verified, not changed.
