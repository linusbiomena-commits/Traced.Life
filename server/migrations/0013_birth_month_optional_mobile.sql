-- Phase 9 Stage B (owner request, 29 Nov 2026): birth MONTH + YEAR without a day, and an optional mobile number.
-- Additive. Existing rows keep their full date of birth (dob_precision = 'day') and their mobile number.
-- New behaviour is used only when the API runs with PILOT_REGISTRATION_PHASE9=true, which production refuses until
-- the approved consent pack (LBM-TRC-CON-001, conflicts K1/K2) and the laboratory accept month/year and optional mobile.
-- A month-precision record never invents a day: date_of_birth stays NULL and only birth_year/birth_month are stored.

ALTER TABLE patients
  ADD COLUMN dob_precision text NOT NULL DEFAULT 'day' CHECK (dob_precision IN ('day', 'month')),
  ADD COLUMN birth_year smallint CHECK (birth_year IS NULL OR birth_year BETWEEN 1900 AND 2200),
  ADD COLUMN birth_month smallint CHECK (birth_month IS NULL OR birth_month BETWEEN 1 AND 12),
  ALTER COLUMN date_of_birth DROP NOT NULL;

ALTER TABLE patients ADD CONSTRAINT patients_birth_precision CHECK (
  (dob_precision = 'day' AND date_of_birth IS NOT NULL AND birth_year IS NULL AND birth_month IS NULL)
  OR (dob_precision = 'month' AND date_of_birth IS NULL AND birth_year IS NOT NULL AND birth_month IS NOT NULL)
);

-- One text form for every reader: 'YYYY-MM-DD' (day precision) or 'YYYY-MM' (month precision).
CREATE FUNCTION patient_birth_text(dob date, y smallint, m smallint, prec text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN prec = 'month' THEN lpad(y::text, 4, '0') || '-' || lpad(m::text, 2, '0')
              ELSE to_char(dob, 'YYYY-MM-DD') END
$$;

-- Optional mobile number on a registration (still validated as a Saudi mobile when present).
ALTER TABLE registrations ALTER COLUMN contact_phone DROP NOT NULL;
