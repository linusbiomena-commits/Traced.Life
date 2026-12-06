# Staff two-step verification, identity-simulation guard and privileged-account review

Security hardening of 6 Dec 2026 (migrations 0027 and 0028). Local implementation; pilot deployment needs owner approval.

## 1. Policy (owner decision, 6 Dec 2026: optional for every role)

Two-step verification is **optional for every role**, staff and customers alike (migration 0028, additive; it
supersedes the "required" flags of 0027 without rewriting it). Nobody is forced to enrol and no screen demands it.

| Account state | Sign-in |
|---|---|
| Two-step **not** turned on | E-mail and password |
| Two-step turned on | E-mail and password, then the authenticator code (or a one-time recovery code). **Always**: there is no bypass for an account that has turned it on |

On the server, `requirePermission` / `requireAnyPermission` still call `assertMfa` before any permission check. A
session needs a second step exactly when its account has two-step turned on (`requiresMfa` follows the account, not
the role); until the code is entered such a session gets `403 MFA_REQUIRED`. Role permissions, branch isolation,
rate limiting, lockout, password reset and session security are unchanged.

`PILOT_MFA_OPTIONAL` has **no effect** from 0028 on (kept only so existing environment files still load).
`vm_59_pilot_mfa_mode.sh` is deprecated and refuses `mandatory`.

**Operations that ask for a fresh authenticator code.** Releasing or revoking a report review, revoking a laboratory
report, creating a personal-data export and resetting another person's two-step verification still require a current
code from the person doing it. An account without two-step cannot perform them until it turns two-step on. Whether
these should instead accept password re-authentication for accounts without two-step is an open owner decision; the
current behaviour is unchanged until it is approved.

## 2. Turning two-step on or off (self-service)

**On:** Admin or Partner Portal → **Settings → Two-step verification → Set up two-step verification** → **Start
setup** → scan the QR code (or type the key) → enter the 6-digit code → **Turn on two-step verification** → save the
10 one-time recovery codes offline → **I have saved my codes**. Enrolment ends the account's other sessions.

**Off:** Settings → Two-step verification → **Turn off two-step verification**. Needs the account password **and** a
current authenticator code (or a recovery code), in a session that has already passed its second step. Turning it off
removes the authenticator secret and every recovery code, ends all other sessions, and is audited
(`auth.mfa_disabled`; refused attempts are audited with the reason). Rate limited (5 per hour).

## 3. Recovery

- **Phone unavailable, recovery codes available:** on the verification page choose **Use a recovery code instead**. Each code
  works once. Afterwards, create a new set: Settings → Two-step verification → **Create new recovery codes** (needs a
  current authenticator code; the old set stops working).
- **Phone and recovery codes lost:** a super administrator opens Admin → Staff → the account → **Reset two-step
  verification** (needs a reason and the super admin's own fresh code; refused for one's own account; audited
  `staff.mfa_reset`). The account can then sign in with its password and may set two-step up again from Settings.
- **No lockout of the last super administrator:** keep at least **two** named super administrators on real e-mail
  domains, each enrolled with recovery codes stored separately. The privileged-account tool (section 5) refuses to
  run if no real-domain super admin would remain active.

## 4. Deployment notes (owner approval required)

1. Back up (`vm_22`) and check the restore (`vm_41`).
2. Build and deploy the backend that contains 0028 **together**: `vm_02 <vault> <ref> traced_preview` (applies the
   migrations) immediately followed by `vm_23 <ref>`, then the portal. Do not apply 0028 under an older image: the older
   code reads the role flag and would let an enrolled account skip its second step.
3. After deployment: an enrolled account is asked for its code on every fresh sign-in; an account without two-step signs
   in with its password and is never sent to a setup page.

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

`optional-two-step.test.ts` (every role signs in without enrolment; enrolled accounts always verify; voluntary
enrolment; turning off needs password and code, ends other sessions, is audited and rate limited),
`identity-simulation-guard.test.ts`, `privileged-accounts.test.ts`; browser: voluntary setup and the turn-off form in
the Admin and Partner Portal settings (`admin.spec.ts`, `staff.spec.ts`, `login.spec.ts`).
