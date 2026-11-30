#!/bin/bash
# TRACED VM (Phase 9 Milestone 2, RESTRICTED PILOT ONLY): turns on the consent pack LBM-TRC-CON-001 DRAFT revision
# r1 and the Part C questionnaire for new pilot orders (PILOT_CONSENT_PACK=true; the API refuses it in production).
# Needs migration 0018 on traced_preview (vm_02). Earlier pilot orders keep their legacy consent records. Idempotent;
# restarts the API, waits for health and prints the stored pack revision. Usage (root): vm_35_pilot_consent_pack.sh
set -euo pipefail
. /etc/traced/api.conf
[ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: API is not in preview mode on traced_preview"; exit 1; }
docker exec traced-postgres psql -U postgres -d traced_preview -Atc "select count(*) from schema_migrations where version = '0018_consent_pack.sql'" | grep -qx 1 \
  || { echo "refusing: migration 0018 is not applied to traced_preview (run vm_02 first)"; exit 1; }
if ! grep -q 'PILOT_CONSENT_PACK=true' /usr/local/sbin/traced-api-env; then
  sed -i 's|^    echo "PILOT_BRANCH_DIRECTORY=true"$|    echo "PILOT_BRANCH_DIRECTORY=true"\n    # Owner instruction (30 Nov 2026): consent pack draft r1 + questionnaire; refused in production.\n    echo "PILOT_CONSENT_PACK=true"|' /usr/local/sbin/traced-api-env
fi
grep -q 'PILOT_CONSENT_PACK=true' /usr/local/sbin/traced-api-env || { echo "could not add the switch (PILOT_BRANCH_DIRECTORY line missing? run vm_34 first)"; exit 1; }
systemctl restart traced-api.service
for i in $(seq 1 30); do
  docker exec traced-api node -e "fetch('http://127.0.0.1:8080/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null && { echo "api healthy after ${i}x2s ($(docker inspect traced-api --format '{{.Config.Image}}'))"; break; }
  sleep 2
done
grep -E '^(PILOT_CONSENT_PACK|PILOT_BRANCH_DIRECTORY|PILOT_REPORTS|PILOT_REGISTRATION_PHASE9)=' /run/traced/api.env
docker exec traced-postgres psql -U postgres -d traced_preview -Atc \
  "select 'consent pack revisions: ' || coalesce(string_agg(reference || ' ' || version || ' (' || status || ')', ', '), 'none stored yet (stored on first form load)') from consent_pack_versions; select 'signed pack consents: ' || count(*) from order_consents; select 'questionnaire answer rows: ' || count(*) from questionnaire_answers"
