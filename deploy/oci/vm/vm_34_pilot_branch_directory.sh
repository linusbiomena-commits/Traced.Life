#!/bin/bash
# TRACED VM (Phase 9 Milestone 2, RESTRICTED PILOT ONLY): turns on the customer-facing Wareed branch directory
# preview (PILOT_BRANCH_DIRECTORY=true; the API refuses it in production). The 83 imported Wareed branches stay
# inactive and unauthorised; customer orders are routed to the synthetic test branches. Idempotent; restarts the
# API and waits for health. Usage (root): vm_34_pilot_branch_directory.sh
set -euo pipefail
. /etc/traced/api.conf
[ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: API is not in preview mode on traced_preview"; exit 1; }
if ! grep -q 'PILOT_BRANCH_DIRECTORY=true' /usr/local/sbin/traced-api-env; then
  sed -i 's|^    echo "PILOT_REPORTS=true"$|    echo "PILOT_REPORTS=true"\n    # Owner instruction (30 Nov 2026): Wareed directory preview for customers; refused in production.\n    echo "PILOT_BRANCH_DIRECTORY=true"|' /usr/local/sbin/traced-api-env
fi
grep -q 'PILOT_BRANCH_DIRECTORY=true' /usr/local/sbin/traced-api-env || { echo "could not add the switch (PILOT_REPORTS line missing? run vm_29 first)"; exit 1; }
systemctl restart traced-api.service
for i in $(seq 1 30); do
  docker exec traced-api node -e "fetch('http://127.0.0.1:8080/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null && { echo "api healthy after ${i}x2s ($(docker inspect traced-api --format '{{.Config.Image}}'))"; break; }
  sleep 2
done
grep -E '^(PILOT_BRANCH_DIRECTORY|PILOT_REPORTS|PILOT_REGISTRATION_PHASE9)=' /run/traced/api.env
docker exec traced-postgres psql -U postgres -d traced_preview -Atc \
  "select 'directory branches: ' || count(*) || ', active: ' || count(*) filter (where active) || ', any TRACED flag on: ' || count(*) filter (where traced_collection or traced_dropoff or traced_home) from collection_branches where source_ref is not null"
