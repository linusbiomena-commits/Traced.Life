# K3 — Central Kit Details (1 Dec 2026)

**Status:** implemented and tested locally. Deployment details are recorded in `docs/HANDOVER.md`. No migration. **No new portal:** this extends the existing admin kit page (`/traced/admin/kit/?id=…`) and kit scanner (`/traced/admin/kit-scan/`).

## What an authorised administrator sees after scanning or typing a permanent Kit ID

The API is `POST /admin/kits/scan` (permanent kit QR, USB scanner, camera, or a typed `TRC-SA-xxxxx`) and `GET /admin/kits/:id`. Both require `kit.manage` (admin or super admin, with two-step verification). Both return the existing kit record plus `details`, built by `server/src/modules/identifiers/kit-details.ts`.

| Section | Contents |
|---|---|
| Kit overview | Permanent Kit ID, kit QR image (opaque token, no personal data), product (TRACED), lifecycle status, current location / responsible organisation, created and status-change times |
| Per linked order (current and history) | **Identifiers (exactly five):** Kit ID, Customer ID, Order ID (link to the audited order page), Partner ID, LIS ID; "Not entered yet" when an external ID is missing.<br>**Order:** product, order status, order date, collection method, partner, branch, link time and who linked it, replacement flag, release time and reason. |
| Customer / tested person | Relationship (self, child, authorised dependent), initials, age and gender. **Only with `registration.read_full`:** full name, recorded birth information, and the representative's name and mobile. Without that permission the representative shows as "restricted". |
| Status | Mandatory consent count and status, required, residence and optional questionnaire indicators, patient and guardian identity verification (status and time), payment status, collection eligibility, home-visit appointment |
| Per sample | (no Sample ID: the Kit ID identifies the sample, D10 final) type, status, collected at and by, branch, staff-verified or customer-declared collection, collection area; laboratory (code and name), LIS ID, receipt time, receiving operator and condition, rejection and reason |
| Reports | Each version: file status and scan, review state, uploaded (time, by), QA approved (time, by), released (time, by), revoked (time, reason) |
| Chain of custody timeline | One chronological list merging kit events (generated, allocated, dispatched, received, linked, unlinked, quarantined, recovered, consumed), sample custody events (collected → … → analysis, rejection, corrections), report review events (QA, physician, personalisation, release, revocation, replacement, upload) and order status changes. Each entry shows the actor (email and role), the change and the reason. |
| Audit history | **Only with `audit.read`:** audit entries whose target is the kit, its orders, samples or reports, or whose metadata names the Kit ID (time, action, outcome, actor). Metadata is not shown. |

**Never shown here:** consent choices, signatures, questionnaire answers and report contents. Those stay on their own audited pages.

Every view is audited as `kit.viewed`, with `fields_accessed` listing what was disclosed (for example `patient.name` and `audit.entries`) and the Kit ID.

## Tests

`server/test/k3-kit-details.test.ts` (2 tests):
- A full chain (order, kit link, Partner ID, collection, dispatch to DEV-LAB-01, receipt, LIS ID) gives the same record whether found by QR or by a typed Kit ID (case-insensitive).
- It returns exactly the five business identifiers (D10 final), patient (initials and full name for admin), indicators, identity verification, sample and laboratory data, a chronological timeline covering kit, custody and order events, and audit entries.
- The view is audited with the fields disclosed.
- No consent choices or answers appear.
- Collection staff, laboratory and customers get 403; anonymous users get 401; an unknown Kit ID is "not recognised".
- A kit with no order shows its inventory timeline only.

**Browser:** localhost check in English and Arabic (right-to-left) for a kit with an order, a collected sample and a destination laboratory. During that check, the defects below were found and fixed:
- a mid-line comment that dropped the sample, timeline and audit sections;
- a duplicate "no order" notice;
- same-time timeline events out of order.

Screenshots of the Kit Details page (labelled *localhost*) are kept outside the repository and listed in the final report.
