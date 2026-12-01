-- Owner instruction (1 Dec 2026): mandatory LinusBio MENA Central Inventory between the Wareed partner and the US
-- laboratory. Supersedes direct partner-to-laboratory dispatch.
--   Wareed collection staff  → "Dispatch to LinusBio MENA"            (ready_for_dispatch → dispatched_to_mena)
--   LinusBio MENA inventory  → receipt (scan the permanent Kit QR)    (dispatched_to_mena → received_at_mena)
--                            → inspection: accept / hold / reject     (→ ready_for_shipment | on_hold_at_mena | rejected)
--                            → international shipment (courier, AWB) (ready_for_shipment → dispatched; destination lab set HERE)
--   US laboratory            → receipt (first Kit QR scan), LIS ID, analysis, report upload (second Kit QR scan): unchanged.
-- ADDITIVE ONLY: wider status checks, two new tables, one new role and three permissions. No data is changed; historical
-- custody events, identifiers (five only), report associations and rejected/replacement kits are untouched.

-- 1. New physical sample statuses (sample, mirrored registration status, custody events).
ALTER TABLE samples DROP CONSTRAINT samples_status_check;
ALTER TABLE samples ADD CONSTRAINT samples_status_check CHECK (status IN (
  'collected', 'packaged', 'ready_for_dispatch', 'dispatched_to_mena', 'received_at_mena', 'on_hold_at_mena', 'ready_for_shipment',
  'dispatched', 'in_transit', 'received_by_laboratory', 'analysis_in_progress', 'analysis_completed', 'report_available', 'rejected'));

ALTER TABLE registrations DROP CONSTRAINT registrations_status_check;
ALTER TABLE registrations ADD CONSTRAINT registrations_status_check CHECK (status IN (
  'registration_completed', 'awaiting_sample_collection', 'sample_collected', 'sample_packaged', 'ready_for_dispatch',
  'dispatched_to_mena', 'received_at_mena', 'on_hold_at_mena', 'ready_for_shipment',
  'dispatched', 'in_transit', 'received_by_laboratory', 'analysis_in_progress', 'analysis_completed', 'report_available', 'rejected', 'cancelled'));

ALTER TABLE custody_events DROP CONSTRAINT custody_events_to_status_check;
ALTER TABLE custody_events ADD CONSTRAINT custody_events_to_status_check CHECK (to_status IN (
  'collected', 'packaged', 'ready_for_dispatch', 'dispatched_to_mena', 'received_at_mena', 'on_hold_at_mena', 'ready_for_shipment',
  'dispatched', 'in_transit', 'received_by_laboratory', 'analysis_in_progress', 'analysis_completed', 'report_available', 'rejected'));
ALTER TABLE custody_events DROP CONSTRAINT custody_events_location_type_check;
ALTER TABLE custody_events ADD CONSTRAINT custody_events_location_type_check CHECK (location_type IN ('branch', 'central_inventory', 'laboratory', 'administration'));

-- 2. LinusBio MENA receiving location(s). One generic location; no address is invented.
CREATE TABLE central_locations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code       text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9-]{3,32}$'),
  name_en    text NOT NULL CHECK (length(name_en) BETWEEN 1 AND 200),
  name_ar    text NOT NULL CHECK (length(name_ar) BETWEEN 1 AND 200),
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO central_locations (code, name_en, name_ar) VALUES ('LBM-MENA-CI', 'LinusBio MENA Central Inventory', 'المخزون المركزي – لينوس بيو مينا');
-- Destination receiving location chosen by the dispatching branch (set once).
ALTER TABLE samples ADD COLUMN central_location_id uuid REFERENCES central_locations (id) ON DELETE RESTRICT;

-- 3. International shipments (individual or consolidated). Courier data is a LOGISTICS reference, not an identifier.
-- Each kit keeps its own sample, order, customer, partner, custody history and destination laboratory.
CREATE TABLE lab_shipments (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  central_location_id uuid NOT NULL REFERENCES central_locations (id) ON DELETE RESTRICT,
  laboratory_id       uuid NOT NULL REFERENCES laboratories (id) ON DELETE RESTRICT,
  courier             text NOT NULL CHECK (length(courier) BETWEEN 2 AND 120),
  tracking_number     text NOT NULL CHECK (length(tracking_number) BETWEEN 2 AND 120),
  shipment_date       date NOT NULL,
  expected_delivery   date,
  notes               text CHECK (notes IS NULL OR length(notes) <= 1000),
  status              text NOT NULL DEFAULT 'prepared' CHECK (status IN ('prepared', 'dispatched', 'cancelled')),
  prepared_by         uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  prepared_at         timestamptz NOT NULL DEFAULT now(),
  dispatched_by       uuid REFERENCES users (id) ON DELETE RESTRICT,
  dispatched_at       timestamptz,
  cancelled_by        uuid REFERENCES users (id) ON DELETE RESTRICT,
  cancelled_at        timestamptz,
  cancel_reason       text CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 500),
  CHECK (expected_delivery IS NULL OR expected_delivery >= shipment_date),
  CHECK ((status = 'dispatched') = (dispatched_at IS NOT NULL)),
  CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))
);
CREATE INDEX lab_shipments_status_idx ON lab_shipments (status, prepared_at DESC);
CREATE TABLE lab_shipment_items (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  shipment_id uuid NOT NULL REFERENCES lab_shipments (id) ON DELETE RESTRICT,
  sample_id   uuid NOT NULL REFERENCES samples (id) ON DELETE RESTRICT,
  added_by    uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  added_at    timestamptz NOT NULL DEFAULT now(),
  removed_at  timestamptz,
  removed_by  uuid REFERENCES users (id) ON DELETE RESTRICT,
  CHECK ((removed_at IS NULL) = (removed_by IS NULL))
);
-- A kit is in at most one open (not removed) shipment at a time.
CREATE UNIQUE INDEX lab_shipment_items_one_active ON lab_shipment_items (sample_id) WHERE removed_at IS NULL;
CREATE INDEX lab_shipment_items_shipment_idx ON lab_shipment_items (shipment_id);
-- Shipments and their items are never deleted (history).
CREATE TRIGGER lab_shipments_no_delete BEFORE DELETE ON lab_shipments FOR EACH ROW EXECUTE FUNCTION reject_modification();
CREATE TRIGGER lab_shipment_items_no_delete BEFORE DELETE ON lab_shipment_items FOR EACH ROW EXECUTE FUNCTION reject_modification();

-- 4. Role and permissions. Admins can MONITOR (mena.view) but do not receive or ship by default.
INSERT INTO permissions (key, description) VALUES
  ('mena.view', 'View LinusBio MENA central inventory queues, shipments and logistics-level kit records'),
  ('mena.receive', 'Receive and inspect samples dispatched to LinusBio MENA (accept, hold, reject)'),
  ('mena.ship', 'Prepare international shipments and dispatch samples to the assigned laboratory');
INSERT INTO roles (key, name, description, requires_mfa) VALUES
  ('mena_inventory', 'LinusBio MENA inventory', 'LinusBio MENA central inventory staff: receive and inspect samples from partners, prepare international shipments, dispatch to the laboratory (logistics data only).', true);
INSERT INTO role_permissions (role_key, permission_key) VALUES
  ('mena_inventory', 'mena.view'), ('mena_inventory', 'mena.receive'), ('mena_inventory', 'mena.ship'),
  ('admin', 'mena.view'), ('super_admin', 'mena.view');

-- Grants for traced_app: server/sql/production-roles.sql (applied by vm_02 after the migrations).
