# TRACED UAT — account and scenario directory (restricted pilot, 1 Dec 2026)

Seeded live by `vm_38_uat_seed.sh` at 11:13 Riyadh on `traced-api:38bceb4` / `traced_preview` 0001–0024:
**124 steps OK, 0 failed** (`RESULT: all steps OK`). Read-only check `vm_45_uat_inventory.sh` at 11:17.
All data is SYNTHETIC (`@preview.tracedmena.test`, mail captured on the server, never sent). No passwords, links or
tokens are recorded here. Host for every portal: `https://www.tracedmena.life` (pilot gate first).

## Accounts

"Setup" = a one-time password-setup (reset) link is captured on the server. The owner fetches it with
`deploy/oci/vmrun.sh vm/vm_18_captured_link.sh <email>`, opens it in the browser after the pilot gate and chooses the
password. Claude never types the passwords.

| Email | Role | Portal / sign-in URL | Organisation / branch / lab | Setup | Scenarios |
|---|---|---|---|---|---|
| `uat-admin@…` | Admin | `/traced/admin/sign-in/` | TRACED (Kit Details, inventory, orders) | link captured; **MFA at first sign-in** | all (oversight) |
| `uat-customer@…` (Customer ID `CUS-SA-00049`) | Customer | `/traced/account/sign-in/` | — | link captured | A, A2, B, C1, C2, D, E |
| `uat-collector@…` | Collection staff | `/traced/staff/sign-in/` | Wareed DEV-RUH-01 (synthetic) | link captured | A, A2, B, D, E |
| `uat-coordinator@…` | Home-visit coordinator | `/traced/staff/sign-in/` | Wareed DEV-RUH-01 | link captured | C1 |
| `uat-lab@…` | Laboratory operator | `/traced/lab/sign-in/` | DEV-LAB-01 | link captured | A, B, D, E (rejection) |
| `uat-reviewer@…` | Report reviewer (QA / personalisation / release) | `/traced/admin/sign-in/` | TRACED | link captured; **MFA at first sign-in** | D (release), A |
| `uat-physician@…` | Physician reviewer | `/traced/admin/sign-in/` | TRACED | link captured | B |
| `uat-partner-viewer@…` | Partner report viewer | `/traced/staff/sign-in/` | Wareed DEV-RUH-01 | link captured | A (released report) |
| `uat-partner-downloader@…` | Partner report downloader | `/traced/staff/sign-in/` | Wareed DEV-RUH-01 | link captured | A |
| `uat-partner-other-branch@…` | Partner viewer, other branch | — | other branch | none (seed-verified isolation) | — |
| `uat-auditor@…` | Auditor | — | — | none (seed-verified) | — |
| `uat-seed-releaser@…` | seed only | — | — | **deactivated** by the seed | — |
| `uat-seed-admin@…` | super admin used by the seed | — | — | password discarded; **deactivate after UAT** | — |

The 28 Nov final-UAT accounts (`uat-*-u1128@…`) are a separate older set and were left untouched.

## Scenarios (five identifiers; no Sample ID anywhere)

| Scenario | Order ID | Kit ID | Customer ID | Partner ID | LIS ID | Live state |
|---|---|---|---|---|---|---|
| A adult, in-store, released | `TRC-SA-12/26-00036` | `TRC-SA-00077` | `CUS-SA-00049` | `WRD-UAT-A001` | `LBUATA001` | report available |
| A2 returning customer, new order | `TRC-SA-12/26-00037` | — (not collected) | `CUS-SA-00049` | — | — | awaiting collection |
| B child, guardian, physician review | `TRC-SA-12/26-00038` | `TRC-SA-00078` | `CUS-SA-00049` | `WRD-UAT-B001` | `LBUATB001` | analysis completed, awaiting physician |
| C1 Wareed home visit | `TRC-SA-12/26-00040` | — (not collected) | `CUS-SA-00049` | — | — | awaiting collection, staff assigned |
| C2 adult home kit (Aramex return) | `TRC-SA-12/26-00041` | `TRC-SA-00080` | `CUS-SA-00049` | — | — | sample collected (customer-declared) |
| D adult dependent, ready for release | `TRC-SA-12/26-00039` | `TRC-SA-00079` | `CUS-SA-00049` | `WRD-UAT-D001` | `LBUATD001` | analysis completed — **owner releases as `uat-reviewer` (MFA)** |
| E rejected kit + replacement | `TRC-SA-12/26-00042` | `TRC-SA-00084` (rejected: `TRC-SA-00083`) | `CUS-SA-00049` | — | — | replacement collected, awaiting dispatch |

UAT kit batch `TRC-SA-00077 .. TRC-SA-00084` (kit 81 dispatched to the branch, not received; kit 82 generated only).

## MFA enrolment (owner, for `uat-admin` and `uat-reviewer`)

1. Pass the pilot gate, open the setup link (from `vm_18`) and choose a unique password.
2. Sign in at `/traced/admin/sign-in/`. The portal shows the authenticator enrolment page with a QR code.
3. Scan it with an authenticator app on your phone (Google/Microsoft Authenticator, 1Password …) and enter the 6-digit code.
4. Keep the shown recovery information private. A fresh 6-digit code is required for every report release (Scenario D)
   and for MFA resets.
5. Claude does not see or type the password or the codes.

## Walkthrough checks still to do (owner session, after the gate)

- Review page: the disclaimer above **Submit Registration** in EN and AR.
- Obsolete Sample label pages: `/traced/staff/label/` and `/traced/admin/sample-label/` are **not in the deployed build**
  (verified in `dist/`), and the label/QR endpoints were deleted by 0024. **Finding:** `/traced/s/` is still deployed. It is a
  static page titled "TRACED sample label" that a phone camera opens when an OLD printed sample QR is scanned; it shows
  a fixed notice only (no data, no API call). Recommendation: retire it (or retitle it as a kit notice) in the next
  approved deployment. Owner decision; not changed.
- Registration flow (A2 / C1) and the kit QR flow at collection; Scenario D release; Scenario E replacement kit.
