# Staff two-step verification, identity-simulation guard and privileged-account review

Security hardening of 6 Dec 2026 (migration 0027). Local implementation; pilot deployment needs owner approval.

## 1. Policy

| Role | Two-step verification |
|---|---|
| Partner Staff (`collection_staff`), home-visit coordinator | **Required** (new in 0027) |
| LinusBio MENA inventory, laboratory operator, report reviewer, physician reviewer, partner report viewer/downloader, admin, super admin, auditor | Required (unchanged) |
| Customer | Not required |

Enforcement is on the server: `requirePermission` / `requireAnyPermission` call `assertMfa` before any permission
check. An account that has not enrolled gets `403 MFA_SETUP_REQUIRED`; an enrolled account that signed in with only its
password gets `403 MFA_REQUIRED` until it enters a code. The portals redirect to the two-step page, but they are not
the control. Automation (journey scripts, tests) enrols with real authenticator codes; nothing bypasses the check.

**Pilot setting `PILOT_MFA_OPTIONAL`** (refused in production). When `true`, accounts that have **not** enrolled can
still use plain sign-in. From 0027 on, an account that **has** enrolled must always pass its second step, even in that
mode, so the owner and administrators can protect their accounts before the pilot switches to mandatory.
`vm_59_pilot_mfa_mode.sh mandatory|optional` switches it (owner approval). Re-running `vm_07` resets it to optional.

## 2. Enrolment (self-service)

1. Sign in. If two-step is required, the portal opens **Set up two-step verification** automatically. Otherwise, go to
   **Settings → Two-step verification → Set up two-step verification** (Admin and Partner Portal settings).
2. **Start setup**, then scan the QR code with an authenticator app (or type the key shown under it).
3. Enter the 6-digit code and choose **Turn on two-step verification**.
4. Save the 10 one-time recovery codes somewhere safe and offline, then choose **I have saved my codes**.

Enrolment ends the account's other sessions. Settings shows the status ("On" / "Not set up", and whether the role
requires it).

## 3. Recovery

- **Phone unavailable, recovery codes available:** on the verification page choose **Use a recovery code instead**. Each code
  works once. Afterwards, create a new set: Settings → Two-step verification → **Create new recovery codes** (needs a
  current authenticator code; the old set stops working).
- **Phone and recovery codes lost:** a super administrator opens Admin → Staff → the account → **Reset two-step
  verification** (needs a reason and the super admin's own fresh code; refused for one's own account; audited
  `staff.mfa_reset`). The person sets it up again at the next sign-in.
- **No lockout of the last super administrator:** keep at least **two** named super administrators on real e-mail
  domains, each enrolled with recovery codes stored separately. The privileged-account tool (section 5) refuses to
  run if no real-domain super admin would remain active.

## 4. Safe transition on the pilot (owner approval at each step)

1. Back up (`vm_22`) and check the restore (`vm_41`).
2. Deploy the new backend (`vm_02 <vault> <ref> traced_preview` → migration 0027; `vm_23 <ref>`) and the portal (Vercel).
   `PILOT_MFA_OPTIONAL` stays `true`, so nobody is forced yet.
3. The owner enrols their own super-admin account and a second super administrator, and stores the recovery codes.
4. Privileged-account review (section 5): inventory, owner decision, then deactivation of approved synthetic accounts.
5. Owner approves `vm_59_pilot_mfa_mode.sh mandatory`. Every staff account then sets up two-step at its next sign-in.
   Rollback: `vm_59_pilot_mfa_mode.sh optional`.
6. Fixed UAT accounts: whoever uses them enrols their own authenticator at first sign-in (the shared password from the
   Vault is unchanged). The one-time `uat-seed.mjs` relies on plain sign-in and is not re-run after step 5.

## 5. Privileged-account review

- `vm_57_privileged_inventory.sh` (read-only SQL) or `vm_58_privileged_accounts.sh <ref> inventory` lists every
  `super_admin`, `admin` and `auditor` account with status, MFA, last sign-in, audited actions and a category:
  real domain (owner to confirm), fixed UAT, seed, temporary synthetic.
- `vm_58_privileged_accounts.sh <ref> deactivate` is a dry run. `… deactivate yes` deactivates **only** active
  seed/temporary accounts on IETF-reserved test domains (`.test`, `.example`, `.invalid`, `.localhost`,
  `example.com/.net/.org`). It never touches a real e-mail domain, never deletes, never changes roles (audit and custody
  references stay valid), revokes sessions and pending links, writes one `staff.deactivated` audit entry per account,
  and refuses production.
- Real-domain accounts are only changed by the owner through Admin → Staff (suspend, deactivate or change roles).

## 6. Identity-simulation guard

The simulated identity outcome ("Verified / Failed" without a document) exists only for synthetic testing:

- needs `DEV_IDENTITY_VERIFICATION=true`, which the configuration refuses in production;
- and the order's customer account must use an IETF-reserved test domain (`server/src/lib/synthetic.ts`);
- otherwise the scan view hides the control, the endpoint answers `403 SIMULATION_NOT_ALLOWED` (audited
  `identity.dev_simulation_refused`) and nothing is recorded;
- at collection a simulated result is refused (`IDENTITY_NOT_VERIFIED`) in production or if the account is no longer
  synthetic.

The staff-led document check and guardian verification are unchanged and remain mandatory before collection.

## 7. Tests

`staff-mfa-mandatory.test.ts` (every staff role, server gate, re-sign-in), `pilot-mfa-optional.test.ts` (enrolled
accounts verify even in pilot mode), `identity-simulation-guard.test.ts`, `privileged-accounts.test.ts`; browser:
Partner Portal sign-in → two-step enrolment through the real page (`e2e/helpers.ts` `enrolTwoStepUi`).
