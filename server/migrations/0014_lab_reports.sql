-- Phase 9 Package 1 (owner approval B1-B14, 29 Nov 2026): laboratory PDF report upload, encrypted pilot
-- storage, validation, virus scan, quarantine, versions and administrator status management.
-- Additive only. No PDF bytes are stored in the database: metadata, checksums and reason CODES only.

-- ---- Kit ID compatibility (B5) --------------------------------------------------------------
-- Pre-printed laboratory kit IDs (format still to come from the laboratory) can be linked to a sample
-- later. Until then the physical sample ID is the pilot Kit ID: effective kit id = coalesce(kit_id, sample_code).
ALTER TABLE samples ADD COLUMN kit_id text UNIQUE CHECK (kit_id IS NULL OR kit_id ~ '^[A-Z0-9][A-Z0-9-]{3,39}$');

-- ---- Permissions (must match server/src/modules/rbac/catalogue.ts; a test enforces this) ----
INSERT INTO permissions (key, description) VALUES
  ('report.upload', 'Upload completed laboratory PDF reports for received samples (operational metadata only)'),
  ('report.view_status', 'See report upload, validation, version and quarantine status; no access to report files'),
  ('report.manage', 'Re-run the virus scan on quarantined reports; no access to report files'),
  ('report.correct', 'Revoke a report (wrong sample association); super admin, fresh authenticator code');
INSERT INTO role_permissions (role_key, permission_key) VALUES
  ('lab_operator', 'report.upload'),
  ('admin', 'report.view_status'), ('admin', 'report.manage'),
  ('super_admin', 'report.view_status'), ('super_admin', 'report.manage'), ('super_admin', 'report.correct');

-- ---- Chunked upload sessions (short-lived) --------------------------------------------------
CREATE TABLE report_upload_sessions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sample_id       uuid NOT NULL REFERENCES samples (id) ON DELETE RESTRICT,
  uploaded_by     uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  lab_test_id     text NOT NULL CHECK (lab_test_id ~ '^[A-Z0-9][A-Z0-9-]{3,39}$'),
  report_date     date NOT NULL,
  flag_physician_review boolean,
  flag_toxic_high boolean,
  replace_reason  text CHECK (replace_reason IS NULL OR length(btrim(replace_reason)) BETWEEN 5 AND 500),
  file_name       text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 200),
  size_bytes      integer NOT NULL CHECK (size_bytes > 0),
  sha256          text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  chunk_bytes     integer NOT NULL CHECK (chunk_bytes > 0),
  chunk_count     integer NOT NULL CHECK (chunk_count BETWEEN 1 AND 64),
  received        integer[] NOT NULL DEFAULT '{}',
  status          text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'completed', 'failed', 'expired')),
  failure_code    text,
  expires_at      timestamptz NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX report_upload_sessions_open_idx ON report_upload_sessions (expires_at) WHERE status = 'open';

-- ---- Report files: one row per uploaded version ----------------------------------------------
CREATE TABLE report_files (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sample_id       uuid NOT NULL REFERENCES samples (id) ON DELETE RESTRICT,
  registration_id uuid NOT NULL REFERENCES registrations (id) ON DELETE RESTRICT,
  kit_id          text NOT NULL,
  version         integer NOT NULL CHECK (version >= 1),
  status          text NOT NULL CHECK (status IN ('quarantined', 'pending_review', 'validated', 'superseded', 'revoked')),
  lab_test_id     text NOT NULL,
  report_date     date NOT NULL,
  flag_physician_review boolean,
  flag_toxic_high boolean,
  file_name       text NOT NULL,
  size_bytes      integer NOT NULL CHECK (size_bytes > 0),
  sha256          text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  storage_driver  text NOT NULL CHECK (storage_driver IN ('pilot_local')),
  storage_key     text NOT NULL UNIQUE,
  stored_bytes    integer NOT NULL CHECK (stored_bytes > 0),
  scan_status     text NOT NULL CHECK (scan_status IN ('clean', 'pending')),
  scan_engine     text,
  scanned_at      timestamptz,
  privacy_status  text NOT NULL CHECK (privacy_status IN ('passed', 'review', 'identity_found')),
  findings        text[] NOT NULL DEFAULT '{}',
  processing      jsonb NOT NULL DEFAULT '{}',   -- timings and page counts only
  replace_reason  text,
  uploaded_by     uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  uploaded_at     timestamptz NOT NULL DEFAULT now(),
  status_changed_at timestamptz NOT NULL DEFAULT now(),
  revoked_by      uuid REFERENCES users (id) ON DELETE RESTRICT,
  revoke_reason   text,
  UNIQUE (sample_id, version)
);
CREATE INDEX report_files_status_idx ON report_files (status, uploaded_at DESC);
-- One current (not superseded/revoked) version per sample at most.
CREATE UNIQUE INDEX report_files_one_current ON report_files (sample_id) WHERE status IN ('quarantined', 'pending_review', 'validated');

-- Evidence fields never change after insert; rows are never deleted.
CREATE FUNCTION report_files_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'report files are never deleted' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.sample_id IS DISTINCT FROM OLD.sample_id OR NEW.registration_id IS DISTINCT FROM OLD.registration_id
     OR NEW.kit_id IS DISTINCT FROM OLD.kit_id OR NEW.version IS DISTINCT FROM OLD.version OR NEW.sha256 IS DISTINCT FROM OLD.sha256
     OR NEW.size_bytes IS DISTINCT FROM OLD.size_bytes OR NEW.storage_key IS DISTINCT FROM OLD.storage_key OR NEW.storage_driver IS DISTINCT FROM OLD.storage_driver
     OR NEW.lab_test_id IS DISTINCT FROM OLD.lab_test_id OR NEW.report_date IS DISTINCT FROM OLD.report_date OR NEW.uploaded_by IS DISTINCT FROM OLD.uploaded_by
     OR NEW.uploaded_at IS DISTINCT FROM OLD.uploaded_at OR NEW.flag_physician_review IS DISTINCT FROM OLD.flag_physician_review
     OR NEW.flag_toxic_high IS DISTINCT FROM OLD.flag_toxic_high OR NEW.file_name IS DISTINCT FROM OLD.file_name THEN
    RAISE EXCEPTION 'report file evidence is immutable; upload a new version' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status IN ('superseded', 'revoked') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'a % report cannot change status', OLD.status USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER report_files_freeze BEFORE UPDATE OR DELETE ON report_files FOR EACH ROW EXECUTE FUNCTION report_files_freeze();
CREATE TRIGGER report_files_no_truncate BEFORE TRUNCATE ON report_files FOR EACH STATEMENT EXECUTE FUNCTION reject_modification();
