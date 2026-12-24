-- 0043 (owner instruction, 24 Dec 2026): the final customer report is created by the system from the laboratory PDF and is
-- released by the reviewer's QA confirmation (no upload step, no second person). Physician routing is unchanged.
-- Additive: one new release policy value and one new history action. No data changes; immutability triggers are unchanged.
ALTER TABLE report_reviews DROP CONSTRAINT report_reviews_release_policy_check;
ALTER TABLE report_reviews ADD CONSTRAINT report_reviews_release_policy_check
  CHECK (release_policy IN ('two_person', 'synthetic_single_reviewer', 'reviewer_confirmed'));

ALTER TABLE report_review_events DROP CONSTRAINT report_review_events_action_check;
ALTER TABLE report_review_events ADD CONSTRAINT report_review_events_action_check CHECK (action IN (
  'qa_started', 'qa_approved', 'correction_required', 'qa_reopened', 'privacy_review_cleared',
  'physician_approved', 'physician_returned', 'personalised_uploaded', 'personalised_generated', 'released', 'revoked', 'replaced',
  'physician_referred', 'physician_decision', 'physician_accepted', 'reviewer_reassigned'));
