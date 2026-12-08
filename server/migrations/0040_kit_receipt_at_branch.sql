-- 0040 (owner decision, 8 Dec 2026): the partner portal records PHYSICAL KIT RECEIPT at the branch, separate from clinical
-- hair sample collection. A kit received at the branch is recorded with collection_mode 'kit_received': it needs its
-- collection session (the customer QR scan) and the linked permanent kit, and it carries NO collection instructions or
-- checklist, because staff did not perform a clinical collection. Staff-collected samples still require approved
-- instructions; customer-declared home kits are unchanged. Widens two CHECKs only; no data changes.
ALTER TABLE samples DROP CONSTRAINT samples_collection_mode_check;
ALTER TABLE samples ADD CONSTRAINT samples_collection_mode_check
  CHECK (collection_mode IN ('staff_collected', 'customer_declared', 'kit_received'));
ALTER TABLE samples DROP CONSTRAINT samples_collection_evidence;
ALTER TABLE samples ADD CONSTRAINT samples_collection_evidence CHECK (
  (collection_mode = 'staff_collected' AND collection_session_id IS NOT NULL AND instructions_id IS NOT NULL)
  OR (collection_mode = 'customer_declared' AND identity_verification_id IS NULL AND declared_collected_at IS NOT NULL)
  OR (collection_mode = 'kit_received' AND collection_session_id IS NOT NULL AND instructions_id IS NULL AND kit_ref IS NOT NULL
      AND identity_verification_id IS NULL AND collection_area IS NULL));
