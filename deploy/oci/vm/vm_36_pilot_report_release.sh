#!/bin/bash
# TRACED VM (Phase 9 Milestone 5, RESTRICTED PILOT ONLY): turns on LinusBio MENA report review, physician review, local
# personalisation, authorised release and customer/partner delivery of SYNTHETIC reports (PILOT_REPORT_RELEASE=true; the
# API refuses it in production). Needs migration 0022 on traced_preview (vm_02) and an image that knows the switch
# (vm_23 <commit>). With it on, the laboratory can no longer mark "report available": only an authorised release does.
# Idempotent; restarts the API and waits for health. Usage (root): vm_36_pilot_report_release.sh
set -euo pipefail
. /etc/traced/api.conf
[ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: API is not in preview mode on traced_preview"; exit 1; }
docker exec traced-postgres psql -U postgres -d traced_preview -Atc "select count(*) from schema_migrations where version = '0022_report_review_release.sql'" | grep -qx 1 \
  || { echo "refusing: migration 0022 is not applied to traced_preview (run vm_02 first)"; exit 1; }
grep -q 'PILOT_REPORTS=true' /usr/local/sbin/traced-api-env || { echo "refusing: PILOT_REPORTS is not on (vm_29 first)"; exit 1; }
if ! grep -q 'PILOT_REPORT_RELEASE=true' /usr/local/sbin/traced-api-env; then
  sed -i 's|^    echo "PILOT_REPORTS=true"$|    echo "PILOT_REPORTS=true"\n    # Owner authorisation (30 Nov 2026, Milestone 5): synthetic report review and release; refused in production.\n    echo "PILOT_REPORT_RELEASE=true"|' /usr/local/sbin/traced-api-env
fi
grep -q 'PILOT_REPORT_RELEASE=true' /usr/local/sbin/traced-api-env || { echo "could not add the switch"; exit 1; }
systemctl restart traced-api.service
for i in $(seq 1 30); do
  docker exec traced-api node -e "fetch('http://127.0.0.1:8080/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null && { echo "api healthy after ${i}x2s ($(docker inspect traced-api --format '{{.Config.Image}}'))"; break; }
  sleep 2
done
grep -E '^(PILOT_REPORT_RELEASE|PILOT_REPORTS|PILOT_CONSENT_PACK|PILOT_BRANCH_DIRECTORY|PILOT_REGISTRATION_PHASE9|NODE_ENV)=' /run/traced/api.env
docker exec traced-postgres psql -U postgres -d traced_preview -Atc \
  "select 'report reviews: ' || count(*) from report_reviews; select 'personalised files: ' || count(*) from report_personalised_files; select 'migrations: ' || string_agg(left(version,4), ',' order by version) from schema_migrations"
