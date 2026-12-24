# Reviewer's text corrections (24 Dec 2026)

Owner instruction: the reviewer can read and edit the text of the customer's report, and the system uses the corrections in later reports.

- **Where:** Report review → Customer's report → "Review and edit the report text". English and Arabic, filters for "Needs Arabic", "Corrected by a reviewer" and "All text".
- **How it learns:** a correction is stored for the laboratory's exact sentence (spacing and quote marks ignored) and replaces it in every later report. No AI and no guessing. Accepting a drafted result sentence word for word also approves the same sentence form for other elements and numbers. Unticking "Also use these corrections in future reports" keeps it to one report. "Go back to the original text" undoes it.
- **Never changes a result:** the English of result sentences and labels is locked. Their Arabic must keep the same numbers, levels and element names (`RESULT_CHANGED`). A wrong result goes back to the laboratory.
- **Other refusals:** names, contact details and reference numbers; characters the report font cannot print; text that does not fit. The report is built with the change before anything is saved.
- **What is sent is what was seen:** the page sends the hash of the report on screen; if it changed meanwhile, nothing is sent (`PREVIEW_CHANGED`). Reports already sent never change.
- **Physician:** no edits while a report is with the physician; the physician sees every changed English text; after the approval only Arabic can change.
- **Drafts:** `arabic-pending.mjs` stays off. Each draft is offered to the reviewer, who must press "Use this draft" and save. A reviewer's saved Arabic therefore counts as approved wording.
- **Storage:** `report_wording_corrections` (migration 0044), append-only, both texts encrypted, who and when recorded. Who can edit: accounts with `report.review` and `report.personalise`.
- **Code:** `final/wording.mjs` (rules), `wording.store.ts`, `correctWording` in `review.service.ts`, `dist/portal/js/pages/report-wording.js`.
- **Tests:** `report-automatic-release.test.ts` (3 new), `e2e/report-review.spec.ts` (1 new).
- **To deploy:** owner approval, backup, migration 0044 with `production-roles.sql` (both in `vm_02`), API first, then website.
