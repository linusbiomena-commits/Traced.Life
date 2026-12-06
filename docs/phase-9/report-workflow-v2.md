# Revised report review workflow (restricted synthetic pilot, 7 Dec 2026)

Migration `0032_report_workflow_v2.sql` (additive). Pilot-only: every route answers 404 unless `PILOT_REPORTS` and
`PILOT_REPORT_RELEASE` are on, and both are refused in production. Synthetic data only; no clinical thresholds or
clinical text are generated; the routing rule is unchanged.

## Principles
- LinusBio MENA decides. A physician records a clinical decision; it **returns to LinusBio MENA**. A physician never
  releases a report and never sends it to the laboratory.
- Anything other than an approved physician decision **blocks release** until LinusBio MENA resolves it (refers again
  or returns the report to the laboratory for correction).
- An approved physician decision must be **accepted** by a LinusBio MENA reviewer before personalisation and release.
- A laboratory correction produces a new version; QA, physician and personalisation are renewed for it.
- Customers see neutral stages only: **Report in review** (any internal stage) and **Report available** (released).
- Release is automatic and idempotent once confirmed (one report-ready e-mail, no attachment); confirmation by
  authenticator code for accounts that enabled two-step verification, otherwise by password.

## States
| State | Meaning |
|---|---|
| `awaiting_qa` | Laboratory version uploaded, clean, no review yet |
| `quarantined` | Unsafe or unscanned laboratory file (cannot be reviewed) |
| `under_review` | QA review in progress (responsible reviewer recorded) |
| `correction_required` | Returned to the laboratory; new version or reopened QA |
| `awaiting_physician` | Referred to a named physician or any authorised physician |
| `physician_returned` | "Physician Review Completed — Awaiting MENA Decision" |
| `awaiting_personalisation` | QA (and any physician approval) done; final PDF needed |
| `ready_for_release` | Final personalised PDF uploaded and checked |
| `released` / `revoked` / `replaced` | Terminal states (history kept) |

## Transition matrix
| From | Action | To | Who |
|---|---|---|---|
| `awaiting_qa`, `correction_required` | Start / reopen QA | `under_review` | Report reviewer |
| `under_review` | Approve QA (no rule, no referral) | `awaiting_personalisation` | Report reviewer |
| `under_review` | Approve QA (routing rule or referral) | `awaiting_physician` | Report reviewer |
| `awaiting_personalisation`, `ready_for_release`, `physician_returned` | Refer to Physician | `awaiting_physician` | Report reviewer |
| `awaiting_physician` | Submit clinical decision (4 options) | `physician_returned` | Assigned (or any, if unassigned) physician |
| `physician_returned` (approved) | Accept physician approval | `awaiting_personalisation` or `ready_for_release` | Report reviewer |
| `physician_returned` (not approved) | Accept | refused (`PHYSICIAN_DECISION_BLOCKS_RELEASE`) | — |
| `under_review`, `physician_returned`, `awaiting_personalisation`, `ready_for_release` | Return to Laboratory for Correction | `correction_required` | Report reviewer |
| `awaiting_personalisation`, `ready_for_release` | Upload final personalised PDF | `ready_for_release` | Personalisation permission |
| `ready_for_release` | Approve & Release to Customer | `released` | Release permission + confirmation |
| any active state | Reassign responsible reviewer | unchanged | Responsible reviewer; anyone with review permission when the owner is inactive or unauthorised |

Physician decisions: Clinical Review Approved, Further Investigation Required, Corrections Required, Clinical Review
Not Approved. Remarks are required for every decision except approval. Referral reasons: routing rule, clinical
assessment, laboratory-flag query, follow-up of further investigation, other (remarks required).

## Permission matrix
| Capability | Report reviewer | Physician reviewer | Admin / Super admin (no report role) | Customer |
|---|---|---|---|---|
| Dashboard | all reports | assigned + unassigned awaiting physician + own decisions | no | no |
| Open record (audited) | yes | same scope as dashboard (404 otherwise) | no | no |
| QA, refer, accept, correction, reassign | yes | no | no | no |
| Clinical decision | no | yes (in scope) | no | no |
| Personalise / release | per permission | no | no | no |
| My Reports | — | — | — | own released reports only |

## Release policy
- `two_person` (default, and the only value allowed in production): the QA approver never releases the same version.
- `synthetic_single_reviewer` (pilot switch `PILOT_RELEASE_POLICY`, `vm_67`): the QA approver may release only when
  **every** record-level condition holds — customer account on a reserved test domain, the latest verified identity
  check used the synthetic simulation method (refused in production), first laboratory version. Any doubt fails safe
  to two people. The policy used is stored with the release and is immutable; all other release checks are unchanged.

## Notifications
Internal `review_task` e-mail (generic text and a link, no patient, order or kit data) to the physician on referral, to
the responsible reviewer when a physician returns a decision, and to the new owner on reassignment. Failed report-ready
e-mails are counted on the dashboard.
