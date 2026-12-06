-- Owner decision (6 Dec 2026): accounts WITHOUT two-step verification confirm their password before a sensitive
-- action (report release, report review revocation, laboratory report revocation, personal-data export, resetting
-- another person's two-step verification). The confirmation is stamped on the current session, is valid for at most
-- five minutes and is consumed by one sensitive action. Accounts WITH two-step keep the fresh authenticator code.
-- ADDITIVE ONLY: one nullable column; no existing row changes.
ALTER TABLE sessions ADD COLUMN reauth_at timestamptz;
