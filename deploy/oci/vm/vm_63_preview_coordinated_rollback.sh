#!/bin/bash
# TRACED VM: roll back a vm_62 coordinated deployment on the PILOT. In a maintenance window: stop traced-api, restore
# the per-role two-step flags saved by vm_62 (/root/roles-before-<new>.txt; flag values only, no user/session/audit
# row touched), then start the previous image. The previous image is never started against the new flags.
# Usage (root): vm_63_preview_coordinated_rollback.sh <deployed-ref> <previous-ref>
set -euo pipefail
NEW="$1"; OLD="$2"
[[ "$NEW" =~ ^[0-9a-f]{7,40}$ && "$OLD" =~ ^[0-9a-f]{7,40}$ ]] || { echo "invalid ref"; exit 2; }
. /etc/traced/api.conf
[ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: not the pilot"; exit 1; }
SNAP="/root/roles-before-$NEW.txt"; [ -s "$SNAP" ] || { echo "no saved role flags ($SNAP); restore the backup with vm_41 instead"; exit 1; }
docker image inspect "traced-api:$OLD" >/dev/null
systemctl stop traced-api.service
ON=$(awk -F'|' '$2=="t"{printf "%s'"'"'%s'"'"'", (n++?",":""), $1}' "$SNAP")
docker exec traced-postgres psql -q -v ON_ERROR_STOP=1 -U postgres -d traced_preview -c "UPDATE roles SET requires_mfa = (key IN (${ON:-''}))"
echo "role flags restored: $(docker exec traced-postgres psql -tA -U postgres -d traced_preview -c 'SELECT count(*) FROM roles WHERE requires_mfa')"
sed -i "s/^REF=.*/REF=$OLD/" /etc/traced/api.conf
systemctl start traced-api.service
for i in $(seq 1 45); do
  docker exec traced-api node -e "fetch('http://127.0.0.1:8080/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null && { echo "healthy: $(docker inspect traced-api --format '{{.Config.Image}}')"; exit 0; }
  sleep 2
done
echo "NOT healthy"; exit 1
