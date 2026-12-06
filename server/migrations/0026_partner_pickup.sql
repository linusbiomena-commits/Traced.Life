-- Owner decision D16 (6 Dec 2026): Partner Portal and LinusBio MENA physical pickup.
--   Partner Staff (role collection_staff)  → package → "Mark ready for MENA pickup"          (packaged → ready_for_dispatch)
--   LinusBio MENA Inventory Staff          → at the branch: scan Kit QR, "Confirm pickup"   (ready_for_dispatch → picked_up_from_partner)
--                                          → at Central Inventory: scan again, confirm arrival (picked_up_from_partner → received_at_mena)
--                                          → inspection and international shipment          (unchanged, migration 0025)
--   Partner Staff may acknowledge the physical handover AFTER the pickup (append-only, their own signed-in account).
-- The partner's domestic courier dispatch (ready_for_dispatch → dispatched_to_mena) is retired for new records by the
-- application. Historical dispatched_to_mena samples, their custody events and courier data are NOT changed: they stay
-- valid and can still be received at MENA. No MENA pickup event is created for them.
-- ADDITIVE ONLY: one more status value, one permission, one append-only table. No existing row is modified.

-- 1. New physical status (sample, mirrored registration status, custody events).
ALTER TABLE samples DROP CONSTRAINT samples_status_check;
ALTER TABLE samples ADD CONSTRAINT samples_status_check CHECK (status IN (
  'collected', 'packaged', 'ready_for_dispatch', 'picked_up_from_partner', 'dispatched_to_mena', 'received_at_mena', 'on_hold_at_mena', 'ready_for_shipment',
  'dispatched', 'in_transit', 'received_by_laboratory', 'analysis_in_progress', 'analysis_completed', 'report_available', 'rejected'));

ALTER TABLE registrations DROP CONSTRAINT registrations_status_check;
ALTER TABLE registrations ADD CONSTRAINT registrations_status_check CHECK (status IN (
  'registration_completed', 'awaiting_sample_collection', 'sample_collected', 'sample_packaged', 'ready_for_dispatch',
  'picked_up_from_partner', 'dispatched_to_mena', 'received_at_mena', 'on_hold_at_mena', 'ready_for_shipment',
  'dispatched', 'in_transit', 'received_by_laboratory', 'analysis_in_progress', 'analysis_completed', 'report_available', 'rejected', 'cancelled'));

ALTER TABLE custody_events DROP CONSTRAINT custody_events_to_status_check;
ALTER TABLE custody_events ADD CONSTRAINT custody_events_to_status_check CHECK (to_status IN (
  'collected', 'packaged', 'ready_for_dispatch', 'picked_up_from_partner', 'dispatched_to_mena', 'received_at_mena', 'on_hold_at_mena', 'ready_for_shipment',
  'dispatched', 'in_transit', 'received_by_laboratory', 'analysis_in_progress', 'analysis_completed', 'report_available', 'rejected'));

-- 2. Partner-side handover acknowledgement: the signed-in partner employee confirms they handed the kit to LinusBio MENA.
-- One per pickup event; never edited or deleted. It is evidence only and never changes a status.
CREATE TABLE custody_handover_acknowledgements (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  custody_event_id bigint NOT NULL UNIQUE REFERENCES custody_events (id) ON DELETE RESTRICT,
  sample_id        uuid NOT NULL REFERENCES samples (id) ON DELETE RESTRICT,
  branch_id        uuid NOT NULL REFERENCES collection_branches (id) ON DELETE RESTRICT,
  acknowledged_by  uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  actor_role       text NOT NULL,
  note             text CHECK (note IS NULL OR length(note) <= 1000),
  acknowledged_at  timestamptz NOT NULL DEFAULT now(),
  request_id       text
);
CREATE INDEX custody_handover_ack_sample_idx ON custody_handover_acknowledgements (sample_id);
CREATE TRIGGER custody_handover_ack_no_update BEFORE UPDATE OR DELETE ON custody_handover_acknowledgements FOR EACH ROW EXECUTE FUNCTION reject_modification();
CREATE TRIGGER custody_handover_ack_no_truncate BEFORE TRUNCATE ON custody_handover_acknowledgements FOR EACH STATEMENT EXECUTE FUNCTION reject_modification();

-- 3. Permission for the physical pickup (least privilege: administrators keep monitoring only).
INSERT INTO permissions (key, description) VALUES
  ('mena.pickup', 'Physically collect ready samples at partner branches: scan each Kit QR and confirm the pickup from the partner');
INSERT INTO role_permissions (role_key, permission_key) VALUES ('mena_inventory', 'mena.pickup');

-- Grants for traced_app: server/sql/production-roles.sql (applied by vm_02 after the migrations).
