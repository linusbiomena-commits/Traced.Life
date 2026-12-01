-- Owner decision (1 Dec 2026, D10 final): exactly FIVE business identifiers: Kit ID, Customer ID, Order ID, external
-- Partner ID, external Laboratory LIS ID. The separate human-readable Sample ID (TRC-SA-MM/YY-XXXXX-SNN), its per-order
-- sequence and the never-used interim text kit_id (0014) are removed from the samples table. The sample record itself
-- (internal UUID) stays: collection, condition, custody, shipment, analysis, rejection, recollection and report links.
--
-- Historical evidence (not an identifier): the old values are copied ONCE into sample_legacy_refs, append-only and with no
-- application grant, so traceability and rollback stay possible. The application never reads, searches, prints or
-- issues them. Audit records are not touched (their metadata keeps whatever was written at the time).
--
-- Samples without a permanent kit cannot be mapped to a Kit ID without guessing. They are NOT given invented Kit IDs:
-- they are quarantined (legacy_quarantined_at) and refused by every operational workflow until an administrator resolves
-- them. From now on every sample must have a kit (CHECK below), so a new sample can only be created with a Kit ID.

-- 1. Read-only archive of the retired values.
CREATE TABLE sample_legacy_refs (
  sample_id             uuid PRIMARY KEY REFERENCES samples (id) ON DELETE RESTRICT,
  legacy_sample_code    text NOT NULL UNIQUE,
  legacy_sample_seq     smallint NOT NULL,
  legacy_interim_kit_id text,
  archived_at           timestamptz NOT NULL DEFAULT now()
);
INSERT INTO sample_legacy_refs (sample_id, legacy_sample_code, legacy_sample_seq, legacy_interim_kit_id)
  SELECT id, sample_code, sample_seq, kit_id FROM samples;
CREATE TRIGGER sample_legacy_refs_append_only BEFORE UPDATE OR DELETE ON sample_legacy_refs
  FOR EACH ROW EXECUTE FUNCTION reject_modification();
CREATE TRIGGER sample_legacy_refs_no_truncate BEFORE TRUNCATE ON sample_legacy_refs
  FOR EACH STATEMENT EXECUTE FUNCTION reject_modification();

-- 2. Quarantine samples that have no permanent kit (cannot be mapped safely).
ALTER TABLE samples ADD COLUMN legacy_quarantined_at timestamptz;
ALTER TABLE samples ADD COLUMN legacy_quarantine_reason text;
UPDATE samples SET legacy_quarantined_at = now(),
                   legacy_quarantine_reason = 'no permanent Kit ID recorded before the five-identifier architecture (migration 0024)'
 WHERE kit_ref IS NULL;
ALTER TABLE samples ADD CONSTRAINT samples_kit_or_quarantine CHECK (kit_ref IS NOT NULL OR legacy_quarantined_at IS NOT NULL);

-- 3. The guard no longer refers to the removed columns (replaces the 0023 version; same rules otherwise).
CREATE OR REPLACE FUNCTION samples_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.registration_id IS DISTINCT FROM OLD.registration_id OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
     OR NEW.collected_by IS DISTINCT FROM OLD.collected_by OR NEW.collected_at IS DISTINCT FROM OLD.collected_at
     OR NEW.collection_session_id IS DISTINCT FROM OLD.collection_session_id
     OR NEW.identity_verification_id IS DISTINCT FROM OLD.identity_verification_id
     OR NEW.instructions_id IS DISTINCT FROM OLD.instructions_id OR NEW.checklist IS DISTINCT FROM OLD.checklist
     OR NEW.collection_area IS DISTINCT FROM OLD.collection_area OR NEW.collection_area_note IS DISTINCT FROM OLD.collection_area_note
     OR NEW.collection_mode IS DISTINCT FROM OLD.collection_mode OR NEW.declared_collected_at IS DISTINCT FROM OLD.declared_collected_at
     OR NEW.legacy_quarantined_at IS DISTINCT FROM OLD.legacy_quarantined_at
     OR NEW.legacy_quarantine_reason IS DISTINCT FROM OLD.legacy_quarantine_reason THEN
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

-- 4. Remove the sixth identifier and its generator inputs.
ALTER TABLE samples DROP CONSTRAINT samples_registration_seq_key;
ALTER TABLE samples DROP CONSTRAINT samples_sample_code_format;
ALTER TABLE samples DROP COLUMN sample_code;
ALTER TABLE samples DROP COLUMN sample_seq;
ALTER TABLE samples DROP COLUMN kit_id;

-- 5. Order of samples within an order (replaces the sequence): collection time, then the record id.
CREATE INDEX samples_registration_collected ON samples (registration_id, collected_at, id);
