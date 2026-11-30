-- K2 (owner approval 1 Dec 2026): permanent Kit ID lifecycle integrity. Additive only: triggers, one nullable
-- column, one NOT VALID check and three indexes. No new tables, no data changes. The rules mirror what the
-- application already does, so an older backend keeps working with this schema.

-- 1. Replacement lineage: a replacement kit's link points to the link it replaced (same order).
ALTER TABLE kit_assignments ADD COLUMN replaces_assignment_id bigint REFERENCES kit_assignments (id) ON DELETE RESTRICT;

-- 2. A release is complete (time, who, why) or absent. NOT VALID: checked for every new or changed row.
ALTER TABLE kit_assignments ADD CONSTRAINT kit_assignments_release_complete
  CHECK ((released_at IS NULL) = (released_by IS NULL) AND (released_at IS NULL) = (release_reason IS NULL)) NOT VALID;

-- 3. A kit link is permanent: only the release columns may be written, once, from empty. No re-opening, no re-pointing.
CREATE FUNCTION kit_assignments_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kit_id IS DISTINCT FROM OLD.kit_id OR NEW.registration_id IS DISTINCT FROM OLD.registration_id
     OR NEW.patient_id IS DISTINCT FROM OLD.patient_id OR NEW.partner_id IS DISTINCT FROM OLD.partner_id
     OR NEW.branch_id IS DISTINCT FROM OLD.branch_id OR NEW.provisional IS DISTINCT FROM OLD.provisional
     OR NEW.assigned_by IS DISTINCT FROM OLD.assigned_by OR NEW.assigned_at IS DISTINCT FROM OLD.assigned_at
     OR NEW.replaces_assignment_id IS DISTINCT FROM OLD.replaces_assignment_id THEN
    RAISE EXCEPTION 'a kit assignment is permanent' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.released_at IS NOT NULL AND (NEW.released_at IS DISTINCT FROM OLD.released_at OR NEW.released_by IS DISTINCT FROM OLD.released_by
     OR NEW.release_reason IS DISTINCT FROM OLD.release_reason) THEN
    RAISE EXCEPTION 'a released kit assignment cannot be reopened or changed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kit_assignments_guard BEFORE UPDATE ON kit_assignments FOR EACH ROW EXECUTE FUNCTION kit_assignments_guard();

-- 4. The kit of a collected sample is permanent (samples_guard of 0021 plus kit_ref once set).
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
  IF OLD.kit_ref IS NOT NULL AND NEW.kit_ref IS DISTINCT FROM OLD.kit_ref THEN
    RAISE EXCEPTION 'the kit of a collected sample cannot change' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

-- 5. Owner decision D9: consumed, revoked and DAMAGED kits never return to circulation; a MISSING kit is quarantined
--    and may only return to a stock status (administrator recovery) or be revoked.
CREATE OR REPLACE FUNCTION kits_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'kits are never deleted' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NEW.kit_seq IS DISTINCT FROM OLD.kit_seq OR NEW.kit_code IS DISTINCT FROM OLD.kit_code OR NEW.batch_id IS DISTINCT FROM OLD.batch_id
     OR NEW.token_hmac IS DISTINCT FROM OLD.token_hmac OR NEW.token_enc IS DISTINCT FROM OLD.token_enc OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'a kit identifier and its QR are permanent' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status IN ('consumed', 'revoked', 'damaged') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'a % kit cannot be reused', OLD.status USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'missing' AND NEW.status IS DISTINCT FROM OLD.status AND NEW.status NOT IN ('generated', 'allocated', 'dispatched', 'received', 'revoked') THEN
    RAISE EXCEPTION 'a missing kit can only be recovered to stock or revoked' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;

-- 6. History lookups by kit and by order (the partial indexes only cover active links).
CREATE INDEX kit_assignments_kit_history_idx ON kit_assignments (kit_id, assigned_at);
CREATE INDEX kit_assignments_registration_history_idx ON kit_assignments (registration_id, assigned_at);
CREATE INDEX home_kit_events_kit_idx ON home_kit_events (kit_id);
