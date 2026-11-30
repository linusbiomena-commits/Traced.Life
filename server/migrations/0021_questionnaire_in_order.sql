-- Phase 9 Milestone 4 corrections (owner, 30 Nov 2026): the Part C questionnaire is completed INSIDE the order wizard
-- and required at order creation; a "Current residential location" section is added (pack revision 1.0-r2, r2-2);
-- the staff "Other" area of collection carries an explanation (as in the source "Other: ____"); an unfinished order
-- can be resumed after a refresh from an encrypted server-side draft (never browser storage or URLs).
-- Additive and backward compatible: existing answers keep their sections; existing orders have no residence row
-- (shown as "not collected", never invented).

ALTER TABLE questionnaire_answers DROP CONSTRAINT questionnaire_answers_section_check;
ALTER TABLE questionnaire_answers ADD CONSTRAINT questionnaire_answers_section_check CHECK (section IN ('sample', 'lifestyle', 'residence'));

ALTER TABLE samples ADD COLUMN collection_area_note text
  CHECK (collection_area_note IS NULL OR length(btrim(collection_area_note)) BETWEEN 2 AND 200);
ALTER TABLE samples ADD CONSTRAINT samples_area_note_for_other CHECK (collection_area IS DISTINCT FROM 'other' OR collection_area_note IS NOT NULL) NOT VALID;

CREATE OR REPLACE FUNCTION samples_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.sample_code IS DISTINCT FROM OLD.sample_code OR NEW.sample_seq IS DISTINCT FROM OLD.sample_seq
     OR NEW.registration_id IS DISTINCT FROM OLD.registration_id OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
     OR NEW.collected_by IS DISTINCT FROM OLD.collected_by OR NEW.collected_at IS DISTINCT FROM OLD.collected_at
     OR NEW.collection_session_id IS DISTINCT FROM OLD.collection_session_id
     OR NEW.identity_verification_id IS DISTINCT FROM OLD.identity_verification_id
     OR NEW.instructions_id IS DISTINCT FROM OLD.instructions_id OR NEW.checklist IS DISTINCT FROM OLD.checklist
     OR NEW.collection_area IS DISTINCT FROM OLD.collection_area OR NEW.collection_area_note IS DISTINCT FROM OLD.collection_area_note
     OR NEW.collection_mode IS DISTINCT FROM OLD.collection_mode OR NEW.declared_collected_at IS DISTINCT FROM OLD.declared_collected_at THEN
    RAISE EXCEPTION 'physical sample identity is immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.laboratory_id IS NOT NULL AND NEW.laboratory_id IS DISTINCT FROM OLD.laboratory_id THEN
    RAISE EXCEPTION 'the destination laboratory of a sample cannot change' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

-- One unfinished order per account (AES-256-GCM in the application, bound to the account). Deleted on submission.
CREATE TABLE order_drafts (
  user_id    uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  data_enc   text NOT NULL CHECK (data_enc LIKE 'v1.%' AND length(data_enc) <= 200000),
  updated_at timestamptz NOT NULL DEFAULT now()
);
