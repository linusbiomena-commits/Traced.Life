-- Phase 9 Milestone 2 (owner instruction, 30 Nov 2026): customer-facing Wareed branch directory in the
-- restricted pilot. The customer picks a published Wareed branch (`preferred_branch_id`, a directory branch
-- that stays inactive and unauthorised for TRACED); the order itself keeps an operational branch
-- (`branch_id`, in the pilot a synthetic branch) so collection workflows remain testable. Customer views
-- show the preferred branch with a "pilot preview, not an appointment" notice. Additive only.
ALTER TABLE registrations ADD COLUMN preferred_branch_id uuid REFERENCES collection_branches (id) ON DELETE RESTRICT;
CREATE INDEX registrations_preferred_branch_idx ON registrations (preferred_branch_id) WHERE preferred_branch_id IS NOT NULL;
