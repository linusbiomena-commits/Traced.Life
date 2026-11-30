# Package 2C: customer orders and partner kit linking (restricted pilot)

Owner authorisation: 30 Nov 2026. Synthetic data only. Builds on Packages 2A/2B (identifiers, kit inventory) and
Milestone 2 (consent pack draft r1 + Part C questionnaire). Migration **0019**.

## Customer: My Orders

| Requirement | Implementation |
|---|---|
| Permanent Customer ID | Shown on My Orders, in every order, in the confirmation email and to partner staff (`users.customer_code`, issued at email verification) |
| Multiple orders | Unchanged: one account, any number of orders; list split into **Current** and **Past** (report available, cancelled, rejected) |
| Correct patient or dependent | `GET /me/patients` lists the people already registered on the account; the patient step offers "Someone you registered before" (fills the fields; the server reuses that person's record) |
| Collection method | `registrations.collection_method` = `wareed_branch` (default, all existing orders) · `wareed_home` · `home_kit` (approved B2). Server rules: home visit needs a mobile number (B3); no home kit under 18 (B3/K3); home kit needs a hand-over choice: Wareed drop-off, DHL or Aramex (B13), stored in `home_kit_handover` |
| Wareed branch / delivery option | Wareed directory preview (unchanged); home-kit hand-over choice as above |
| Consent / required questionnaire / optional questionnaire | Milestone 2 (consent pack draft r1; Part C section 1 required, Q1–Q10 skippable) |
| Confirm order, unique Order ID | Order ID = `TRC-SA-MM/YY-XXXXX` (tracking ID), shown on confirmation and in My Orders |
| No Kit ID needed to order | Correct: the kit is linked later by partner staff |
| Track current and historical orders | My Orders + order page (timeline, status, collection method, linked Kit ID) |

**Pilot limits:** a Wareed home visit is recorded but not scheduled; a home kit is recorded but not shipped (full home
workflows and their statuses are Milestone 4). The confirmation email still shows branch collection instructions for
these methods.

## Order confirmation email

Existing `registration_confirmation` template (Resend in the pilot, dev mail locally), EN and AR, TRACED MENA logo,
now titled *order*: Order ID, **Customer ID, order date, order status, collection method**, the order QR, branch
details and a **Track my order** button (signed-in order page). One per order (outbox dedupe key
`registration_confirmation:<order>`). No questionnaire answers, consent choices or findings.

## Partner staff: permanent Kit QR linking

At the branch: scan the customer's order QR (opens the collection session) → scan or type the kit → enter the Partner
ID → check consent and questionnaire status → verify identity → collect.

| Rule | Enforcement |
|---|---|
| Kit belongs to the staff member's partner and branch | Only a kit **received** at the session's branch, of the branch's partner, can be linked; another branch's or partner's kit answers `KIT_NOT_RECOGNISED` (indistinguishable from unknown) |
| Identify customer and order | Order view (`GET /staff/collection-sessions/:id/order`) and kit lookup (`POST /staff/kits/lookup`): Order ID, Customer ID, patient initials, status |
| Partner ID | Existing `POST /staff/collection-sessions/:id/partner-ref` (Package 2A), now on the scan screen |
| Link Kit ID ↔ Customer ID ↔ Order ID | `kit_assignments` (0015) + kit event `linked`; kit status `received → assigned` |
| No duplicate assignments | One active kit per order and per kit (unique indexes); a second kit needs a replacement reason (`ORDER_HAS_KIT`), the replaced kit returns to `received` |
| Never reuse consumed kits | At collection the kit is attached to the sample (`samples.kit_ref`) and becomes `consumed`; the database trigger refuses any later status change |
| Recollection | The consumed kit stays with the rejected sample; the order's link is released (`recollection: <reason>`) and a new kit must be linked |
| Eligibility before payment and collection | `orderChecks`: `paymentEligible` = mandatory consent 4/4 in force; collection additionally needs Part C section 1, no hair products in 48 h, and a linked kit (`KIT_NOT_LINKED`). Enforced in `confirmCollection` |
| Read-only consent and questionnaire | Mandatory count (x/4), O1–O3 choices, guardian relationship and child agreement, sample-section answers (`questionnaire.read_sample`); never lifestyle answers; no staff endpoint can sign or change consent |

New permission `kit.link` (collection staff). Every link, relink, lookup and order view is audited.

## Not done in 2C (by design or later milestones)

- Payment: not built; only the eligibility flag exists.
- Home-visit scheduling, home-kit shipping and their statuses: Milestone 4.
- Laboratory view of the kit-linked sample information: Milestone 4.
- Courier tracking number typed by the customer (B13): Milestone 4.
