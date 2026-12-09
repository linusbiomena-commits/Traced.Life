-- 0042 (owner approval, 9 Dec 2026: docs/reports/production-report-storage-proposal-2026-12-09.md): production laboratory
-- and personalised report files are stored in the private Oracle Object Storage bucket traced-production-reports (Riyadh).
-- Additive: the storage driver may now also be 'oci_object_storage'. Existing rows ('pilot_local') and the immutability
-- triggers are unchanged; no data changes.
ALTER TABLE report_files DROP CONSTRAINT report_files_storage_driver_check;
ALTER TABLE report_files ADD CONSTRAINT report_files_storage_driver_check
  CHECK (storage_driver IN ('pilot_local', 'oci_object_storage'));

ALTER TABLE report_personalised_files DROP CONSTRAINT report_personalised_files_storage_driver_check;
ALTER TABLE report_personalised_files ADD CONSTRAINT report_personalised_files_storage_driver_check
  CHECK (storage_driver IN ('pilot_local', 'oci_object_storage'));
