-- 0038 (8 Dec 2026, owner request "Wareed Branch Integration, Kit Allocation and Staff Access"): one partner organisation
-- (Wareed Medical Laboratories) with its branch network as ONE central directory, organisation-wide staff access, and
-- organisation-level kit allocation with audited inter-branch transfers.
--
-- Additive and backward compatible: new nullable columns, one new table, one view, one permission. No existing row is
-- changed or deleted; registrations, kits, samples, custody and staff branch assignments keep their meaning:
--   * registrations.branch_id  = the branch the customer chose (their preferred branch);
--   * samples.branch_id        = the branch where the sample was ACTUALLY collected (may differ, same organisation);
--   * collection_sessions.branch_id = the staff member's working branch at the time of the scan.
-- "Authorised for TRACED" stays the existing per-service flags (traced_collection, traced_dropoff, traced_home, 0015):
-- a branch is authorised when it is active and at least one flag is on. Listing on the partner's website never authorises.

-- ---- Organisation ----------------------------------------------------------------------------------------------------
ALTER TABLE partners
  ADD COLUMN country_code char(2) NOT NULL DEFAULT 'SA' CHECK (country_code ~ '^[A-Z]{2}$'),
  ADD COLUMN country_en   text NOT NULL DEFAULT 'Saudi Arabia' CHECK (length(country_en) BETWEEN 1 AND 100),
  ADD COLUMN country_ar   text NOT NULL DEFAULT 'المملكة العربية السعودية' CHECK (length(country_ar) BETWEEN 1 AND 100);

-- ---- Branch directory fields (published by the partner; empty when not published, never guessed) ----------------------
ALTER TABLE collection_branches
  ADD COLUMN region_key      text CHECK (region_key IS NULL OR region_key ~ '^[a-z0-9_]{2,40}$'),
  ADD COLUMN region_en       text NOT NULL DEFAULT '' CHECK (length(region_en) <= 100),
  ADD COLUMN region_ar       text NOT NULL DEFAULT '' CHECK (length(region_ar) <= 100),
  ADD COLUMN city_key        text CHECK (city_key IS NULL OR city_key ~ '^[a-z0-9_]{2,60}$'),
  ADD COLUMN district_en     text NOT NULL DEFAULT '' CHECK (length(district_en) <= 100),
  ADD COLUMN district_ar     text NOT NULL DEFAULT '' CHECK (length(district_ar) <= 100),
  ADD COLUMN postal_code     text CHECK (postal_code IS NULL OR postal_code ~ '^[0-9]{5}$'),
  ADD COLUMN latitude        numeric(9, 6) CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
  ADD COLUMN longitude       numeric(9, 6) CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
  -- The partner's own stable reference for the branch (Wareed: the Google Place ID its directory publishes). Matching key
  -- of every import, so a refresh never duplicates a branch.
  ADD COLUMN external_ref    text UNIQUE CHECK (external_ref IS NULL OR external_ref ~ '^[A-Za-z0-9_-]{4,200}$'),
  ADD COLUMN source_listing_id integer CHECK (source_listing_id IS NULL OR source_listing_id > 0),
  ADD COLUMN category_en     text NOT NULL DEFAULT '' CHECK (length(category_en) <= 100),
  ADD COLUMN category_ar     text NOT NULL DEFAULT '' CHECK (length(category_ar) <= 100),
  ADD COLUMN phone           text CHECK (phone IS NULL OR phone ~ '^\+?[0-9 ]{6,20}$'),
  -- Opening hours are shown to customers only once an administrator has entered AND verified them.
  ADD COLUMN hours_en        text NOT NULL DEFAULT '' CHECK (length(hours_en) <= 300),
  ADD COLUMN hours_ar        text NOT NULL DEFAULT '' CHECK (length(hours_ar) <= 300),
  ADD COLUMN hours_verified_at timestamptz,
  ADD COLUMN source_url      text CHECK (source_url IS NULL OR (source_url ~ '^https://' AND length(source_url) <= 500)),
  ADD COLUMN source_verified_on date,
  -- Set by an import when the branch no longer appears in the partner's listing (never deleted or deactivated automatically).
  ADD COLUMN source_missing_since date,
  ADD COLUMN traced_authorized_at timestamptz,
  ADD COLUMN traced_authorized_by uuid REFERENCES users (id) ON DELETE RESTRICT;
CREATE INDEX collection_branches_partner_idx ON collection_branches (partner_id, active);
CREATE INDEX collection_branches_region_city_idx ON collection_branches (region_key, city_key);

-- ---- Organisation-wide staff access ------------------------------------------------------------------------------------
-- A collection-side staff member assigned to an ORGANISATION may work at every active, TRACED-authorised branch of that
-- organisation: branches authorised later are included automatically, deactivated or de-authorised ones drop out. It
-- grants no permission (roles still decide what the person may do). Revoked rows are kept as history.
CREATE TABLE staff_partner_assignments (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  partner_id        uuid NOT NULL REFERENCES partners (id) ON DELETE RESTRICT,
  primary_branch_id uuid REFERENCES collection_branches (id) ON DELETE RESTRICT,
  assigned_by       uuid REFERENCES users (id) ON DELETE RESTRICT,
  assigned_at       timestamptz NOT NULL DEFAULT now(),
  revoked_at        timestamptz,
  revoked_by        uuid REFERENCES users (id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX staff_partner_assignments_active ON staff_partner_assignments (user_id, partner_id) WHERE revoked_at IS NULL;
CREATE INDEX staff_partner_assignments_partner_idx ON staff_partner_assignments (partner_id) WHERE revoked_at IS NULL;
CREATE FUNCTION staff_partner_assignments_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'staff organisation assignments are never deleted' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.partner_id IS DISTINCT FROM OLD.partner_id OR NEW.assigned_by IS DISTINCT FROM OLD.assigned_by
     OR NEW.assigned_at IS DISTINCT FROM OLD.assigned_at OR (OLD.revoked_at IS NOT NULL AND (NEW IS DISTINCT FROM OLD)) THEN
    RAISE EXCEPTION 'an organisation assignment can only change its primary branch or be revoked' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER staff_partner_assignments_guard BEFORE UPDATE OR DELETE ON staff_partner_assignments FOR EACH ROW EXECUTE FUNCTION staff_partner_assignments_guard();

-- Every branch a staff member may currently act for: direct branch assignments (unchanged) plus every active,
-- TRACED-authorised branch of an active organisation they are assigned to. `revoked_at` is always NULL so queries
-- written for staff_branch_assignments keep working. All access checks read this view.
CREATE VIEW staff_effective_branches AS
  SELECT x.user_id, x.branch_id, bool_or(x.via_organization) AS via_organization, NULL::timestamptz AS revoked_at
    FROM (
      SELECT a.user_id, a.branch_id, false AS via_organization FROM staff_branch_assignments a WHERE a.revoked_at IS NULL
      UNION ALL
      SELECT pa.user_id, b.id, true FROM staff_partner_assignments pa
        JOIN partners p ON p.id = pa.partner_id AND p.active
        JOIN collection_branches b ON b.partner_id = pa.partner_id AND b.active AND (b.traced_collection OR b.traced_dropoff OR b.traced_home)
       WHERE pa.revoked_at IS NULL
    ) x
   GROUP BY x.user_id, x.branch_id;

-- ---- Kit transfers between branches (append-only kit events) -----------------------------------------------------------
-- Organisation-level allocation needs no new column: an allocated kit with partner_id set and branch_id NULL belongs to the
-- organisation's pool (usable at any of its branches once dispatched to one). A transfer records where the kit came from.
ALTER TABLE kit_events ADD COLUMN from_branch_id uuid REFERENCES collection_branches (id) ON DELETE RESTRICT;

INSERT INTO permissions (key, description) VALUES
  ('branch.authorize', 'Approve or withdraw a partner branch for TRACED services (collection, drop-off, home visits)');
INSERT INTO role_permissions (role_key, permission_key)
  SELECT role_key, 'branch.authorize' FROM role_permissions WHERE permission_key = 'branch.manage';

-- Grants for traced_app: server/sql/production-roles.sql (applied by vm_02 after the migrations).
