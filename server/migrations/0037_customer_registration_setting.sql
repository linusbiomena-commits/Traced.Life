-- Owner request (7 Dec 2026, "Customer Registration" admin control): a Super Administrator switch that opens or closes NEW
-- customer registrations. Enforced by the API (GET /me/registration-form, POST /me/registrations); closing never affects
-- existing registrations, tracking, QR codes, collection, custody or reports. Every change is audited
-- (settings.customer_registration_changed). The switch never replaces the other registration safeguards: approved consent
-- documents and an active collection branch are still required in production.
-- Additive only: one small table (one row per setting) and one permission.
CREATE TABLE platform_settings (
  key        text PRIMARY KEY CHECK (key ~ '^[a-z][a-z_]{2,59}$'),
  value      text NOT NULL CHECK (length(value) BETWEEN 1 AND 200),
  updated_by uuid REFERENCES users (id) ON DELETE RESTRICT,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_settings_customer_registration_value CHECK (key <> 'customer_registration' OR value IN ('open', 'closed'))
);
INSERT INTO platform_settings (key, value) VALUES ('customer_registration', 'open');

INSERT INTO permissions (key, description) VALUES
  ('registration.control', 'Open or close new customer registrations (Customer Registration setting)');
INSERT INTO role_permissions (role_key, permission_key) VALUES ('super_admin', 'registration.control');

-- Grants for traced_app: server/sql/production-roles.sql (applied by vm_02 after the migrations).
