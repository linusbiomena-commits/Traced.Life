-- Phase 9 Milestone 4 (owner instruction, 30 Nov 2026): collection workflows, identity and guardian verification,
-- payment status, home visits, home self-collection kits, laboratory alignment, digital Part D requests and the
-- FINAL role-permission matrix. Additive and backward compatible; existing rows keep their meaning.

-- ---- Final permission matrix (supersedes 0018 for these roles) -------------------------------------
-- Collection staff: completion indicators only, never individual questionnaire answers.
DELETE FROM role_permissions WHERE role_key = 'collection_staff' AND permission_key = 'questionnaire.read_sample';
-- Laboratory: the authorised questionnaire questions and answers (synthetic pilot), never consent information.
INSERT INTO role_permissions (role_key, permission_key) VALUES
  ('lab_operator', 'questionnaire.read_sample'), ('lab_operator', 'questionnaire.read_lifestyle');

INSERT INTO permissions (key, description) VALUES
  ('payment.record', 'Record the payment status of an order at an assigned branch (no payment processing)'),
  ('home_visit.manage', 'Coordinate Wareed home collection visits for orders of an assigned branch'),
  ('home_kit.manage', 'Assign, prepare and dispatch home self-collection kits (LinusBio MENA)'),
  ('data_rights.manage', 'Review and resolve customer consent-withdrawal and data-rights requests');
-- Home-visit coordination is a SPECIFIC partner function: only this role sees the customer's name and mobile number
-- (minimum contact data to arrange a visit). Ordinary collection staff see only visits assigned to them, without contact.
INSERT INTO roles (key, name, description, requires_mfa) VALUES
  ('home_visit_coordinator', 'Home visit coordinator', 'Partner staff who arrange Wareed home collection visits at assigned branches (minimum contact data) and record payment status.', false);
INSERT INTO role_permissions (role_key, permission_key) VALUES
  ('home_visit_coordinator', 'collection.scan'), ('home_visit_coordinator', 'home_visit.manage'), ('home_visit_coordinator', 'payment.record'),
  ('collection_staff', 'payment.record'),
  ('admin', 'payment.record'), ('admin', 'home_visit.manage'), ('admin', 'home_kit.manage'), ('admin', 'data_rights.manage'),
  ('super_admin', 'payment.record'), ('super_admin', 'home_visit.manage'), ('super_admin', 'home_kit.manage'), ('super_admin', 'data_rights.manage');

-- ---- Samples: collection area, collection mode, destination laboratory -----------------------------
-- A home self-collection sample is CUSTOMER-DECLARED: no staff collection session and no staff identity check.
ALTER TABLE samples
  ADD COLUMN collection_area text CHECK (collection_area IS NULL OR collection_area IN ('back_of_head', 'other')),
  ADD COLUMN collection_mode text NOT NULL DEFAULT 'staff_collected' CHECK (collection_mode IN ('staff_collected', 'customer_declared')),
  ADD COLUMN declared_collected_at timestamptz,
  ADD COLUMN laboratory_id uuid REFERENCES laboratories (id) ON DELETE RESTRICT;
ALTER TABLE samples
  ALTER COLUMN collection_session_id DROP NOT NULL,
  ALTER COLUMN identity_verification_id DROP NOT NULL,
  ALTER COLUMN instructions_id DROP NOT NULL;
ALTER TABLE samples ADD CONSTRAINT samples_collection_evidence CHECK (
  (collection_mode = 'staff_collected' AND collection_session_id IS NOT NULL AND identity_verification_id IS NOT NULL AND instructions_id IS NOT NULL)
  OR (collection_mode = 'customer_declared' AND identity_verification_id IS NULL AND declared_collected_at IS NOT NULL));
CREATE INDEX samples_laboratory_idx ON samples (laboratory_id, status);

CREATE OR REPLACE FUNCTION samples_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.sample_code IS DISTINCT FROM OLD.sample_code OR NEW.sample_seq IS DISTINCT FROM OLD.sample_seq
     OR NEW.registration_id IS DISTINCT FROM OLD.registration_id OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
     OR NEW.collected_by IS DISTINCT FROM OLD.collected_by OR NEW.collected_at IS DISTINCT FROM OLD.collected_at
     OR NEW.collection_session_id IS DISTINCT FROM OLD.collection_session_id
     OR NEW.identity_verification_id IS DISTINCT FROM OLD.identity_verification_id
     OR NEW.instructions_id IS DISTINCT FROM OLD.instructions_id OR NEW.checklist IS DISTINCT FROM OLD.checklist
     OR NEW.collection_area IS DISTINCT FROM OLD.collection_area OR NEW.collection_mode IS DISTINCT FROM OLD.collection_mode
     OR NEW.declared_collected_at IS DISTINCT FROM OLD.declared_collected_at THEN
    RAISE EXCEPTION 'physical sample identity is immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- The destination laboratory is set once, at dispatch.
  IF OLD.laboratory_id IS NOT NULL AND NEW.laboratory_id IS DISTINCT FROM OLD.laboratory_id THEN
    RAISE EXCEPTION 'the destination laboratory of a sample cannot change' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

-- ---- Staff-led identity verification (approved B4) and guardian verification ----------------------
-- Staff look at the original document (TYPE only: never the number or an image), compare the photo with the person,
-- and type the name and birth month/year from the document; the server compares them with the record (blind match).
ALTER TABLE identity_verifications DROP CONSTRAINT identity_verifications_method_check;
ALTER TABLE identity_verifications ADD CONSTRAINT identity_verifications_method_check
  CHECK (method IN ('dev_simulated', 'otp_customer_device', 'nafath', 'supervised_document_check', 'staff_blind_match'));
ALTER TABLE identity_verifications
  ADD COLUMN subject text NOT NULL DEFAULT 'patient' CHECK (subject IN ('patient', 'guardian')),
  ADD COLUMN document_type text CHECK (document_type IS NULL OR document_type IN ('national_id', 'iqama', 'passport', 'gcc_id', 'family_card', 'birth_certificate')),
  ADD COLUMN failure_reason text CHECK (failure_reason IS NULL OR failure_reason IN ('name_mismatch', 'birth_mismatch', 'photo_mismatch', 'relationship_not_confirmed'));
CREATE INDEX identity_verifications_subject_idx ON identity_verifications (collection_session_id, subject, id DESC);

-- ---- Payment status (recorded by the partner; no payment processing, no amounts) --------------------
CREATE TABLE order_payment_events (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  registration_id uuid NOT NULL REFERENCES registrations (id) ON DELETE RESTRICT,
  status          text NOT NULL CHECK (status IN ('unpaid', 'paid', 'cancelled', 'refunded')),
  paid_at         timestamptz,
  reference       text CHECK (reference IS NULL OR reference ~ '^[A-Za-z0-9][A-Za-z0-9/._ -]{1,59}$'),
  note            text CHECK (note IS NULL OR length(btrim(note)) BETWEEN 1 AND 500),
  actor_user_id   uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  actor_role      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'paid' OR paid_at IS NOT NULL)
);
CREATE INDEX order_payment_events_reg_idx ON order_payment_events (registration_id, id DESC);
CREATE TRIGGER order_payment_events_no_update BEFORE UPDATE OR DELETE ON order_payment_events FOR EACH ROW EXECUTE FUNCTION reject_modification();

-- ---- Wareed home collection visits ---------------------------------------------------------------------
CREATE TABLE home_visit_events (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  registration_id  uuid NOT NULL REFERENCES registrations (id) ON DELETE RESTRICT,
  status           text NOT NULL CHECK (status IN ('requested', 'awaiting_contact', 'contact_attempted', 'contacted', 'scheduled',
                     'staff_assigned', 'completed', 'cancelled', 'reschedule_required')),
  appointment_at   timestamptz,
  assigned_user_id uuid REFERENCES users (id) ON DELETE RESTRICT,
  note             text CHECK (note IS NULL OR length(btrim(note)) BETWEEN 1 AND 500),
  actor_user_id    uuid REFERENCES users (id) ON DELETE RESTRICT,
  actor_role       text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'scheduled' OR appointment_at IS NOT NULL),
  CHECK (status <> 'staff_assigned' OR assigned_user_id IS NOT NULL)
);
CREATE INDEX home_visit_events_reg_idx ON home_visit_events (registration_id, id DESC);
CREATE TRIGGER home_visit_events_no_update BEFORE UPDATE OR DELETE ON home_visit_events FOR EACH ROW EXECUTE FUNCTION reject_modification();

-- ---- Home self-collection kits (adults only; customer-declared collection) ----------------------------
CREATE TABLE home_kit_events (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  registration_id uuid NOT NULL REFERENCES registrations (id) ON DELETE RESTRICT,
  status          text NOT NULL CHECK (status IN ('requested', 'kit_assigned', 'kit_prepared', 'kit_dispatched', 'kit_received_by_customer',
                    'customer_declared_collection', 'awaiting_sample_return', 'sample_returned', 'forwarded_to_laboratory', 'cancelled')),
  kit_id          uuid REFERENCES kits (id) ON DELETE RESTRICT,
  courier         text CHECK (courier IS NULL OR courier IN ('wareed', 'dhl', 'aramex', 'smsa', 'other')),
  tracking_number text CHECK (tracking_number IS NULL OR tracking_number ~ '^[A-Za-z0-9][A-Za-z0-9/._ -]{1,59}$'),
  declared_at     timestamptz,
  note            text CHECK (note IS NULL OR length(btrim(note)) BETWEEN 1 AND 500),
  actor_user_id   uuid REFERENCES users (id) ON DELETE RESTRICT,
  actor_role      text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX home_kit_events_reg_idx ON home_kit_events (registration_id, id DESC);
CREATE TRIGGER home_kit_events_no_update BEFORE UPDATE OR DELETE ON home_kit_events FOR EACH ROW EXECUTE FUNCTION reject_modification();

-- ---- Digital Part D: consent withdrawal and data-rights requests -------------------------------------
CREATE TABLE data_rights_requests (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq             bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  user_id         uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  registration_id uuid REFERENCES registrations (id) ON DELETE RESTRICT,
  requester_role  text NOT NULL CHECK (requester_role IN ('customer', 'guardian')),
  requests        text[] NOT NULL CHECK (cardinality(requests) BETWEEN 1 AND 7
                    AND requests <@ ARRAY['withdraw_required', 'withdraw_o1', 'stop_news_offers', 'access', 'copy', 'correct', 'destroy']::text[]),
  details_enc     text CHECK (details_enc IS NULL OR details_enc LIKE 'v1.%'),
  reply_channel   text NOT NULL CHECK (reply_channel IN ('account_email', 'account_mobile')),
  signature_name  text NOT NULL CHECK (length(btrim(signature_name)) BETWEEN 1 AND 200),
  channel         text NOT NULL CHECK (channel IN ('portal', 'part_d_form')),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX data_rights_requests_user_idx ON data_rights_requests (user_id, created_at DESC);
CREATE TRIGGER data_rights_requests_no_update BEFORE UPDATE OR DELETE ON data_rights_requests FOR EACH ROW EXECUTE FUNCTION reject_modification();
CREATE TABLE data_rights_events (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id    uuid NOT NULL REFERENCES data_rights_requests (id) ON DELETE RESTRICT,
  status        text NOT NULL CHECK (status IN ('submitted', 'in_review', 'withdrawal_applied', 'completed', 'rejected')),
  note          text CHECK (note IS NULL OR length(btrim(note)) BETWEEN 1 AND 1000),
  actor_user_id uuid REFERENCES users (id) ON DELETE RESTRICT,
  actor_role    text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX data_rights_events_req_idx ON data_rights_events (request_id, id);
CREATE TRIGGER data_rights_events_no_update BEFORE UPDATE OR DELETE ON data_rights_events FOR EACH ROW EXECUTE FUNCTION reject_modification();

-- ---- Custody: the permanent Kit QR identifies the sample (single physical tracking QR) ------------------
ALTER TABLE custody_events DROP CONSTRAINT custody_events_identified_by_check;
ALTER TABLE custody_events ADD CONSTRAINT custody_events_identified_by_check
  CHECK (identified_by IN ('sample_qr', 'sample_id_entry', 'collection_session', 'admin_record', 'kit_qr', 'kit_id_entry', 'home_kit_return'));
