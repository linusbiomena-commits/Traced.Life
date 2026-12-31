-- 0045 (owner instruction, 31 Dec 2026): a reviewer may update a report that was already sent, for example when its Arabic
-- wording has improved. The new file is a NEW version of the same laboratory report; the old file, its release event and the
-- audit trail stay. Release evidence stays immutable except for this one step: released -> released, to a newer, current file
-- of the same report, with a new release time. No data changes.
CREATE OR REPLACE FUNCTION report_reviews_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
    IF NOT coalesce(OLD.state = 'released' AND NEW.state = 'released' AND NEW.released_by IS NOT NULL AND NEW.released_at > OLD.released_at
       AND NEW.personalised_id = NEW.released_id AND EXISTS (
         SELECT 1 FROM report_personalised_files n JOIN report_personalised_files o ON o.id = OLD.released_id
          WHERE n.id = NEW.released_id AND n.report_file_id = OLD.report_file_id AND n.status = 'current' AND n.version > o.version), false) THEN
      RAISE EXCEPTION 'release evidence is immutable' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END $$;
