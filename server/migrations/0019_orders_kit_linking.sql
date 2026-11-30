-- Phase 9 Package 2C (owner instruction, 30 Nov 2026): customer orders and partner kit linking. Additive only.
--
-- * registrations.collection_method (approved B2 values): every existing order is a Wareed branch collection.
--   wareed_home = Wareed home visit; home_kit = self-collection kit handed over at a Wareed branch or by courier
--   (B13: the customer types the courier tracking number later; no courier integration). The full home workflows
--   and their statuses are Milestone 4; Package 2C records the customer's choice.
-- * kit_assignments (0015) is now written: partner staff link a RECEIVED kit at their own branch to the order of
--   the customer they have scanned. One active kit per order and one active order per kit (existing indexes);
--   the kit becomes 'consumed' when the sample is collected and is never reused; recollection releases the
--   association (history kept) and needs a new kit.

ALTER TABLE registrations
  ADD COLUMN collection_method text NOT NULL DEFAULT 'wareed_branch' CHECK (collection_method IN ('wareed_branch', 'wareed_home', 'home_kit')),
  ADD COLUMN home_kit_handover text CHECK (home_kit_handover IN ('wareed_dropoff', 'dhl', 'aramex'));
ALTER TABLE registrations
  ADD CONSTRAINT registrations_home_kit_handover CHECK ((collection_method = 'home_kit') = (home_kit_handover IS NOT NULL));

INSERT INTO permissions (key, description) VALUES
  ('kit.link', 'Link a kit received at an assigned branch to the scanned order and read its consent and questionnaire status');
INSERT INTO role_permissions (role_key, permission_key) VALUES ('collection_staff', 'kit.link');
