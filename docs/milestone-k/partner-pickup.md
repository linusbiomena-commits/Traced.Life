# Partner Portal and LinusBio MENA physical pickup (D16, migration 0026)

Approved business change, 6 Dec 2026. It replaces the 0025 step "partner dispatches to LinusBio MENA by domestic
courier" with a **physical pickup by LinusBio MENA at the partner branch**. Everything after arrival at MENA
(inspection, international shipment, laboratory, reports) is unchanged. Decision record: `docs/DECISIONS.md` D16.

## 1. Naming

| Before | Now (EN / AR) | Technical identifiers (unchanged) |
|---|---|---|
| Collection Staff Portal / Staff Portal | **Partner Portal** / بوابة الشركاء | URLs `/traced/staff/…`, API `/api/v1/staff/…` |
| Collection staff | **Partner Staff** / موظفو الشريك | role `collection_staff`, permissions `custody.record_branch`, `kit.receive` … |
| Ready for dispatch | **Ready for MENA pickup** / جاهزة للاستلام من قبل لينوس بيو مينا | status `ready_for_dispatch` |
| — | **Picked up from Partner (in transit)** | new status `picked_up_from_partner` |
| Receipt at LinusBio MENA | **Arrival at MENA Central Inventory** | action `receive_at_mena` |

Old `/staff` URLs keep working. The five identifiers stay Kit ID, Customer ID, Order ID, Partner ID, LIS ID — no
Sample ID.

## 2. Journey and statuses

```
packaged ──(Partner Staff: Mark ready for MENA pickup)──▶ ready_for_dispatch
         ──(MENA at the branch: Confirm pickup from Partner)──▶ picked_up_from_partner   (= in transit)
         ──(MENA at the central store: arrival scan)──▶ received_at_mena ──▶ (0025 unchanged: accept/hold/reject → shipment → laboratory)
```

- **Ready for MENA pickup** (Partner Portal, `custody.record_branch`): package condition required, notes optional, no
  courier/tracking fields. The backend validates before accepting: kit linked to this branch's order, customer and order
  present, Partner ID present where the branch partner requires it, collected and packaged, consent not withdrawn,
  authorised branch. Recorded in the custody event handover: `readyFor: mena_pickup`, packaging status, origin
  branch/partner, the identifiers, employee (actor), timestamp, condition, notes.
- **Confirm pickup from Partner** (admin portal → Central Inventory → Partner Pickups, new permission `mena.pickup`,
  role `mena_inventory` only): choose the partner branch, scan each Kit QR (camera, USB scanner) or type the Kit ID; each
  kit is checked live (`POST /admin/mena/pickups/check`) and refused with a reason when not recognised, quarantined,
  at another branch, not ready, or already picked up. Confirmation (`POST /admin/mena/pickups/confirm`, 1–100 kits)
  records **one custody event per kit** — never a group record — with the shared internal batch reference `PB-<uuid>`,
  condition at pickup, discrepancies, pickup location `partner_branch:<code>`, the employee who marked it ready, and how
  the kit was identified (label scanned / Kit ID entered). Duplicates in the list and unscanned kits are never touched.
- **Arrival** is a separate Kit QR scan at the central store (`receive_at_mena`, condition required). Arrival before the
  pickup and a second arrival are refused (`TRANSITION_NOT_ALLOWED` / `STATUS_CHANGED`).

The domestic dispatch action is **removed in the backend**: `dispatch_to_mena` returns `422 DOMESTIC_DISPATCH_RETIRED`
from every route.

## 3. Partner acknowledgement (minimal, not fabricated)

After MENA has confirmed the pickup, an assigned Partner Staff member at that branch can tick **Acknowledge handover**
on the sample (`POST /staff/samples/acknowledge-handover`). It is stored in the append-only table
`custody_handover_acknowledgements` (one per pickup event; no update/delete), audited as
`custody.handover_acknowledged`, and never changes the status. It is refused before the pickup
(`PICKUP_NOT_CONFIRMED`), at another branch, and for MENA/lab/admin accounts. A pickup without an acknowledgement is
shown as "not acknowledged" — nothing is inferred.

## 4. Permissions

| Action | Permission | Roles |
|---|---|---|
| Mark ready, acknowledge handover | `custody.record_branch` (+ branch assignment) | `collection_staff` (Partner Staff) |
| View pickup queue / branches | `mena.view` | `mena_inventory`, admins (view only) |
| Check / confirm pickup | `mena.pickup` (new) | `mena_inventory` |
| Arrival, inspection, shipment | `mena.receive`, `mena.ship` (0025) | `mena_inventory` |

Laboratory accounts still cannot see a kit until the international dispatch (K1).

## 5. Partner inventory view

Partner Portal → Kits shows database counts for the branch only (`GET /staff/kits/summary`): incoming, available,
linked, collected, packaged, awaiting pickup, picked up, history. The kit list now includes consumed kits with their
history.

## 6. Visibility of the new steps

- **Kit Details** timeline: "Ready for MENA pickup (partner, branch)", "Picked up by LinusBio MENA @ partner branch",
  "Handover acknowledged by partner", then arrival and the 0025 steps.
- **Customer** progress: `picked_up_from_partner` maps to the existing "sample on its way" step; nothing internal is
  shown.

## 7. Database — `0026_partner_pickup.sql` (additive only)

- Status checks on `samples`, `registrations`, `custody_events` widened by `picked_up_from_partner`.
- New table `custody_handover_acknowledgements` (+ no-update/delete/truncate triggers, sample index) and
  `GRANT SELECT, INSERT … TO traced_app` in `production-roles.sql`.
- New permission `mena.pickup`, granted to `mena_inventory`.
- No column dropped, no row updated or deleted.

## 8. Transition procedure for existing records

- **`dispatched_to_mena` (0025 domestic dispatch)**: kept as recorded, with their courier/reference. They stay
  receivable at MENA (`receive_at_mena` accepts both statuses) and appear in *Awaiting arrival*. **No pickup event is
  created for them.**
- **`ready_for_dispatch`**: these were marked ready under the old wording; they simply appear in the Partner Pickups
  queue. If the old ready event lacks a package condition, MENA records the condition at pickup.
- **Direct-to-laboratory dispatches (pre-0025, e.g. TRC-SA-00001)**: unchanged; the 0025 correction procedure
  (`central-inventory-mena.md` §4) still applies.
- History is never rewritten; the Kit Details timeline shows old dispatch events as they happened.

## 9. Rollback

- Frontend: redeploy the previous Vercel deployment.
- Backend: `vm_23_preview_set_ref.sh <previous ref>`. The 0026 schema is additive and harmless to the previous backend,
  except that a sample already in `picked_up_from_partner` cannot be received by the old code (it only accepts
  `dispatched_to_mena`). Before a backend rollback, receive in-transit kits at MENA, or correct them with an audited
  correction (owner decision).
- Full rollback: switch to the pre-0026 restore database with owner approval.

## 10. Tests

- Backend: `server/test/partner-pickup.test.ts` (ready validation and retired dispatch; queue and counts; negative
  permission/branch/status cases; batch with duplicate/ineligible kits; acknowledgement rules and append-only; inventory
  counts with isolation; legacy `dispatched_to_mena` receivable without a fabricated pickup) plus the updated custody,
  MENA, privacy and frontend suites.
- Browser: `tracking-custody.spec.ts` drives Partner Portal ready → Partner Pickups (branch, typed Kit ID, condition,
  confirm) → partner acknowledgement → arrival → shipment → laboratory, EN and AR.
- Pilot: `deploy/oci/e2e/preview-journey.mjs` D16 checks (vm_13).
