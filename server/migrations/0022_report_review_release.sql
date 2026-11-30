-- Phase 9 Milestone 5 (owner authorisation, 30 Nov 2026): LinusBio MENA report review (QA), physician review routing,
-- local personalisation (final report prepared in Saudi Arabia), authorised release, customer My Reports and
-- authorised partner report viewing. Restricted synthetic pilot only (PILOT_REPORT_RELEASE, refused in production).
-- Additive only. No PDF bytes in the database; review notes are encrypted by the application.

-- ---- Permissions (must match server/src/modules/rbac/catalogue.ts; a test enforces this) ----------------------
INSERT INTO permissions (key, description) VALUES
  ('report.review', 'LinusBio MENA quality review of uploaded laboratory reports (association check, correction requests)'),
  ('report.physician_review', 'Physician review of reports that require it (patients under 18, laboratory flags, missing flags)'),
  ('report.personalise', 'Upload the locally personalised final report (approved cover, patient name, human-reviewed Arabic summary)'),
  ('report.release', 'Release a fully reviewed, personalised report to the customer (fresh authenticator code)'),
  ('report.read_content', 'Open laboratory and personalised report files for review (every opening is audited)'),
  ('report.partner_view', 'Partner: view released final reports of orders at assigned branches (audited)'),
  ('report.partner_download', 'Partner: download released final reports of orders at assigned branches (audited)');

-- ---- Roles -------------------------------------------------------------------------------------------------------
-- Separate from ordinary administrators: an admin sees report status metadata only (report.view_status).
INSERT INTO roles (key, name, description, requires_mfa) VALUES
  ('report_reviewer', 'Report reviewer', 'LinusBio MENA staff who quality-review laboratory reports, upload the locally personalised final report and release it.', true),
  ('physician_reviewer', 'Physician reviewer', 'Physician who reviews reports requiring clinical review before release.', true),
  ('partner_report_viewer', 'Partner report viewer', 'Authorised partner staff who may VIEW released final reports for orders at their assigned branches.', true),
  ('partner_report_downloader', 'Partner report viewer (download)', 'Authorised partner staff who may view and DOWNLOAD released final reports for orders at their assigned branches.', true);
INSERT INTO role_permissions (role_key, permission_key) VALUES
  ('report_reviewer', 'report.review'), ('report_reviewer', 'report.personalise'), ('report_reviewer', 'report.release'),
  ('report_reviewer', 'report.read_content'), ('report_reviewer', 'report.view_status'),
  ('physician_reviewer', 'report.physician_review'), ('physician_reviewer', 'report.read_content'), ('physician_reviewer', 'report.view_status'),
  ('partner_report_viewer', 'report.partner_view'),
  ('partner_report_downloader', 'report.partner_view'), ('partner_report_downloader', 'report.partner_download');

-- ---- Upload sessions are reused for the personalised report --------------------------------------------------------
ALTER TABLE report_upload_sessions
  ADD COLUMN purpose text NOT NULL DEFAULT 'laboratory' CHECK (purpose IN ('laboratory', 'personalised')),
  ADD COLUMN source_report_id uuid REFERENCES report_files (id) ON DELETE RESTRICT,
  ADD COLUMN confirmations jsonb NOT NULL DEFAULT '{}',
  ADD CONSTRAINT report_upload_sessions_purpose_source CHECK ((purpose = 'personalised') = (source_report_id IS NOT NULL));

-- ---- Review workflow: one row per laboratory report version (report_files row) ------------------------------------
-- "Awaiting QA review" is the absence of a row for a current laboratory version.
CREATE TABLE report_reviews (
  report_file_id     uuid PRIMARY KEY REFERENCES report_files (id) ON DELETE RESTRICT,
  sample_id          uuid NOT NULL REFERENCES samples (id) ON DELETE RESTRICT,
  registration_id    uuid NOT NULL REFERENCES registrations (id) ON DELETE RESTRICT,
  state              text NOT NULL CHECK (state IN ('under_review', 'correction_required', 'awaiting_physician', 'awaiting_personalisation',
                                                    'ready_for_release', 'released', 'revoked', 'replaced')),
  -- Routing decided at QA approval from the patient's age at the report date and the laboratory's declared flags only.
  physician_required boolean,
  physician_reasons  text[] NOT NULL DEFAULT '{}' CHECK (physician_reasons <@ ARRAY['under_18', 'lab_flag', 'lab_flag_missing', 'toxic_flag_missing']::text[]),
  consultation_offer boolean,                      -- adult with a laboratory "toxic element mainly High" flag (pack §3), or physician decision
  qa_by              uuid REFERENCES users (id) ON DELETE RESTRICT,
  qa_at              timestamptz,
  physician_by       uuid REFERENCES users (id) ON DELETE RESTRICT,
  physician_at       timestamptz,
  personalised_id    uuid,                         -- current personalised file (FK below)
  released_id        uuid,                         -- personalised file that was released
  released_by        uuid REFERENCES users (id) ON DELETE RESTRICT,
  released_at        timestamptz,
  revoked_by         uuid REFERENCES users (id) ON DELETE RESTRICT,
  revoked_at         timestamptz,
  revoke_reason      text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (state <> 'released' OR (released_id IS NOT NULL AND released_by IS NOT NULL AND released_at IS NOT NULL)),
  CHECK (state <> 'revoked' OR (revoked_by IS NOT NULL AND revoke_reason IS NOT NULL))
);
CREATE INDEX report_reviews_state_idx ON report_reviews (state, updated_at DESC);
CREATE INDEX report_reviews_registration_idx ON report_reviews (registration_id);
-- At most one released report per physical sample at a time (a new release replaces the previous one).
CREATE UNIQUE INDEX report_reviews_one_released ON report_reviews (sample_id) WHERE state = 'released';
CREATE TRIGGER report_reviews_updated_at BEFORE UPDATE ON report_reviews FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Terminal states never change; identity columns never change; rows are never deleted.
CREATE FUNCTION report_reviews_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'report reviews are never deleted' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NEW.report_file_id IS DISTINCT FROM OLD.report_file_id OR NEW.sample_id IS DISTINCT FROM OLD.sample_id
     OR NEW.registration_id IS DISTINCT FROM OLD.registration_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'report review identity is immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.state IN ('revoked', 'replaced') AND NEW.state IS DISTINCT FROM OLD.state THEN
    RAISE EXCEPTION 'a % report review cannot change state', OLD.state USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.released_id IS NOT NULL AND (NEW.released_id IS DISTINCT FROM OLD.released_id OR NEW.released_at IS DISTINCT FROM OLD.released_at
     OR NEW.released_by IS DISTINCT FROM OLD.released_by) THEN
    RAISE EXCEPTION 'release evidence is immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER report_reviews_guard BEFORE UPDATE OR DELETE ON report_reviews FOR EACH ROW EXECUTE FUNCTION report_reviews_guard();
CREATE TRIGGER report_reviews_no_truncate BEFORE TRUNCATE ON report_reviews FOR EACH STATEMENT EXECUTE FUNCTION reject_modification();

-- ---- Append-only review history ------------------------------------------------------------------------------------
CREATE TABLE report_review_events (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  report_file_id   uuid NOT NULL REFERENCES report_files (id) ON DELETE RESTRICT,
  action           text NOT NULL CHECK (action IN ('qa_started', 'qa_approved', 'correction_required', 'qa_reopened', 'privacy_review_cleared',
                                                   'physician_approved', 'physician_returned', 'personalised_uploaded', 'released',
                                                   'revoked', 'replaced')),
  from_state       text,
  to_state         text NOT NULL,
  report_version   integer NOT NULL,
  personalised_id  uuid,
  reason_code      text,
  notes_enc        text,                           -- AES-256-GCM (application key); never shown in metadata views
  details          jsonb NOT NULL DEFAULT '{}',    -- routing decisions and confirmations; no clinical values
  actor_user_id    uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  actor_role       text NOT NULL,
  request_id       text,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX report_review_events_report_idx ON report_review_events (report_file_id, id);
CREATE TRIGGER report_review_events_immutable BEFORE UPDATE OR DELETE ON report_review_events FOR EACH ROW EXECUTE FUNCTION reject_modification();
CREATE TRIGGER report_review_events_no_truncate BEFORE TRUNCATE ON report_review_events FOR EACH STATEMENT EXECUTE FUNCTION reject_modification();

-- ---- Locally personalised final reports (prepared in Saudi Arabia; never sent to the laboratory) ------------------
CREATE TABLE report_personalised_files (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_file_id   uuid NOT NULL REFERENCES report_files (id) ON DELETE RESTRICT,
  sample_id        uuid NOT NULL REFERENCES samples (id) ON DELETE RESTRICT,
  registration_id  uuid NOT NULL REFERENCES registrations (id) ON DELETE RESTRICT,
  version          integer NOT NULL CHECK (version >= 1),
  status           text NOT NULL CHECK (status IN ('current', 'superseded', 'revoked')),
  cover_template   text NOT NULL CHECK (length(cover_template) BETWEEN 3 AND 80),
  confirmations    jsonb NOT NULL,                 -- reviewer confirmations (name, identifiers, Arabic summary human-reviewed, template)
  file_name        text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 200),
  size_bytes       integer NOT NULL CHECK (size_bytes > 0),
  sha256           text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  storage_driver   text NOT NULL CHECK (storage_driver IN ('pilot_local')),
  storage_key      text NOT NULL UNIQUE,
  stored_bytes     integer NOT NULL CHECK (stored_bytes > 0),
  scan_engine      text NOT NULL,                  -- stored only after a clean virus scan
  scanned_at       timestamptz NOT NULL,
  pages            integer,
  uploaded_by      uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  uploaded_at      timestamptz NOT NULL DEFAULT now(),
  status_changed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (report_file_id, version)
);
CREATE UNIQUE INDEX report_personalised_one_current ON report_personalised_files (report_file_id) WHERE status = 'current';
CREATE INDEX report_personalised_registration_idx ON report_personalised_files (registration_id);

CREATE FUNCTION report_personalised_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'personalised reports are never deleted' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.report_file_id IS DISTINCT FROM OLD.report_file_id OR NEW.sample_id IS DISTINCT FROM OLD.sample_id
     OR NEW.registration_id IS DISTINCT FROM OLD.registration_id OR NEW.version IS DISTINCT FROM OLD.version OR NEW.sha256 IS DISTINCT FROM OLD.sha256
     OR NEW.size_bytes IS DISTINCT FROM OLD.size_bytes OR NEW.storage_key IS DISTINCT FROM OLD.storage_key OR NEW.storage_driver IS DISTINCT FROM OLD.storage_driver
     OR NEW.cover_template IS DISTINCT FROM OLD.cover_template OR NEW.confirmations IS DISTINCT FROM OLD.confirmations OR NEW.file_name IS DISTINCT FROM OLD.file_name
     OR NEW.uploaded_by IS DISTINCT FROM OLD.uploaded_by OR NEW.uploaded_at IS DISTINCT FROM OLD.uploaded_at OR NEW.scan_engine IS DISTINCT FROM OLD.scan_engine THEN
    RAISE EXCEPTION 'personalised report evidence is immutable; upload a new version' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status IN ('superseded', 'revoked') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'a % personalised report cannot change status', OLD.status USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER report_personalised_freeze BEFORE UPDATE OR DELETE ON report_personalised_files FOR EACH ROW EXECUTE FUNCTION report_personalised_freeze();
CREATE TRIGGER report_personalised_no_truncate BEFORE TRUNCATE ON report_personalised_files FOR EACH STATEMENT EXECUTE FUNCTION reject_modification();

ALTER TABLE report_reviews
  ADD CONSTRAINT report_reviews_personalised_fk FOREIGN KEY (personalised_id) REFERENCES report_personalised_files (id) ON DELETE RESTRICT,
  ADD CONSTRAINT report_reviews_released_fk FOREIGN KEY (released_id) REFERENCES report_personalised_files (id) ON DELETE RESTRICT;

-- ---- Report-ready notification (sent only after an authorised release; one per released file) ---------------------
ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_kind_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_kind_check CHECK (kind IN (
  'verify_email', 'account_exists', 'reset_password', 'password_changed', 'account_setup',
  'registration_confirmation', 'registration_qr_resend', 'registration_branch_changed',
  'sample_received', 'report_available', 'recollection_required', 'report_ready'));
