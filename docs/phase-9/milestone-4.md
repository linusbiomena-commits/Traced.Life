# Milestone 4: collection workflows, identity, laboratory alignment, final role permissions

Owner instruction of 30 Nov 2026 (supersedes all earlier collection-staff and laboratory visibility rules).
Restricted synthetic pilot only. Migration **0020** (`server/migrations/0020_collection_workflows.sql`).

## Final role-permission matrix (enforced in the API, not only the UI)

| Role | Can see | Cannot see |
|---|---|---|
| **Collection staff** (`collection_staff`) | Kit ID, Customer ID, Order ID, Partner ID, LIS ID; patient initials, age, gender; collection method; **completion indicators**: mandatory consent status + count (4/4), required questionnaire completed/incomplete, optional questionnaire completed/partial/skipped, guardian authorisation + verification, identity verification, kit association, payment status + eligibility, collection eligibility with reasons, collection / shipment / laboratory / report-upload status; home visits **assigned to them** (order, initials, appointment) | Individual consent choices, signatures, consent documents, any questionnaire answer, customer contact data, reports. Permission `questionnaire.read_sample` was **removed** from the role (0020). |
| **Home-visit coordinator** (`home_visit_coordinator`, new) | Home visits of their branches with the **minimum contact data** (account holder name + mobile) to arrange them; records contact attempts, appointments, assigned staff, payment status | Consent choices, answers, reports; cannot collect samples |
| **Laboratory operator** (`lab_operator`) | Kit ID, Customer ID, Order ID, Partner ID, LIS ID; initials, age (whole years), gender; Part C section A questions + answers (birth information **restricted**, age shown instead), area of collection, collection date; section B Q1–Q10 questions + answers with answered / unanswered / skipped; sample condition, status, shipment, custody, analysis, report upload status. Granted `questionnaire.read_sample` + `questionnaire.read_lifestyle` | **Any consent information** (status, count, choices, documents, signatures, history), full name, birth date/month/year, contacts, guardian data, ID numbers. A sample routed to another laboratory answers "not recognised". |
| **Authorised admin** | Complete linked record according to permissions: consent pack card (choices, signature evidence), both questionnaire sections, operations record (payment, home visit, home kit, identity attempts, Part D requests), kit record, custody, reports | — (every sensitive view audited) |
| **Customer** | Own orders and dependents: progress, consent card (change/withdraw), questionnaire, home-kit steps, Part D requests | — |

Partner staff can never sign or change a customer's consent (no staff endpoint does).

## Collection workflows

**1. Wareed branch.** Scan the order QR → link a kit received at the branch → Partner ID → indicators (4/4 consent, required
questionnaire) → payment status → identity (blind match) → guardian (blind match, when the consent was signed by a guardian)
→ area of collection → collect → package → ready → dispatch (courier, tracking number, destination laboratory, optional
shipment reference). Blocked with a reason when: consent withdrawn / renewal required, required questionnaire missing,
hair products in 48 h, kit not linked / not at this branch / consumed, identity or guardian not verified, area missing.
Fields produced during collection (area, collection date) are validated at collection, never before (no circular rule).

**2. Wareed home visit** (mobile number required). Statuses (append-only `home_visit_events`): requested → awaiting contact /
contact attempted / contacted → scheduled (appointment) → staff assigned → completed (set automatically at collection) or
cancelled / rescheduling required. Collection itself uses the same QR + kit + identity flow at the home.
*7 Dec 2026 correction (migration 0035):* a home visit is registered **without a branch** (home location + mobile
required; Tracking ID and QR issued at once). Home-visit coordinators see such requests and **assign one of their own
Wareed home-visit branches** explicitly (never automatic or by proximity); scheduling, staff assignment and QR use need
that branch first. A home kit returned by DHL/Aramex is also registered without a branch; an administrator assigns the
receiving branch before the kit. (Since `1234e99` there is no identity step at collection.)

**3. Home self-collection kit** (adults only, B3). `home_kit_events`: requested → kit assigned (admin scans a kit from
inventory) → kit prepared → kit dispatched (courier + tracking, manual) → kit received by customer → collection DECLARED by
the customer (needs valid consent, section 1 complete, no hair products in 48 h) → awaiting sample return (Wareed drop-off,
DHL or Aramex with tracking number) → sample returned (partner staff scan the returned kit: sample created with
`collection_mode = customer_declared`, no staff session, **no identity verification**) → forwarded to laboratory (at dispatch).
"Coming soon: Pay for shipping online" shown as text only.

## Identity and guardian verification (approved B4)

Staff look at the original document (type only: national ID, iqama, passport, GCC ID, family card, birth certificate),
compare the photo, and type the name and birth month/year (patient) or full name + relationship confirmation (guardian)
exactly as the document shows. The server compares with the record (case, spacing and Arabic diacritic/letter-variant
insensitive) and answers only *matched / not matched* and the attempts left. 3 failed attempts per person per order in
12 h, then admin review (no override); 15 checks per hour per staff member. Stored: method `staff_blind_match`, subject,
document type, outcome, failure reason (internal), staff member, time. **No document number, no image.** The development
"simulate" control still exists only where `DEV_IDENTITY_VERIFICATION` is on (refused in production).

## Payment status

`order_payment_events` (append-only): unpaid → paid (needs valid mandatory consent) / cancelled; paid → refunded / cancelled.
Records date/time, optional reference, note, actor. No amounts, gateways, invoices or refund policy.

## Laboratory alignment

The permanent Kit QR (or typed Kit ID) resolves the sample in every custody and laboratory scan (historical sample labels
still work). The destination laboratory is set once at dispatch; after a required consent is withdrawn, the laboratory can
still receive or reject but not start/complete analysis or mark the report available (message: "Further processing of
this sample is not permitted", no consent detail). Report uploads reuse Package 1 unchanged and are refused for a sample
routed to another laboratory.

## Digital Part D

`/traced/account/data-rights/` with the exact Part D wording (placeholder "[privacy email ●]" kept). Requests:
withdraw all required consents (C1–C4), withdraw O1, stop news and offers (O2/O3), access, copy, correct, destroy.
Withdrawals take effect at once through the existing consent change records (serialised with payment and collection by
the order lock); other requests go to the admin queue (`/traced/admin/data-rights/`, reply due in 30 days). Reference
`DRR-SA-00001`; details encrypted (AES-256-GCM); history append-only; nothing deleted automatically.

## Kit label 45 × 25 mm

New size in the label page and an actual-size PDF download (one page per label, `PrintScaling /None`) for one kit or a
batch, recorded as a print (reprints need a reason). The QR is the kit's own permanent opaque QR (decoded and verified to
resolve to the same kit); text: Kit ID and "TRACED MENA" only. **Not physically validated** on the 1.7 mL tube or printer.

## Not done / open

- Real-patient use of any of this (pilot gate, synthetic data only).
- International access to optional lifestyle answers from overseas: synthetic pilot only; needs DPO, legal and clinical
  approval (the approved pack keeps lifestyle answers in Saudi Arabia).
- Physical label validation; payment processing; courier integration; home-visit external booking (none built).
- The PDF's Kit ID text was verified by text extraction; its visual rendering was not checked in a PDF viewer.
