# Collection Staff workflow simplification and collection eligibility (owner instruction, 1 Dec 2026)

Local implementation on `feature/traced-portal`. Restricted pilot only; production untouched. Synthetic data only.

## 1. Live "Blocked" — confirmed root cause

Read-only diagnosis on the pilot (`vm_46_collection_blockers.sh`, `vm_47_kit_link_trace.sh`, 11:35–11:40 Riyadh):

| Input | Owner's order `TRC-SA-12/26-00035` (session opened 11:14 by the owner's staff account) |
|---|---|
| Order status / method / branch | awaiting collection · Wareed branch · DEV-RUH-01 (staff authorised there) |
| Mandatory consent | complete (not withdrawn, current pack) |
| Required questionnaire + residence | complete |
| Hair-product restriction | not active |
| Patient identity | verified (11:17 and later) |
| Guardian | not applicable (self) |
| Payment | recorded paid 11:19 (payment is not a collection condition) |
| Partner ID | **saved** 11:19:58 with the separate Save button |
| Permanent kit | **not linked** — 0 kit assignments ever; no kit-link request reached the server |
| Kits available at DEV-RUH-01 | 19 received (linkable) |

**Classification:** a *legitimate unmet requirement* (`KIT_NOT_LINKED`), not a calculation, migration-0024 or stale-status
defect. The server calculation and the data were correct. The *interface* caused it: the kit link and the Partner ID
were two separate actions with separate buttons, the kit field had no camera scanner, and the screen showed a generic
"Blocked" badge with the reason only in a box further down. A Partner ID could be saved without a kit, which looked
like the order was linked.

## 2. Implemented

**Single "Link kit" action** — `POST /staff/collection-sessions/:id/link` `{ partnerRef, code }` (needs `kit.link` and
`partner_ref.record`). In ONE database transaction: partner-ID format and uniqueness, session ownership, current order
and its status, authorised branch and partner, kit recognised at that branch, kit lifecycle (received; not consumed,
assigned, dispatched, damaged, missing or revoked), one active kit per order / order per kit, then both associations and
both audit events (`order.partner_ref_recorded`, `kit.linked`). Any failure rolls back both. A repeated submission
returns `unchanged: true` and changes nothing; the button is also locked while a request runs. The response returns the
refreshed order view (identifiers + eligibility).

**Staff screen** (`dist/portal/js/pages/staff-scan.js`):
- Order: eligibility headline first — **"Eligible for collection"** or **"Not yet eligible for collection"** with the
  exact outstanding requirements (EN/AR), each mapped 1:1 to a server condition:
  `KIT_NOT_LINKED`, `PARTNER_REF_MISSING`, `CONSENT_WITHDRAWN`, `CONSENT_RENEWAL_REQUIRED`, `QUESTIONNAIRE_INCOMPLETE`,
  `HAIR_PRODUCTS_48H`, `IDENTITY_NOT_VERIFIED`, `GUARDIAN_NOT_VERIFIED`, `COLLECTION_METHOD_HOME_KIT`.
- Linked identifiers: Kit ID, Customer ID, Order ID, Partner ID, LIS ID (LIS entered later by the laboratory). No Sample ID.
- Link section: **1. Partner ID**, **2. Kit QR or Kit ID** with a dedicated **Scan kit QR** camera button (existing
  `QrScanner`; permission errors, invalid-label message, success feedback with Kit ID and status, camera released on
  success / stop / page hide), USB scanner input (Enter resolves the code in place, never submits) and typed Kit ID,
  **3. Link kit**. The separate Partner ID **Save** button is removed. After linking, the screen reloads and eligibility
  refreshes immediately. Replacement of a linked kit / correction of a Partner ID ask for a reason only when needed.
- **Identity Verification card removed.** Patient identification stays a real server requirement (the sample record
  references the verification; nothing is auto-verified or bypassed). When it is still open it appears in the
  eligibility list with its action (staff blind match of the original document) inside the order card; when done it
  disappears. The guardian check works the same way for children.
- Collect button: enabled only when the server says eligible, the checklist is complete and (while required) the area
  is recorded.

**Server conditions:**
- New explicit condition `PARTNER_REF_MISSING`: consent-pack orders collected by staff at a partner branch need the
  Partner ID (same scope as the guardian and area checks). Shown in eligibility and enforced at collection. Historical
  and legacy orders and laboratory processing are not affected.
- The eligibility identity indicator now uses the same rule as collection (a verification made before a patient-detail
  correction no longer counts), so the screen never shows "eligible" when collection would refuse.

## 3. Area of collection — policy dependency (NOT removed on the pilot)

- Source: approved consent pack **LBM-TRC-CON-001 v1.0, Part C §1**, question `collection_area` (who: staff,
  `required: true`; "Back of head, scalp end marked / Other: ___"). It is also shown to the laboratory as part of
  section 1.
- Prepared locally: setting `COLLECTION_AREA_POLICY=not_collected` hides the field, the server stops requiring it and
  stores **nothing** (never a default such as "Back of head"). Default remains `required`, so the pilot still asks for it.
- Historical `samples.collection_area` values are preserved; the laboratory view shows "not answered" for samples
  collected without it.
- **Approval needed to remove it completely:** a revised consent pack / questionnaire (LBM-TRC-CON-001 v1.1 or later)
  approved by the clinical lead and QA that removes or changes Part C §1 "area of collection", plus confirmation from
  the US laboratory (LinusBio) that the field is not needed for analysis or report interpretation. Then set the policy
  on the pilot.

## 4. Identity / guardian — policy dependency

- Removing the *card* is done. Removing the *requirement* would need an approved change to the collection SOP and
  identity-verification policy (patient identification before an invasive sample; guardian verification for minors)
  signed off by clinical governance and the data-protection officer. Not changed: `samples.identity_verification_id` is
  mandatory in the database; no automatic verification; the 3-attempt blind-match limit stays.

## 5. Tests

- Backend `npm test`: **454 / 454** (8 new in `server/test/collection-link-eligibility.test.ts`: atomic save, both
  rollback directions, kit already linked, permissions/ownership, idempotent repeat, exact reasons, Partner ID enforced
  at collection, area policy required/not collected). Existing tests updated where they collect consent-pack orders
  without a Partner ID.
- Browser e2e (Playwright): **33 / 33** after fixes. The first full run found 4 failures, 3 of them real defects of this
  change, all fixed: (a) eligibility did not list "kit not linked" for orders placed without the consent pack, although
  collection refuses them (`KIT_REQUIRED`) — now listed for every staff-collected order; (b) the screen required the area
  for every order while the server requires it only for consent-pack orders — the flag now matches the server exactly;
  (c) at recollection the rejected kit was taken for an active link and the form was folded away — the link state now
  uses the active kit association.
- Screenshots: `docs/milestone-k/screenshots-collection-staff/` (EN result, ready to collect, confirmed; AR result; mobile).

## 6. Not done here (needs the original instruction text)

"Removal of residential search boxes", "Consent history badge correction" and "Wareed branch directory integration" are
not in this session's history, so their exact requirements are unknown. The residence step currently has search boxes
above Country and City (`dist/portal/js/pages/questionnaire-steps.js`, `search: true`). Nothing was changed for these
three items; please resend those instructions.

## 7. Deployment

Not deployed. The restricted-pilot deployment needs the owner's approval and Oracle sign-in (the session expired at
11:44 Riyadh). No migration is needed (code and configuration only; `COLLECTION_AREA_POLICY` stays `required`).
Deployment: `vm_22` backup → build/switch with `vm_23 <commit>` → website deploy → journeys `vm_13` / `vm_28` (the
journey script collects consent-pack orders and will need the Partner ID step) → gate check.
