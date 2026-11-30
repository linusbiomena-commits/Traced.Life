-- Phase 9 Package 2B (owner instruction, 30 Nov 2026): admin kit inventory on top of migration 0015.
-- Additive only: dispatch records, label prints, and two columns on the append-only kit events.

-- One row per dispatch of kits to a partner branch (individual or batch).
CREATE TABLE kit_dispatches (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id    uuid NOT NULL REFERENCES partners (id) ON DELETE RESTRICT,
  branch_id     uuid NOT NULL REFERENCES collection_branches (id) ON DELETE RESTRICT,
  shipment_ref  text CHECK (shipment_ref IS NULL OR shipment_ref ~ '^[A-Za-z0-9][A-Za-z0-9/._ -]{1,59}$'),
  note          text CHECK (note IS NULL OR length(note) <= 500),
  kit_count     integer NOT NULL CHECK (kit_count BETWEEN 1 AND 1000),
  dispatched_by uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  dispatched_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER kit_dispatches_no_update BEFORE UPDATE OR DELETE ON kit_dispatches FOR EACH ROW EXECUTE FUNCTION reject_modification();

ALTER TABLE kit_events
  ADD COLUMN dispatch_id uuid REFERENCES kit_dispatches (id) ON DELETE RESTRICT,
  ADD COLUMN batch_id uuid REFERENCES kit_batches (id) ON DELETE RESTRICT;
CREATE INDEX kit_events_type_time_idx ON kit_events (event_type, occurred_at);

-- Label prints (first print free; reprints need a reason). The label never changes the Kit ID or QR.
CREATE TABLE kit_label_prints (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kit_id      uuid NOT NULL REFERENCES kits (id) ON DELETE RESTRICT,
  label_size  text NOT NULL CHECK (label_size ~ '^[0-9]{2,3}x[0-9]{2,3}$'),
  reprint     boolean NOT NULL,
  reason      text CHECK (reason IS NULL OR length(btrim(reason)) BETWEEN 5 AND 500),
  printed_by  uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  actor_role  text,
  printed_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT reprint OR reason IS NOT NULL)
);
CREATE INDEX kit_label_prints_kit_idx ON kit_label_prints (kit_id, id);
CREATE TRIGGER kit_label_prints_no_update BEFORE UPDATE OR DELETE ON kit_label_prints FOR EACH ROW EXECUTE FUNCTION reject_modification();

-- Partner staff confirm receipt of kits sent to their branch.
INSERT INTO permissions (key, description) VALUES
  ('kit.receive', 'Confirm receipt of kits dispatched to an assigned partner branch');
INSERT INTO role_permissions (role_key, permission_key) VALUES ('collection_staff', 'kit.receive');
