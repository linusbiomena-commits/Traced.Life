-- QR e-mail outcomes: a QR e-mail whose QR code is no longer active when the sender processes it (the code was
-- already used at a collection, or replaced/revoked) is closed as 'skipped' with a reason, not counted as a delivery
-- failure. Genuine provider failures stay 'failed'. ADDITIVE ONLY: one status value and one nullable column;
-- existing rows (including historical failures) are not modified.
ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_status_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_status_check CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'skipped'));
ALTER TABLE email_outbox ADD COLUMN skip_reason text CHECK (skip_reason IS NULL OR length(skip_reason) <= 100);
