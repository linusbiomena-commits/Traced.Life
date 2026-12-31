# Automatic customer report

**Owner instruction:** 24 Dec 2026. **Status:** live since 24 Dec 2026 (`7fac3d3`).

## Flow
1. The US laboratory uploads its PDF (unchanged: identity check, virus scan, encrypted storage). Nothing reaches the customer. Every active report reviewer gets a generic email that a report is waiting (since 29 Dec 2026).
2. The reviewer starts QA and opens **Customer's report**: exactly the file the customer will receive. The page also shows what the laboratory printed (name, test ID, birth date, sex, collection date), warns when the test ID differs, and lists text that stays in English.
3. The reviewer types the Kit ID, confirms the association and confirms with an authenticator code (or password). The system creates the report, scans it, stores it encrypted, releases it and sends one report-ready email.
4. Under 18, laboratory flag yes or missing, or adult toxic flag missing: QA sends the record to a physician instead. The report goes out when the reviewer accepts the physician's approval. Any other decision blocks it.

If creating, scanning or storing fails, the approval stays, nothing is sent, and **Create & Send Report to Customer** tries again.

## The report
Cover LBM-TRC-RPT-COV v1.0 with the customer's details, then the laboratory's pages, then the same pages in Arabic with the laboratory's own charts and numbers. The laboratory's coded name is replaced by the customer's name. The stored laboratory file never changes.

Arabic comes from the owner's approved bilingual sample (`final/arabic.mjs`) and, since 30 Dec 2026 (owner instruction), from the Arabic written for the laboratory's newer sentences (`final/arabic-pending.mjs`, listed in `arabic-report-wording-draft.md`; not yet checked by a qualified Arabic reviewer). Any other sentence stays in English and the reviewer is told before sending. The exposure guidance differs per patient, so new sentences can still appear. The small chart labels (Lo, Med, Elev, dates) are part of the laboratory's pictures and stay in English.

## Technical
- `final/compose.worker.mjs`: separate thread, 384 MB, 60 seconds, no network. The same input gives the same file.
- Policy `reviewer_confirmed` (default; the only one production accepts). Migration `0043`.
- `GET /admin/report-review/:id/preview` and `/preview/summary` (reviewers only; the cover has the customer's phone and email), `POST /admin/report-review/:id/send`. `/approve` and `/physician-accept` take the confirmation `code`.
- `scripts/build-report-cover.mjs` rebuilds the blank cover from the owner's sample.

## Updating a report that was already sent (31 Dec 2026)

`POST /admin/report-review/:id/update-sent` (`report.release` + `report.review` + `report.personalise`, fresh code or password, and the SHA-256 of the file on screen). It stores the next version and moves the release to it in one transaction (migration 0045). It never runs by itself: improved wording reaches a sent report only when a reviewer confirms it. A report a physician approved needs a new laboratory version and a new physician review.
