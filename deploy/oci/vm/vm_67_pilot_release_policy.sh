#!/bin/bash
# TRACED VM (RESTRICTED PILOT ONLY): sets the report release policy of the preview API.
#   synthetic_single_reviewer  one LinusBio MENA reviewer may approve QA and release a report ONLY when every record-level
#                              condition holds (customer on a reserved test domain, identity checked with the synthetic
#                              simulation method, first laboratory version); otherwise two people (fails safe).
#   two_person                 the QA approver never releases the same report (default).
# The API refuses anything but two_person in production. Needs migration 0032 on traced_preview (vm_02) and an image that
# knows the switch (vm_23 <commit>). Idempotent; restarts the API and waits for health.
# Usage (root): vm_67_pilot_release_policy.sh synthetic_single_reviewer|two_person
set -euo pipefail
POLICY="${1:-}"
case "$POLICY" in synthetic_single_reviewer|two_person) ;; *) echo "usage: $0 synthetic_single_reviewer|two_person"; exit 2 ;; esac
. /etc/traced/api.conf
[ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: API is not in preview mode on traced_preview"; exit 1; }
docker exec traced-postgres psql -U postgres -d traced_preview -Atc "select count(*) from schema_migrations where version = '0032_report_workflow_v2.sql'" | grep -qx 1 \
  || { echo "refusing: migration 0032 is not applied to traced_preview (run vm_02 first)"; exit 1; }
grep -q 'PILOT_REPORT_RELEASE=true' /usr/local/sbin/traced-api-env || { echo "refusing: PILOT_REPORT_RELEASE is not on (vm_36 first)"; exit 1; }
sed -i '/^    echo "PILOT_RELEASE_POLICY=/d; /^    # Owner instruction (7 Dec 2026): release policy of the synthetic pilot/d' /usr/local/sbin/traced-api-env
sed -i "s|^    echo \"PILOT_REPORT_RELEASE=true\"\$|    echo \"PILOT_REPORT_RELEASE=true\"\n    # Owner instruction (7 Dec 2026): release policy of the synthetic pilot; refused in production.\n    echo \"PILOT_RELEASE_POLICY=${POLICY}\"|" /usr/local/sbin/traced-api-env
grep -q "PILOT_RELEASE_POLICY=${POLICY}" /usr/local/sbin/traced-api-env || { echo "could not set the policy"; exit 1; }
systemctl restart traced-api.service
for i in $(seq 1 30); do
  docker exec traced-api node -e "fetch('http://127.0.0.1:8080/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null && { echo "api healthy after ${i}x2s ($(docker inspect traced-api --format '{{.Config.Image}}'))"; break; }
  sleep 2
done
grep -E '^(PILOT_RELEASE_POLICY|PILOT_REPORT_RELEASE|PILOT_REPORTS|NODE_ENV)=' /run/traced/api.env
