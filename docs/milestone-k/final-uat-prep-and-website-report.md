# TRACED MENA — Final UAT Preparation and Public Website Update Completion Report

1 December 2026, Riyadh time. Prepared by Claude (Account 2). Production activation remains **unauthorized**; nothing
here activates production, real patients, real branches or international data sharing.

## 1. Summary

| Area | Result |
|---|---|
| Oracle authentication | Valid session; expires **11:44:27 Riyadh** (re-sign-in needed for further VM work after that) |
| P0 evidence (`vm_44`, read-only) | Supporting evidence only, **not definitive** (§2) |
| Live UAT seed (`vm_38`) | **124 / 124 OK**, scenarios A, A2, B, C1, C2, D, E (§3) |
| UAT accounts | 13 synthetic accounts; 9 owner setup links captured; directory in `uat-account-directory.md` |
| Public website | All requested corrections done **locally**, not published (§5); 4 owner files missing |
| Tests | Portal checks pass; e2e 32/33 full run + failing spec 4/4 on rerun (timing flake); pilot journeys from this morning 184/184 + 21/21 |
| Commits | `feature/traced-portal` `dc3fbd1`; `website/public-update-dec-2026` `c0b8319` (not merged, not deployed) |

## 2. P0 evidence (read-only, no records changed)

- API log lines for PATIENT_LOCKED / PATIENT_DETAILS_DIFFER: **0**. The container was restarted during the deployment,
  so the original request is no longer in the log.
- Non-synthetic customer accounts: 11. Their self patients: day precision without collection 1, day with collection 1,
  month without 2, month with 1.
- Accounts matching the defect's trigger shape (full date of birth stored + an earlier collected sample): **1**.
- Interpretation: consistent with the reproduced defect (fixed in `38bceb4`), but it does **not prove** that this
  account hit the error. Proof would need the original request log or the user's report.

## 3. UAT seed

- First attempt (11:00) **refused** by its own safety guard: `uat-%` matched the 28 Nov final-UAT accounts
  (`uat-*-u1128`), which are a different set. I did not delete, deactivate or bypass anything. The guard was
  narrowed to the seed's own addresses; the old accounts are untouched.
- Second run at 11:13 (a fresh clock hour; rate limit not changed or bypassed): **124 OK, 0 failed**.
- Five identifiers only; no Sample ID; 0 quarantined samples on UAT orders; the seed-only releaser is deactivated.

| Scenario | Order ID | Kit ID | Customer ID | Partner ID | LIS ID |
|---|---|---|---|---|---|
| A released | TRC-SA-12/26-00036 | TRC-SA-00077 | CUS-SA-00049 | WRD-UAT-A001 | LBUATA001 |
| A2 new order | TRC-SA-12/26-00037 | — | CUS-SA-00049 | — | — |
| B child, physician | TRC-SA-12/26-00038 | TRC-SA-00078 | CUS-SA-00049 | WRD-UAT-B001 | LBUATB001 |
| C1 home visit | TRC-SA-12/26-00040 | — | CUS-SA-00049 | — | — |
| C2 home kit | TRC-SA-12/26-00041 | TRC-SA-00080 | CUS-SA-00049 | — | — |
| D ready for release | TRC-SA-12/26-00039 | TRC-SA-00079 | CUS-SA-00049 | WRD-UAT-D001 | LBUATD001 |
| E replacement kit | TRC-SA-12/26-00042 | TRC-SA-00084 (rejected TRC-SA-00083) | CUS-SA-00049 | — | — |

## 4. Accounts, MFA and walkthrough

- Directory (portal, sign-in URL, role, organisation/branch/lab, setup status, scenarios): `docs/milestone-k/uat-account-directory.md`.
- Passwords: the owner runs `vm_18_captured_link.sh <email>`, opens the link after the pilot gate and chooses each
  password. No password, link or token is in chat or in the repository.
- MFA: `uat-admin` and `uat-reviewer` enrol an authenticator at first sign-in. Scenario D release needs a fresh code.
- Still owner-led (gate cookie expired; Claude does not type passwords): disclaimer above Submit Registration in EN/AR,
  registration and kit QR flows, Scenario D release.
- Sample label pages: staff/admin label pages and label/QR endpoints are gone. **Finding:** `/traced/s/` (static
  "TRACED sample label" notice for old printed QR codes, no data) is still deployed. Recommend retiring it in the next
  approved deployment.

## 5. Public website (local preview only — branch `website/public-update-dec-2026`)

| Item | Status |
|---|---|
| Arabic regulatory statement | Replaced with the exact owner text. Note: «كإختبارعن» has no space; kept verbatim for your confirmation |
| English equivalent | DRAFT: "The test is classified by the competent regulatory authorities as an environmental exposure test in relation to wellness." Needs approval |
| Terms and Conditions / Privacy Policy | **Not changed — approved documents not available.** Please give the exact file paths |
| Footer logo | **Not changed — file not available.** Please give the exact file path |
| What We Test hero | **Fixed.** Root cause: the scrape turned `url(%23b)` inside the theme CSS data URI into `url("https://traced.life/…/%23b")`; the nested quotes made the browser drop the oval mask. Restored the references; existing animation code runs again. AR/EN, desktop/mobile frames in `docs/website-update-2026-12/evidence/` |
| Science page | Headline and supporting line on the "Our science" slide in white (computed `rgb(255,255,255)`), targeted only |
| Results pages | Verified: only the footer changes |
| Social links | Instagram, TikTok, Facebook, X (exact URLs) on all 55 pages; LinkedIn removed |
| Store packages | Single 2,499 · Duo 4,799 (2,399.50/test) · Care Membership 8,999 annual (2,249.75/test), SAR incl. VAT; exact inclusions EN/AR; comparison table; enquiry CTA only; responsive 3/2/1 columns, no horizontal scroll |
| Privacy finding | US Shopify trackers still load (Microsoft Clarity, Awin, Seal Subscriptions, goaffpro, Shopify beacons, traced.life checkout preloads, azurefd ads). Recommend removal — owner decision |

## 6. Notes

- Commit `dc3fbd1` was authored with a different e-mail than the repository's usual identity. It is already pushed;
  it was not rewritten (no force-push). Future commits use the repository identity.
- Whether pushing the website branch creates a Vercel *preview* build depends on the Git integration, which I could
  not check (Vercel connector not signed in). Earlier deployments were made by CLI. No production deployment was made.
- Rollback database `traced_preview_r_20261201_pre0024` is preserved. D3/D11 decisions and the geographic directory are unchanged.

## 7. Approval checkpoint — stopped here

Before anything is published, please:
1. Approve or correct the English regulatory draft and confirm the Arabic spacing.
2. Approve the package content and prices for publication.
3. Provide the T&C, Privacy Policy, footer logo and the three screenshots (exact file paths).
4. Decide on removing the US trackers and on retiring `/traced/s/`.
5. Complete the UAT password setup, MFA and walkthrough.
