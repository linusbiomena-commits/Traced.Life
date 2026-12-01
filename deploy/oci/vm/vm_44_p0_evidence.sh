#!/bin/bash
# TRACED VM: READ-ONLY evidence for the P0 registration incident (PATIENT_LOCKED). Pilot only. Prints COUNTS and
# shapes only: no emails, names or dates. Non-synthetic accounts = customer accounts outside @preview.tracedmena.test.
set -euo pipefail
. /etc/traced/api.conf; [ "$MODE" = preview ] || { echo "refusing: not preview"; exit 1; }
q() { docker exec traced-postgres psql -U postgres -d traced_preview -At -F ' | ' -c "$1"; }
echo "== API log lines mentioning PATIENT_LOCKED / PATIENT_DETAILS_DIFFER (container lifetime only): $(docker logs traced-api 2>&1 | grep -cE 'PATIENT_LOCKED|PATIENT_DETAILS_DIFFER' || true)"
echo "== non-synthetic customer accounts: $(q "select count(*) from users u join user_roles r on r.user_id = u.id and r.role_key = 'customer' where u.email not like '%@preview.tracedmena.test' and u.email not like '%@example.com'")"
echo "== their SELF patients: dob_precision | has a sample collected | orders"
q "select p.dob_precision, exists (select 1 from samples s join registrations r2 on r2.id = s.registration_id where r2.patient_id = p.id) as collected, (select count(*) from registrations r3 where r3.patient_id = p.id)
     from patients p join users u on u.id = p.account_user_id
    where p.relationship = 'self' and u.email not like '%@preview.tracedmena.test' and u.email not like '%@example.com'"
echo "== P0 trigger shape (self patient stored with a FULL date + an earlier collected sample; the month/year form then looked like a change): $(q "select count(*) from patients p join users u on u.id = p.account_user_id
    where p.relationship = 'self' and p.dob_precision = 'day' and u.email not like '%@preview.tracedmena.test' and u.email not like '%@example.com'
      and exists (select 1 from samples s join registrations r2 on r2.id = s.registration_id where r2.patient_id = p.id)")"
