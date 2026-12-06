-- Revised report workflow (restricted synthetic pilot; additive, backward compatible).
--   * the physician's decision returns to LinusBio MENA ("physician_returned"), it never releases or routes onward itself;
--   * a MENA reviewer may refer a report to a named, active physician (in addition to the existing routing rule);
--   * four recorded physician decisions; anything other than "approved" blocks release;
--   * the responsible MENA reviewer (owner) and controlled reassignment;
--   * the release policy used for each release is recorded;
--   * an internal "review task" notification for staff (no patient data).
-- Existing rows keep their meaning: a historical physician approval (physician_at set, no decision) still counts as approved.

ALTER TABLE report_reviews DROP CONSTRAINT report_reviews_state_check;
ALTER TABLE report_reviews ADD CONSTRAINT report_reviews_state_check CHECK (state IN (
  'under_review', 'correction_required', 'awaiting_physician', 'physician_returned', 'awaiting_personalisation',
  'ready_for_release', 'released', 'revoked', 'replaced'));

ALTER TABLE report_reviews
  ADD COLUMN owner_reviewer_id     uuid REFERENCES users (id) ON DELETE RESTRICT,   -- responsible MENA reviewer
  ADD COLUMN assigned_physician_id uuid REFERENCES users (id) ON DELETE RESTRICT,   -- NULL = any authorised physician
  ADD COLUMN referral_reason       text CHECK (referral_reason IN ('routing_rule', 'clinical_assessment', 'laboratory_flag_query', 'further_investigation_follow_up', 'other')),
  ADD COLUMN referred_by           uuid REFERENCES users (id) ON DELETE RESTRICT,
  ADD COLUMN referred_at           timestamptz,
  ADD COLUMN physician_decision    text CHECK (physician_decision IN ('approved', 'further_investigation', 'corrections_required', 'not_approved')),
  ADD COLUMN physician_returned_at timestamptz,
  ADD COLUMN physician_accepted_by uuid REFERENCES users (id) ON DELETE RESTRICT,   -- MENA reviewer who accepted an approved decision
  ADD COLUMN physician_accepted_at timestamptz,
  ADD COLUMN release_policy        text CHECK (release_policy IN ('two_person', 'synthetic_single_reviewer'));

-- A physician-returned review always carries the decision and the time it came back.
ALTER TABLE report_reviews ADD CONSTRAINT report_reviews_returned_has_decision
  CHECK (state <> 'physician_returned' OR (physician_decision IS NOT NULL AND physician_returned_at IS NOT NULL));

CREATE INDEX report_reviews_physician_idx ON report_reviews (assigned_physician_id, state);
CREATE INDEX report_reviews_owner_idx ON report_reviews (owner_reviewer_id, state);

-- The release policy is immutable once a report is released (part of the release evidence).
CREATE FUNCTION report_reviews_policy_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.release_policy IS NOT NULL AND NEW.release_policy IS DISTINCT FROM OLD.release_policy THEN
    RAISE EXCEPTION 'release policy evidence is immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER report_reviews_policy_guard BEFORE UPDATE ON report_reviews FOR EACH ROW EXECUTE FUNCTION report_reviews_policy_guard();

ALTER TABLE report_review_events DROP CONSTRAINT report_review_events_action_check;
ALTER TABLE report_review_events ADD CONSTRAINT report_review_events_action_check CHECK (action IN (
  'qa_started', 'qa_approved', 'correction_required', 'qa_reopened', 'privacy_review_cleared',
  'physician_approved', 'physician_returned', 'personalised_uploaded', 'released', 'revoked', 'replaced',
  'physician_referred', 'physician_decision', 'physician_accepted', 'reviewer_reassigned'));

-- Internal review-task notification for staff (generic text and a link; no patient, order or kit data).
ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_kind_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_kind_check CHECK (kind IN (
  'verify_email', 'account_exists', 'reset_password', 'password_changed', 'account_setup',
  'registration_confirmation', 'registration_qr_resend', 'registration_branch_changed',
  'sample_received', 'report_available', 'recollection_required', 'report_ready', 'review_task'));
