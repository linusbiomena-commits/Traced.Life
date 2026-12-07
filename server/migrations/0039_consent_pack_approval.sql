-- 8 Dec 2026 (owner instruction): production uses the legally approved consent pack LBM-TRC-CON-001 v1.0, published
-- by a Super Administrator with its approval record. An approved revision is a NEW row (never a draft turned into an
-- approved one, migration 0018) and must carry who published it, when, and the approval reference as given by the
-- owner. Nothing is backfilled: existing (draft) rows stay as they are.

ALTER TABLE consent_pack_versions
  ADD COLUMN approval_reference text CHECK (length(btrim(approval_reference)) BETWEEN 3 AND 300),
  ADD COLUMN approved_by        uuid REFERENCES users (id) ON DELETE RESTRICT,
  ADD COLUMN approved_at        timestamptz,
  ADD COLUMN published_by       uuid REFERENCES users (id) ON DELETE RESTRICT,
  ADD CONSTRAINT consent_pack_versions_approval_record CHECK (
    (status = 'draft' AND approval_reference IS NULL AND approved_by IS NULL AND approved_at IS NULL AND published_by IS NULL)
    OR (status = 'approved' AND approval_reference IS NOT NULL AND approved_by IS NOT NULL AND approved_at IS NOT NULL AND published_by IS NOT NULL)
    OR status = 'retired');

-- The approval record is as immutable as the text (status may still only move to 'retired').
CREATE OR REPLACE FUNCTION consent_pack_versions_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.reference IS DISTINCT FROM OLD.reference OR NEW.version IS DISTINCT FROM OLD.version
     OR NEW.source_version IS DISTINCT FROM OLD.source_version OR NEW.source_sha256 IS DISTINCT FROM OLD.source_sha256
     OR NEW.content IS DISTINCT FROM OLD.content OR NEW.content_sha256 IS DISTINCT FROM OLD.content_sha256
     OR NEW.change_history IS DISTINCT FROM OLD.change_history OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.approval_reference IS DISTINCT FROM OLD.approval_reference OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
     OR NEW.approved_at IS DISTINCT FROM OLD.approved_at OR NEW.published_by IS DISTINCT FROM OLD.published_by THEN
    RAISE EXCEPTION 'consent pack text and approval record are immutable; store a new revision' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (NEW.status = 'retired' AND OLD.status IN ('draft', 'approved')) THEN
    RAISE EXCEPTION 'consent pack status % -> % is not allowed; approval is a new revision', OLD.status, NEW.status
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
