# TRACED restricted pilot: owner UAT guide (K1–K4)

**For:** the owner, testing by hand on the restricted pilot https://www.tracedmena.life with **synthetic data only**.
**Status (1 Dec 2026):** the UAT accounts and scenarios are **not created on the pilot yet**. They need the owner's Oracle sign-in first (steps in §1). This guide contains **no passwords, tokens or authenticator secrets**: you choose every password yourself through a captured reset link.

## 1. Before UAT (owner sign-in needed)

1. Sign in to Oracle in PowerShell. A browser window opens:
   ```powershell
   & "C:\Users\muzza\oci-cli-venv\Scripts\oci.exe" session authenticate --region me-riyadh-1 --profile-name TRACED
   ```
2. Deploy K4 to the pilot (backup → build → switch → journeys → website). The exact commands are in `docs/HANDOVER.md` → *Exact next action*. Run the UAT seed only after the journeys pass.
3. Run the UAT seed **once**. It refuses to run if any `uat-*` account already exists:
   - upload `deploy/oci/e2e/uat-seed.mjs` to the `ops/` folder of the backups bucket;
   - run `vm_38_uat_seed.sh <vault>` on the server.
   - The output lists every step (OK/FAIL) and the identifiers of each scenario. **Use the identifiers it prints.** The ones in §3 are from the local dry run, and the pilot will give different numbers.
4. If the seed reports any FAIL, do not start UAT. The wrapper will refuse a second run. Clean-up:
   - restore the backup taken in step 2 with the existing restore procedure;
   - then rerun the seed.
   - The synthetic accounts can also be deactivated from the admin portal, but their fixed addresses then block a rerun.

## 2. Accounts

All accounts use the captured domain `@preview.tracedmena.test`. Mail to these addresses is **written to a file on the server, never sent**.

| Account | Role | Portal (sign-in) | You set the password? |
|---|---|---|---|
| `uat-customer` | customer (orders A, A2, B, C1, C2, D, E) | `/traced/account/sign-in/` | yes |
| `uat-collector` | Partner Staff (role `collection_staff`), DEV-RUH-01 | `/traced/staff/sign-in/` (Partner Portal) | yes |
| `uat-coordinator` | home-visit coordinator, DEV-RUH-01 | `/traced/staff/sign-in/` | yes |
| `uat-lab` | laboratory operator, DEV-LAB-01 | `/traced/lab/sign-in/` | yes |
| `uat-reviewer` | report reviewer (QA, personalisation, release) | `/traced/admin/sign-in/` | yes |
| `uat-physician` | physician reviewer | `/traced/admin/sign-in/` | yes |
| `uat-partner-viewer` | partner report viewer, DEV-RUH-01 | `/traced/staff/sign-in/` | yes |
| `uat-partner-downloader` | partner report downloader, DEV-RUH-01 | `/traced/staff/sign-in/` | yes |
| `uat-admin` | admin (Kit Details, inventory, orders) | `/traced/admin/sign-in/` | yes |
| `uat-partner-other-branch` | partner viewer at another branch | — | no (seed-verified isolation only) |
| `uat-auditor` | auditor | — | no (seed-verified only) |
| `uat-seed-releaser` | seed only | — | no: **deactivated** by the seed |
| `uat-seed-admin` | super admin used by the seed | — | no: password discarded. **Deactivate it after UAT** from your own super-admin account |

**Setting a password:**
- Run `vm_18_captured_link.sh uat-<name>@preview.tracedmena.test` on the server. It prints the newest captured link for that address.
- Open the link in the browser (after passing the pilot gate) and choose a password. Use a **different password for every account**.
- Accounts that release reports or use Kit Details (`uat-reviewer`, `uat-admin`) must set up an authenticator app at first sign-in. Fresh codes are required for release and for MFA reset.

The pilot gate password is yours. It is not recorded anywhere in the repository.

## 3. Scenarios

All scenarios belong to the one synthetic customer. Identifiers are from the **local dry run**: replace them with the ones the pilot seed prints.

| Scenario | Tested person | State after seeding | Kit ID | Order ID | Partner ID | LIS ID |
|---|---|---|---|---|---|---|
| A | Noura UAT-Adult, adult (Myself), in store | report **released** | TRC-SA-00001 | TRC-SA-12/26-00001 | WRD-UAT-A001 | LBUATA001 |
| A2 | Noura UAT-Adult again (returning customer, P0 fix) | new order awaiting collection | — | TRC-SA-12/26-00002 | — | — |
| B | Layla UAT-Child, child, guardian | report **awaiting physician** (mandatory under 18) | TRC-SA-00002 | TRC-SA-12/26-00003 | WRD-UAT-B001 | LBUATB001 |
| D | Huda UAT-Dependent, adult dependent | report **ready for release** | TRC-SA-00003 | TRC-SA-12/26-00004 | WRD-UAT-D001 | LBUATD001 |
| C1 | Reem UAT-HomeVisit, child, home visit | visit scheduled, staff assigned, not collected | — | TRC-SA-12/26-00005 | — | — |
| C2 | Sara UAT-HomeKit, adult dependent, home kit | kit returned and received; customer-declared sample | TRC-SA-00004 | TRC-SA-12/26-00006 | — | — |
| E | Amal UAT-Recollect, adult dependent, in store | first kit **rejected** by the laboratory (TRC-SA-00007, history kept); recollection with a **new** kit TRC-SA-00008, same Order ID; awaiting dispatch | TRC-SA-00008 | TRC-SA-12/26-00007 | — | — |

These are the identifiers of the **final local dry run** (fresh database). The pilot will give different numbers: use the ones the pilot seed prints. There is **no Sample ID** (D10 final): the Kit ID identifies each sample.

The batch also contains two spare kits: one dispatched to the branch but not received, and one generated only.

## 4. What to check

Record each item as Pass, Fail or Not tested, with the date. **Do not mark an item passed unless you did it yourself.**

**Customer (`uat-customer`, EN and AR)**
- [ ] My Orders lists the seven orders with Customer ID, Order ID, date and status.
- [ ] A new *Myself* registration with the same details is accepted (P0 fix); the Review page shows the **Important information** note directly above *Submit registration* (EN and AR, mobile and desktop).
- [ ] Scenario A: My Reports shows the released report and it opens. B and D do not show a report.

**Partner Staff — Partner Portal (`uat-collector`)**
- [ ] Sample lists show the five identifiers (Kit ID, Customer ID, Order ID, Partner ID, LIS ID; no Sample ID), with **initials, age and gender only**. No full name, date of birth or questionnaire answers appear.
- [ ] The portal is titled **Partner Portal** (AR: بوابة الشركاء) in the header and sign-in page.
- [ ] (D16, migration 0026) Samples → a packaged sample → **Mark ready for MENA pickup** (package condition required, notes optional). There are **no courier, tracking or dispatch fields** and no dispatch button.
- [ ] After LinusBio MENA confirms the pickup, the same sample shows **Acknowledge handover**; tick the box and submit. A second acknowledgement is not offered. Before the pickup, acknowledgement is refused.
- [ ] Kits page: database tiles for available, linked, collected, packaged, awaiting pickup, picked up and history — your branch only.
- [ ] Released reports are not visible (staff reports page refused).

**Coordinator (`uat-coordinator`)**
- [ ] C1 shows the visit, the assigned staff member and the minimum contact details for telephone coordination. No home address is stored (D11).

**Laboratory (`uat-lab`)**
- [ ] The dashboard and history show only samples routed to DEV-LAB-01, with the five identifiers.
- [ ] Searching history by Kit ID or Order ID works.
- [ ] Report upload: the Kit ID confirmation field **refuses paste**.
- [ ] Report upload: typing the Kit ID from the label, or scanning the kit QR (camera button or USB scanner), is accepted. Another kit's label is refused.

**Reviewer (`uat-reviewer`, authenticator required)**
- [ ] D: release with a fresh code succeeds. (QA for D was done by the seed-only reviewer, so you are a different user: rule D6.)
- [ ] D, then revoke: the release is withdrawn in the same step (D7). Afterwards the customer no longer sees the report.
- [ ] B: release is refused until the physician has reviewed.

**Physician (`uat-physician`)**
- [ ] B appears in the physician queue and can be reviewed.

**Partner (`uat-partner-viewer`, `uat-partner-downloader`)**
- [ ] Only operational status appears (Kit ID, "completed", release time). **No file opens or downloads** (D5).

**Admin (`uat-admin`, authenticator required): Kit Details (K3)**
- [ ] Open `/traced/admin/kit-scan/`, scan or type the Kit ID for A. One page shows: overview and QR; identifiers; order and customer; indicators; sample, laboratory and LIS; report versions; timeline; audit.
- [ ] The same page in Arabic (right to left).
- [ ] C2's kit shows the customer-declared collection and the return.
- [ ] Quarantine and recovery: recovery needs a reason and both confirmations (D9).
- [ ] Scenario E: Kit Details of TRC-SA-00007 (pilot number may differ) show the rejected sample and its history; the replacement kit belongs to the same Order ID; the rejected kit cannot be linked again.

**Physical checks (owner and site staff)**
- [ ] Print a 45 × 25 mm label on the real label printer. Check it is readable and scans with the branch USB scanner and a phone camera.
- [ ] Scan the permanent kit QR at the laboratory upload step.

**LinusBio MENA central inventory (`uat-mena`, MFA; migration 0025 — new account, password via `vm_18`)**
- [ ] Central inventory: tiles show database counts; *Awaiting pickup* lists the kit marked ready by the partner with Kit ID, Customer ID, Order ID, Partner ID and origin branch — no patient name, initials, age or gender.
- [ ] (D16) **Partner Pickups**: filter by partner, branch, status and Kit ID. Select DEV-RUH-01, scan the Kit QR (camera or USB scanner) or type the Kit ID → the kit is verified and added; set the condition at pickup → **Confirm pickup from Partner**. A second pickup of the same kit is refused; a kit from another branch or a kit not yet ready is refused with a reason.
- [ ] Arrival: scan the Kit QR again → **Confirm arrival at MENA Central Inventory** (package condition). Arrival before pickup and a second arrival are refused.
- [ ] Hold (reason required) blocks shipment; **Accept for shipment preparation** resolves it; **Reject** needs a reason and leads to the existing recollection.
- [ ] International shipments: select one or several kits, laboratory, courier, airway bill, dates, notes → **Prepare shipment** → **Dispatch to Laboratory**. No courier booking or charge is made.
- [ ] `uat-collector` and `uat-admin` cannot confirm a pickup, receive at MENA or create shipments.
- [ ] Kit Details (admin) timeline shows: ready for MENA pickup (partner) → picked up by LinusBio MENA at the partner branch → handover acknowledged → arrival → shipment.

**Laboratory (`uat-lab`) — after the international dispatch only**
- [ ] The kit is NOT visible to the laboratory while it is at or on its way to LinusBio MENA.
- [ ] Incoming list shows Kit ID, Customer ID, Order ID, Partner ID, courier, AWB and dispatch date. First Kit QR scan → **Confirm Laboratory receipt**; duplicate receipt refused.
- [ ] LIS ID, start/complete analysis; second scan of the same Kit QR → upload section with the kit confirmation pre-filled from that scan.

**Existing direct-dispatch record (TRC-SA-00001)** — decide: correct it through Samples → Correct to *Dispatched to LinusBio MENA* (reason required; history kept) and receive it at MENA, or let `uat-lab` receive it as a legacy direct shipment. See `central-inventory-mena.md` §4.

## 5. After UAT

- Deactivate `uat-seed-admin` from your own super-admin account.
- Send the completed checklist. Failures become fixes; passes are recorded in `docs/TEST_STATUS.md` with your name and date.
- **Not in scope of UAT:**
  - real patients, real branches, real sample collection;
  - production activation;
  - real-inbox email delivery (captured mail only).
  - Each of these needs its own approval.
