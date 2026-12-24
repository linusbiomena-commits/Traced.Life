-- 0044 (owner instruction, 24 Dec 2026): a LinusBio MENA reviewer may correct the wording of the customer's report before it is
-- sent, and the correction is remembered for later reports that contain exactly the same laboratory sentence.
-- Additive and append-only: the newest row for a sentence counts; a row without text returns to the original wording.
-- Both texts are encrypted (a laboratory sentence can state a result); source_key is a keyed hash used only for lookup.
CREATE TABLE report_wording_corrections (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  lang            text NOT NULL CHECK (lang IN ('en', 'ar')),
  scope           text NOT NULL CHECK (scope IN ('all_reports', 'this_report')),
  source_key      text NOT NULL CHECK (source_key ~ '^[0-9a-f]{64}$'),
  report_file_id  uuid NOT NULL REFERENCES report_files (id) ON DELETE RESTRICT,   -- the report on which the correction was made
  source_enc      text NOT NULL,
  text_enc        text,
  actor_user_id   uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  request_id      text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX report_wording_corrections_lookup_idx ON report_wording_corrections (scope, lang, source_key, id DESC);
CREATE INDEX report_wording_corrections_report_idx ON report_wording_corrections (report_file_id, id);
CREATE TRIGGER report_wording_corrections_immutable BEFORE UPDATE OR DELETE ON report_wording_corrections FOR EACH ROW EXECUTE FUNCTION reject_modification();
CREATE TRIGGER report_wording_corrections_no_truncate BEFORE TRUNCATE ON report_wording_corrections FOR EACH STATEMENT EXECUTE FUNCTION reject_modification();

ALTER TABLE report_review_events DROP CONSTRAINT report_review_events_action_check;
ALTER TABLE report_review_events ADD CONSTRAINT report_review_events_action_check CHECK (action IN (
  'qa_started', 'qa_approved', 'correction_required', 'qa_reopened', 'privacy_review_cleared',
  'physician_approved', 'physician_returned', 'personalised_uploaded', 'personalised_generated', 'released', 'revoked', 'replaced',
  'physician_referred', 'physician_decision', 'physician_accepted', 'reviewer_reassigned', 'wording_corrected'));
