-- 0034 (owner decision, 7 Dec 2026): partner staff no longer check an identity document before collection.
-- A staff-collected sample still needs its collection session and instructions; the identity verification link becomes
-- optional (earlier samples keep theirs). Relaxes one CHECK only; no data changes.
ALTER TABLE samples DROP CONSTRAINT samples_collection_evidence;
ALTER TABLE samples ADD CONSTRAINT samples_collection_evidence CHECK (
  (collection_mode = 'staff_collected' AND collection_session_id IS NOT NULL AND instructions_id IS NOT NULL)
  OR (collection_mode = 'customer_declared' AND identity_verification_id IS NULL AND declared_collected_at IS NOT NULL));
