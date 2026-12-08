# Final report — Partner Portal renaming and LinusBio MENA physical pickup (D16)

Date: 6 Dec 2026 (Riyadh). Environment: restricted pilot only (`www.tracedmena.life` behind the pilot gate,
database `traced_preview`). Production database `traced` untouched (migrations 0001–0011). Design and procedures:
`partner-pickup.md`; decision record `docs/DECISIONS.md` D16.

## 1. What changed

| Area | Result |
|---|---|
| Naming | "Collection Staff Portal / Staff Portal" → **Partner Portal / بوابة الشركاء**; "collection staff" → **Partner Staff / موظفو الشريك** in EN and AR (portal header, sign-in, settings, admin role label, instructions, errors). Roles, permissions, API endpoints and `/staff` URLs unchanged |
| Partner responsibilities | Receive kits, inventory, link Kit ID + Partner ID, collect, package, **Mark ready for MENA pickup** (جاهزة للاستلام من قبل لينوس بيو مينا), acknowledge the physical handover. No courier, no dispatch |
| Domestic dispatch | Removed in the backend: `dispatch_to_mena` → `422 DOMESTIC_DISPATCH_RETIRED` on every route; no dispatch button or courier fields in the Partner Portal |
| Ready validation | Kit linked to this branch's order, customer + order, Partner ID where required, collected + packaged, consent not withdrawn, authorised branch, package condition required |
| Ready record | Identifiers, partner, branch, packaging status, package condition, employee, timestamp, notes (custody event, append-only) |
| Partner inventory | Database counts per branch: available, linked, collected, packaged, awaiting pickup, picked up, history |
| MENA Partner Pickups | New section in Central Inventory: queue filtered by partner, branch, status and Kit ID; camera / USB / typed scanner with per-kit verification; **Confirm pickup from Partner** (تأكيد استلام العينة من الشريك), individually or in batch, one custody event per kit, shared `PB-` batch reference; duplicate, ineligible, wrong-branch and not-ready kits refused with a reason |
| Partner acknowledgement | Minimal and real: the partner employee ticks *Acknowledge handover* with their own account after MENA's confirmation; append-only table; never changes status; nothing inferred when absent |
| Statuses | Ready for MENA pickup (`ready_for_dispatch`) → Picked up from Partner / in transit (`picked_up_from_partner`, new) → Arrival at MENA (`received_at_mena`, separate scan) → inspection, international shipment, laboratory (unchanged) |
| Identifiers | Exactly five (Kit ID, Customer ID, Order ID, Partner ID, LIS ID); Sample ID not reintroduced |
| Visibility | Kit Details timeline (ready → pickup at partner branch → acknowledgement → arrival); customer progress maps the pickup to "sample on its way" |
| Permissions | New `mena.pickup` (role `mena_inventory` only), enforced in backend routes and frontend; partner, laboratory and admin accounts refused (403) |
| Database | Migration `0026_partner_pickup.sql`, additive only (status checks widened, new acknowledgement table with no-update/delete triggers, new permission). No drop, no update, no delete |

## 2. Tests

- Local backend (vitest, real PostgreSQL): **475/475**, including the new `partner-pickup.test.ts` (ready validation,
  retired dispatch, queue and counts, negative permission/branch/status cases, batch with duplicate and ineligible
  kits, acknowledgement rules and append-only enforcement, inventory isolation, legacy record receivable without a
  fabricated pickup).
- Local browser (Playwright, Edge): **33/33** — Partner Portal ready → MENA Partner Pickups (branch, typed Kit ID,
  condition, confirm) → partner acknowledgement → arrival → acceptance → international shipment → laboratory, EN and
  AR, mobile layouts. (First full run 32/33: one test still expected the old "Staff navigation" label; corrected.)
- Live pilot journey `vm_13`: **213/213**, including 12 D16 checks (condition required, ready, domestic dispatch
  refused, queue without patient data, partner and laboratory cannot confirm a pickup, wrong branch refused, arrival
  before pickup refused, acknowledgement before pickup refused, pickup confirmed, duplicate refused, acknowledgement
  recorded, arrival). Live registration journey `vm_28`: **21/21**.

## 3. Deployment evidence (restricted pilot)

| Step | Evidence |
|---|---|
| Oracle authentication | Owner signed in (session token, profile TRACED) |
| Backup | `vm_22`: `db/preview/traced_preview-20261206T064900Z.dump.gpg`, 66 entries, 1.22 MB, sha256 `246deb03…1195` |
| Recovery check | `vm_41`: restored into NEW `traced_preview_r_20261206_pre0026` (0001–0025; 95 samples, 151 registrations, 26 report files, 465 custody events, 4,555 audit entries; audit chain intact) |
| Migration | `vm_02 <vault> e81b56b traced_preview`: applied 1 (0026); verification re-run applied 0; roles applied |
| Backend | `vm_23 e81b56b`: healthy; previous `c35df38` |
| Frontend | Vercel `dpl_DWWPwpvTYQXLvJqPvfuYX7cARebF` (previous `dpl_14WHWJMN44YAkDxHoUfdqSTA5rRc`) |
| Pilot gate | Pickups and Partner Portal pages 303 → pilot access, portal JS and API 401, public pages 200 |
| Health | `vm_31`: 2.0 GB memory available, API 115 MB, ClamAV 981 MB, PostgreSQL 153 MB |
| Transition inventory | `vm_54` (read-only): 0 kits waiting at a partner, 0 legacy `dispatched_to_mena` in transit, 0 pickups recorded for legacy dispatches; 2 synthetic pickups + 1 acknowledgement from the journey |

Commits on `feature/traced-portal` (not merged into main): `e81b56b` (change), `f4038de` (deployment record +
`vm_54`).

## 4. Live screenshots

Taken in the pilot by the synthetic account `uat-mena` (role `mena_inventory`; identity checked before any
screenshot): central inventory EN/AR, Partner Pickups awaiting / picked-up-and-arrived EN, scanner section EN,
Partner Pickups AR, mobile 375 px (no horizontal scrolling). Stored in the private evidence folder
`../TRACED MENA/Audit-Evidence-Private/screenshots/d16-live-2026-12-06/` (they show synthetic staff addresses, so they are
not committed). Committed, sanitised local screenshots of the complete flow: `docs/phase-6/screenshots/b03-*`
(including `b03-partner-ready-for-mena-pickup.png`, `b03-mena-pickup-scanned.png`, `b03-mena-pickup-confirmed.png`,
`b03-partner-handover-acknowledged.png`, `b03-mena-pickups-ar.png`).

Not taken live: the Partner Portal (needs the owner to sign in as `uat-collector`); the local browser suite covers it.

## 5. Historical records and transition

- No historical record was deleted, rewritten or back-filled; no MENA pickup event was fabricated.
- Legacy `dispatched_to_mena` records keep their courier data and remain receivable at MENA; old dispatch events stay
  in the Kit Details timeline as they happened. On the pilot none are currently in transit.
- Samples marked ready under the old wording simply appear in the pickup queue (none at deployment time).
- Pre-0025 direct laboratory dispatches (e.g. TRC-SA-00001) are unchanged; the 0025 correction procedure still applies.
- Test kit TRC-SA-00115 was not used.

## 6. Rollback

Frontend: promote `dpl_14WHWJMN44YAkDxHoUfdqSTA5rRc`. Backend: `vm_23_preview_set_ref.sh c35df38` — first receive at
MENA (or correct, owner decision) any kit already in `picked_up_from_partner`, which the old backend cannot receive.
Full rollback: switch to `traced_preview_r_20261206_pre0026` with owner approval.

## 7. Findings from the live check (not fixed in this release)

1. Partner Pickups ignores a `?status=` value in the address (opens on "Awaiting pickup"); the filter itself works.
   Low; affects bookmarked links only.
2. At desktop widths below ~1300 px the pickup queue table scrolls horizontally (nine columns; branch names wrap).
   Low; no overflow of the page itself (mobile 375 px verified).

## 8. Boundaries respected

No production data or database change, no real-patient processing, pilot gate and ClamAV kept, no role bypass, no paid
infrastructure, no IAM or DNS change, no courier booking or charge, no merge into main, no credentials handled
(passwords and sign-ins by the owner), no use of the owner's super-admin account, no fabricated evidence.

## 9. Next

Resume the independent operational ERP audit with the scope Admin ERP, Partner Portal, MENA Partner Pickups, Central
Inventory, International Shipments, Lab ERP and Report Management (public website and Store excluded).
