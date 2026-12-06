-- Owner decision (6 Dec 2026, revised authentication policy): two-step verification is OPTIONAL for every role.
-- Nobody is forced to enrol an authenticator; email + password sign-in works for all roles. An account that has
-- voluntarily turned two-step verification on must still enter its code at every sign-in (enforced in
-- sessions.ts from users.mfa_enabled_at, not from this flag).
-- ADDITIVE ONLY: flag values change on the roles table; no user, session, secret, custody or audit row is modified.
-- Migration 0027 is left as applied; this migration supersedes its effect.
UPDATE roles SET requires_mfa = false WHERE requires_mfa = true;
