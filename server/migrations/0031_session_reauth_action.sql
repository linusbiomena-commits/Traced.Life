-- Owner decision (6 Dec 2026, restricted pilot): a password confirmation for a sensitive action covers ONE named
-- action. The confirmation records which action it was given for; the server accepts it only for that action.
-- Additive: one nullable column; older images ignore it.
ALTER TABLE sessions ADD COLUMN reauth_action text;
