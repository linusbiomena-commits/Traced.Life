-- 0035 (7 Dec 2026): a Wareed home visit, and a home kit returned by courier (DHL or Aramex), is registered WITHOUT a
-- collection branch. The Tracking ID and QR code are issued at registration; the Wareed branch is assigned internally
-- afterwards (home-visit coordinator or administrator), never chosen by the customer and never by proximity alone.
-- Additive: relaxes two NOT NULL columns and adds one CHECK. No data changes; existing orders keep their branch.
ALTER TABLE registrations ALTER COLUMN branch_id DROP NOT NULL;
ALTER TABLE registrations ADD CONSTRAINT registrations_branch_required CHECK (
  branch_id IS NOT NULL
  OR collection_method = 'wareed_home'
  OR (collection_method = 'home_kit' AND home_kit_handover IN ('dhl', 'aramex')));
-- The first assignment of a branch is recorded like a transfer from no branch (from_branch_id NULL).
ALTER TABLE registration_branch_transfers ALTER COLUMN from_branch_id DROP NOT NULL;
