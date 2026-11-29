#!/bin/bash
# TRACED VM: switch the PILOT API to another already-built image (deploy or roll back). Preview mode only.
# Changes only REF in /etc/traced/api.conf, restarts traced-api, waits for health. AUTO_MIGRATE=false, so the
# restart never migrates any database.
# Usage (root): vm_23_preview_set_ref.sh <image-ref>      e.g. e035127 (deploy) or 15fb0fe (rollback)
set -euo pipefail
NEW="$1"
[[ "$NEW" =~ ^[0-9a-f]{7,40}$ ]] || { echo "invalid ref"; exit 2; }
. /etc/traced/api.conf
[ "$MODE" = preview ] || { echo "refusing: API is not in preview mode"; exit 1; }
docker image inspect "traced-api:$NEW" >/dev/null || { echo "image traced-api:$NEW missing (build it with vm_02_migrate.sh)"; exit 1; }
echo "previous REF=$REF (rollback: vm_23_preview_set_ref.sh $REF)"
sed -i "s/^REF=.*/REF=$NEW/" /etc/traced/api.conf
systemctl restart traced-api.service
for i in $(seq 1 30); do
  if docker exec traced-api node -e "fetch('http://127.0.0.1:8080/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then
    echo "healthy after ${i}x2s; running image: $(docker inspect traced-api --format '{{.Config.Image}}')"
    grep -E '^(MODE|DB|REF)=' /etc/traced/api.conf
    exit 0
  fi
  sleep 2
done
echo "NOT healthy: roll back with vm_23_preview_set_ref.sh <previous>"; docker logs --tail 20 traced-api 2>&1 | grep -v -i secret; exit 1
