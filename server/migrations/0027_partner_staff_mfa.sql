-- Owner instruction (6 Dec 2026, security hardening): two-step verification becomes mandatory for
-- Partner Staff too (collection_staff, home_visit_coordinator). Every other staff-side role already requires it.
-- The server gate (requirePermission → assertMfa) then refuses every protected operation until the account has
-- enrolled an authenticator and verified it in the current session. Customers are unchanged.
-- ADDITIVE ONLY: two flag values change on the roles table; no user, session, custody or audit row is modified.
UPDATE roles SET requires_mfa = true WHERE key IN ('collection_staff', 'home_visit_coordinator');
