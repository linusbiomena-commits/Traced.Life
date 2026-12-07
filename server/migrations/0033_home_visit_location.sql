-- 0033 (owner decisions, 7 Dec 2026). Additive only: (1) home location for a Wareed home visit; (2) the order consent may be
-- confirmed by the signed-in account (declaration + each consent ticked) instead of a typed name.
-- One row per home-visit order, written in the same transaction as the order. The location (device pin and/or map
-- link, optional address / directions) is application-encrypted (AES-256-GCM, context "home_visit_locations:<order>")
-- and is shown only to LinusBio MENA staff with full registration access and to staff of the order's branch who
-- arrange or carry out home visits. Never sent to the laboratory, never in e-mails or exports.

CREATE TABLE home_visit_locations (
  registration_id uuid PRIMARY KEY REFERENCES registrations(id),
  source          text NOT NULL CHECK (source IN ('device', 'map_link')),
  location_enc    text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE home_visit_locations IS 'Encrypted home location for Wareed home-visit orders (device pin or map link, optional directions).';

-- (2) Consent confirmation without a typed name: the signed-in account holder confirms the declaration and each
-- consent; the record keeps the name entered in the order form, the method, time, IP, user agent and evidence hash.
ALTER TABLE order_consents DROP CONSTRAINT order_consents_signature_method_check;
ALTER TABLE order_consents ADD CONSTRAINT order_consents_signature_method_check CHECK (signature_method IN ('typed_name', 'account_confirmation'));
