-- 7 Dec 2026 (production preparation, additive): each database records which environment it belongs to,
-- set once by an operator (deploy/oci/vm/vm_70_mark_db_environment.sh) and never changed or removed.
--   * A production server (NODE_ENV=production) refuses to start unless its database is marked 'production',
--     so it can never keep writing real records into the pilot database traced_preview.
--   * A pilot or development server, development seeding and the synthetic-account tools refuse a database
--     marked 'production', so test scripts can never create synthetic records in production.
-- Unmarked databases (local development, automated tests) behave exactly as before.
CREATE TABLE deployment_environment (
  id          boolean PRIMARY KEY DEFAULT true CHECK (id),
  environment text NOT NULL CHECK (environment IN ('pilot', 'production')),
  marked_at   timestamptz NOT NULL DEFAULT now(),
  marked_by   text NOT NULL CHECK (length(marked_by) BETWEEN 1 AND 100)
);

CREATE FUNCTION deployment_environment_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'DEPLOYMENT_ENVIRONMENT_FROZEN: the environment marker of a database is permanent' USING ERRCODE = 'TRX20';
END $$;
CREATE TRIGGER deployment_environment_frozen BEFORE UPDATE OR DELETE ON deployment_environment
  FOR EACH ROW EXECUTE FUNCTION deployment_environment_frozen();
CREATE TRIGGER deployment_environment_no_truncate BEFORE TRUNCATE ON deployment_environment
  FOR EACH STATEMENT EXECUTE FUNCTION deployment_environment_frozen();
