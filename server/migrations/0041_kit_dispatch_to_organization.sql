-- 0041 (owner instruction, 8 Dec 2026): kits allocated to "Wareed – All Branches" are DISPATCHED to the organisation as a
-- whole, without choosing a branch ("no need to specify the branches"). Such a kit stays in the organisation's pool
-- (partner_id set, branch_id NULL) while dispatched and received, and may be used at any active, TRACED-authorised branch
-- of that organisation; it takes the branch where it is linked to an order. Additive: one NOT NULL is relaxed; no row
-- changes. A dispatch to one branch is recorded exactly as before.
ALTER TABLE kit_dispatches ALTER COLUMN branch_id DROP NOT NULL;
