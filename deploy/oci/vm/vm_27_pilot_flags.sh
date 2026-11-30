#!/bin/bash
# TRACED VM: read-only. Shows the API mode and the non-secret pilot switches (true/false values only) plus the
# migration list of both databases. Never prints secrets.
set -uo pipefail
. /etc/traced/api.conf
echo "MODE=$MODE DB=$DB REF=$REF running=$(docker inspect traced-api --format '{{.Config.Image}}')"
grep -E '^(NODE_ENV|PILOT_MFA_OPTIONAL|PILOT_REGISTRATION_PHASE9|DEV_IDENTITY_VERIFICATION|CUSTOMER_STATUS_EMAILS|AUTO_MIGRATE|MAIL_CAPTURE_DOMAINS|PILOT_REPORTS|PILOT_REPORT_RELEASE|PILOT_CONSENT_PACK|PILOT_BRANCH_DIRECTORY)=' /run/traced/api.env
for d in traced traced_preview; do echo "$d: $(docker exec traced-postgres psql -U postgres -d "$d" -At -c "select string_agg(left(version,4), ',' order by version) from schema_migrations")"; done
