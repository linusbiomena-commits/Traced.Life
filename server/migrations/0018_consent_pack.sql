-- Phase 9 Milestone 2 (owner instruction, 30 Nov 2026): the customer consent pack LBM-TRC-CON-001
-- (Part A privacy notice, Part B consents C1-C4 / optional choices O1-O3 / declaration / guardian section,
-- Part C questionnaire). Additive only. Used only where PILOT_CONSENT_PACK is on (refused in production).
--
-- * consent_pack_versions: the exact text of each pack revision, immutable once stored; a revision is never
--   turned into an approved one (approval is a new row). Draft r1 keeps the source PDF checksum + change history.
-- * order_consents: one signed consent per order (Customer ID, Order ID, patient, pack version, language,
--   e-signature evidence hash). Append-only.
-- * consent_choice_events: later changes (withdrawal of any item, changing an optional choice). Append-only;
--   the current state is the original choice overlaid by the latest event per item.
-- * questionnaire_answers: Part C answers per order and section, AES-256-GCM encrypted in the application
--   (bound to the row context). Append-only; the newest row per (order, section) is current. Only the
--   collection-blocking flag of the sample section is stored in clear.

CREATE TABLE consent_pack_versions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference       text NOT NULL CHECK (reference ~ '^[A-Z0-9-]{3,40}$'),
  version         text NOT NULL CHECK (version ~ '^[0-9A-Za-z.\-]{1,32}$'),
  source_version  text NOT NULL CHECK (source_version ~ '^[0-9A-Za-z.\-]{1,32}$'),
  status          text NOT NULL CHECK (status IN ('draft', 'approved', 'retired')),
  source_sha256   bytea NOT NULL CHECK (length(source_sha256) = 32),
  content         jsonb NOT NULL,
  content_sha256  bytea NOT NULL CHECK (length(content_sha256) = 32),
  change_history  jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (reference, version)
);
CREATE FUNCTION consent_pack_versions_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.reference IS DISTINCT FROM OLD.reference OR NEW.version IS DISTINCT FROM OLD.version
     OR NEW.source_version IS DISTINCT FROM OLD.source_version OR NEW.source_sha256 IS DISTINCT FROM OLD.source_sha256
     OR NEW.content IS DISTINCT FROM OLD.content OR NEW.content_sha256 IS DISTINCT FROM OLD.content_sha256
     OR NEW.change_history IS DISTINCT FROM OLD.change_history OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'consent pack text is immutable; store a new revision' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (NEW.status = 'retired' AND OLD.status IN ('draft', 'approved')) THEN
    RAISE EXCEPTION 'consent pack status % -> % is not allowed; approval is a new revision', OLD.status, NEW.status
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER consent_pack_versions_freeze BEFORE UPDATE ON consent_pack_versions FOR EACH ROW EXECUTE FUNCTION consent_pack_versions_freeze();
CREATE TRIGGER consent_pack_versions_no_delete BEFORE DELETE ON consent_pack_versions FOR EACH ROW EXECUTE FUNCTION reject_modification();

CREATE TABLE order_consents (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  registration_id       uuid NOT NULL UNIQUE REFERENCES registrations (id) ON DELETE RESTRICT,
  user_id               uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  patient_id            uuid NOT NULL REFERENCES patients (id) ON DELETE RESTRICT,
  pack_version_id       uuid NOT NULL REFERENCES consent_pack_versions (id) ON DELETE RESTRICT,
  customer_code         text,
  tracking_id           text NOT NULL,
  locale                text NOT NULL CHECK (locale IN ('en', 'ar')),
  signer_role           text NOT NULL CHECK (signer_role IN ('customer', 'guardian')),
  guardian_relationship text CHECK (guardian_relationship IN ('father', 'mother', 'legal_guardian')),
  child_agreement       text CHECK (child_agreement IN ('yes', 'not_applicable')),
  c1 boolean NOT NULL CHECK (c1), c2 boolean NOT NULL CHECK (c2), c3 boolean NOT NULL CHECK (c3), c4 boolean NOT NULL CHECK (c4),
  o1 boolean NOT NULL, o2 boolean NOT NULL, o3 boolean NOT NULL,
  declaration_items     text[] NOT NULL CHECK (cardinality(declaration_items) BETWEEN 1 AND 10),
  signature_name        text NOT NULL CHECK (length(btrim(signature_name)) BETWEEN 1 AND 200),
  signature_method      text NOT NULL CHECK (signature_method IN ('typed_name')),
  signed_at             timestamptz NOT NULL DEFAULT now(),
  ip                    inet,
  user_agent            text CHECK (length(user_agent) <= 512),
  evidence_sha256       bytea NOT NULL CHECK (length(evidence_sha256) = 32),
  CHECK ((signer_role = 'guardian') = (guardian_relationship IS NOT NULL)),
  CHECK (signer_role = 'guardian' OR child_agreement IS NULL)
);
CREATE INDEX order_consents_user_idx ON order_consents (user_id);
CREATE TRIGGER order_consents_no_update BEFORE UPDATE OR DELETE ON order_consents FOR EACH ROW EXECUTE FUNCTION reject_modification();
CREATE TRIGGER order_consents_no_truncate BEFORE TRUNCATE ON order_consents FOR EACH STATEMENT EXECUTE FUNCTION reject_modification();

CREATE TABLE consent_choice_events (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_consent_id uuid NOT NULL REFERENCES order_consents (id) ON DELETE RESTRICT,
  item             text NOT NULL CHECK (item IN ('C1', 'C2', 'C3', 'C4', 'O1', 'O2', 'O3')),
  value            boolean NOT NULL,
  actor_user_id    uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  actor_role       text NOT NULL CHECK (actor_role IN ('customer', 'admin')),
  channel          text NOT NULL CHECK (channel IN ('portal', 'part_d_form', 'dpo')),
  reason           text CHECK (reason IS NULL OR length(btrim(reason)) BETWEEN 3 AND 500),
  created_at       timestamptz NOT NULL DEFAULT now(),
  -- A required consent can only be withdrawn here; giving it again means a new order.
  CHECK (item LIKE 'O%' OR value = false)
);
CREATE INDEX consent_choice_events_consent_idx ON consent_choice_events (order_consent_id, item, id);
CREATE TRIGGER consent_choice_events_no_update BEFORE UPDATE OR DELETE ON consent_choice_events FOR EACH ROW EXECUTE FUNCTION reject_modification();
CREATE TRIGGER consent_choice_events_no_truncate BEFORE TRUNCATE ON consent_choice_events FOR EACH STATEMENT EXECUTE FUNCTION reject_modification();

CREATE TABLE questionnaire_answers (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  registration_id    uuid NOT NULL REFERENCES registrations (id) ON DELETE RESTRICT,
  patient_id         uuid NOT NULL REFERENCES patients (id) ON DELETE RESTRICT,
  pack_version_id    uuid NOT NULL REFERENCES consent_pack_versions (id) ON DELETE RESTRICT,
  section            text NOT NULL CHECK (section IN ('sample', 'lifestyle')),
  answers_enc        text NOT NULL CHECK (answers_enc LIKE 'v1.%'),
  complete           boolean NOT NULL,
  blocks_collection  boolean NOT NULL DEFAULT false CHECK (section = 'sample' OR NOT blocks_collection),
  answered_by        uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  answered_by_role   text NOT NULL CHECK (answered_by_role IN ('customer', 'collection_staff', 'admin')),
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX questionnaire_answers_current_idx ON questionnaire_answers (registration_id, section, id DESC);
CREATE TRIGGER questionnaire_answers_no_update BEFORE UPDATE OR DELETE ON questionnaire_answers FOR EACH ROW EXECUTE FUNCTION reject_modification();
CREATE TRIGGER questionnaire_answers_no_truncate BEFORE TRUNCATE ON questionnaire_answers FOR EACH STATEMENT EXECUTE FUNCTION reject_modification();

-- Granular access: lifestyle answers (incl. Q10 health conditions) only for LinusBio MENA admins; the sample
-- section for the people who need it to collect and analyse the sample.
INSERT INTO permissions (key, description) VALUES
  ('questionnaire.read_sample', 'See the required sample-information answers (Part C section 1) of an order'),
  ('questionnaire.read_lifestyle', 'See the optional lifestyle answers (Part C section 2, incl. health conditions) of an order'),
  ('consent.withdraw_record', 'Record a consent withdrawal received through Part D or the Data Protection Officer');
INSERT INTO role_permissions (role_key, permission_key) VALUES
  ('collection_staff', 'questionnaire.read_sample'),
  ('admin', 'questionnaire.read_sample'), ('admin', 'questionnaire.read_lifestyle'), ('admin', 'consent.withdraw_record'),
  ('super_admin', 'questionnaire.read_sample'), ('super_admin', 'questionnaire.read_lifestyle'), ('super_admin', 'consent.withdraw_record');
