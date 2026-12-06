#!/bin/bash
# TRACED VM: COORDINATED pilot deployment for a release whose migrations change who must pass a second sign-in step
# (migration 0028: two-step optional for every role; enrolled accounts always verify). The previous image reads the
# per-role flag, so it must never serve requests against the migrated database. Sequence:
#   1. build the new image while the current API keeps serving (no database change);
#   2. protected maintenance: stop traced-api (the pilot gate stays in front; the API answers nothing);
#   3. apply migrations with the NEW image (vm_02_migrate.sh, build is a cache hit) on traced_preview only;
#   4. switch REF to the new image and start it (vm_23 logic), wait for health.
# If step 3 fails, the database is checked: if the release migration is NOT applied, the previous image is started
# again (safe); if it IS applied, the API stays stopped and the new image is tried; never the old image.
# Rollback after success: vm_63_preview_coordinated_rollback.sh <new> <previous> (restores the saved role flags in a
# maintenance window, then starts the previous image), or restore the pre-deployment backup (vm_41).
# Usage (root): vm_62_preview_coordinated_deploy.sh <vault-ocid> <git-commit> <guard-migration-name>
#   e.g. vm_62_preview_coordinated_deploy.sh <vault> a157623 0028_optional_two_step.sql
set -uo pipefail
VAULT="$1"; NEW="$2"; GUARD="$3"
[[ "$NEW" =~ ^[0-9a-f]{7,40}$ ]] || { echo "invalid ref"; exit 2; }
[[ "$GUARD" =~ ^[0-9]{4}_[a-z0-9_]+\.sql$ ]] || { echo "invalid guard migration"; exit 2; }
. /etc/traced/api.conf
[ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: API is not in preview mode on traced_preview"; exit 1; }
grep -q '^NODE_ENV=production' /run/traced/api.env && { echo "refusing: production environment"; exit 1; }
OLD="$REF"
applied() { docker exec traced-postgres psql -tA -U postgres -d traced_preview -c "SELECT count(*) FROM schema_migrations WHERE version = '$1'" 2>/dev/null | tr -d ' '; }
health() {
  for i in $(seq 1 45); do
    docker exec traced-api node -e "fetch('http://127.0.0.1:8080/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null && { echo "healthy after ${i}x2s: $(docker inspect traced-api --format '{{.Config.Image}}')"; return 0; }
    sleep 2
  done
  return 1
}
start_ref() { sed -i "s/^REF=.*/REF=$1/" /etc/traced/api.conf; systemctl start traced-api.service; health; }

echo "previous REF=$OLD; guard $GUARD applied before: $(applied "$GUARD")"
[ "$(applied "$GUARD")" = 0 ] || { echo "refusing: $GUARD is already applied (nothing to coordinate)"; exit 1; }

echo "== 1. build traced-api:$NEW (API still serving)"
cd /opt/traced/app && git fetch --quiet origin && git -c advice.detachedHead=false checkout --quiet --detach "$NEW" \
  && docker build -q -f docs/deploy/Dockerfile.example -t "traced-api:$NEW" . >/dev/null || { echo "build failed; nothing changed"; exit 1; }
git -C /opt/traced/app ls-tree --name-only HEAD server/migrations/ | grep -q "/$GUARD$" || { echo "refusing: $GUARD is not in $NEW"; exit 1; }
# vmrun stages one script; take the migration step from the same commit being deployed.
cp /opt/traced/app/deploy/oci/vm/vm_02_migrate.sh /root/vm_02_migrate.coordinated.sh

# Snapshot of the per-role flag, so a rollback can restore it exactly (vm_63_preview_coordinated_rollback.sh).
docker exec traced-postgres psql -tA -F'|' -U postgres -d traced_preview -c "SELECT key, requires_mfa FROM roles ORDER BY key" > "/root/roles-before-$NEW.txt"
echo "role flags saved: /root/roles-before-$NEW.txt ($(grep -c '|t$' "/root/roles-before-$NEW.txt") role(s) with the flag on)"

echo "== 2. maintenance: stopping traced-api at $(date -u +%H:%M:%SZ)"
systemctl stop traced-api.service
T0=$(date +%s)

echo "== 3. migrations with traced-api:$NEW"
if ! bash /root/vm_02_migrate.coordinated.sh "$VAULT" "$NEW" traced_preview; then
  if [ "$(applied "$GUARD")" = 0 ]; then
    echo "migration FAILED before $GUARD; restarting previous image $OLD (safe)"; start_ref "$OLD"; exit 1
  fi
  echo "migration step FAILED after $GUARD was applied; trying the new image (the old image is NOT started)"
fi
[ "$(applied "$GUARD")" = 1 ] || { echo "guard not applied; restarting previous image $OLD"; start_ref "$OLD"; exit 1; }

echo "== 4. start traced-api:$NEW"
if start_ref "$NEW"; then
  echo "maintenance window: $(( $(date +%s) - T0 ))s; rollback needs the role-flag restore or the backup (see header)"
  grep -E '^(MODE|DB|REF)=' /etc/traced/api.conf; exit 0
fi
systemctl stop traced-api.service
echo "NEW IMAGE NOT HEALTHY: API left STOPPED (old image unsafe after $GUARD). Restore the backup with vm_41 or fix forward."
docker logs --tail 20 traced-api 2>&1 | grep -v -i secret; exit 1
