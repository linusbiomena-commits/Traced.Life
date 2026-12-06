#!/bin/bash
# TRACED VM: deactivation of NON-privileged synthetic test accounts on the PILOT database only
# (server/src/cli/synthetic-accounts.ts). EXACT LIST mode only:
#   vm_66_synthetic_accounts.sh <image-ref> dry ops/<list-object>    DRY RUN: lists, changes nothing
#   vm_66_synthetic_accounts.sh <image-ref> yes ops/<list-object>    deactivates the eligible listed accounts
# The owner-approved list is uploaded privately to traced-db-backups/ops/ (never committed). Refused or skipped,
# never changed: real e-mail domains, privileged accounts, fixed UAT accounts, the reserved-kit customer, inactive
# accounts. Nothing is deleted; registrations, orders, kits, samples, reports, custody and audit records stay.
# Take a vm_22 backup (and vm_41 restore check) before "yes". The API keeps running on its current image.
set -euo pipefail
IMG="$1"; CONFIRM="${2:-dry}"; LIST_OBJ="${3:-}"
[[ "$IMG" =~ ^[0-9a-f]{7,40}$ ]] || { echo "invalid image ref"; exit 2; }
case "$CONFIRM" in dry|yes) ;; *) echo "usage: <image-ref> dry|yes ops/<list-object>"; exit 2;; esac
[[ "$LIST_OBJ" =~ ^ops/[A-Za-z0-9._-]+$ ]] || { echo "invalid or missing list object"; exit 2; }
. /etc/traced/api.conf
[ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: API is not in preview mode on traced_preview"; exit 1; }
grep -q '^NODE_ENV=production' /run/traced/api.env && { echo "refusing: production environment"; exit 1; }
docker image inspect "traced-api:$IMG" >/dev/null || { echo "image traced-api:$IMG missing"; exit 1; }
export OCI_CLI_AUTH=instance_principal
TMP=$(mktemp -d /var/tmp/traced-list.XXXX); trap 'rm -rf "$TMP"' EXIT
oci os object get --namespace "$NS" --bucket-name traced-db-backups --name "$LIST_OBJ" --file "$TMP/list.txt" >/dev/null
chmod 755 "$TMP"; chmod 644 "$TMP/list.txt"
echo "approved list: $(grep -c . "$TMP/list.txt") line(s), sha256 $(sha256sum "$TMP/list.txt" | cut -c1-16)"
EXTRA=(--only /tmp/approved-list.txt); [ "$CONFIRM" = yes ] && EXTRA+=(--yes)
docker run --rm --network traced-db --env-file /run/traced/api.env -v "$TMP/list.txt:/tmp/approved-list.txt:ro" "traced-api:$IMG" \
  node --import tsx server/src/cli/synthetic-accounts.ts deactivate "${EXTRA[@]}"
echo "== active non-privileged accounts after the run, by e-mail class"
docker exec traced-postgres psql -U postgres -d traced_preview -At -F ' | ' -c "SET default_transaction_read_only = on;" -c "
  SELECT CASE WHEN u.email ~ '^uat-' THEN 'uat' WHEN u.email ~ '-[0-9]{8}@preview\.tracedmena\.test\$' THEN 'journey'
              WHEN u.email ~ '\.(test|example|invalid|localhost)\$' THEN 'other_test_domain' ELSE 'other' END, u.status, count(*)
    FROM users u WHERE u.id NOT IN (SELECT user_id FROM user_roles WHERE role_key IN ('super_admin','admin','auditor'))
   GROUP BY 1,2 ORDER BY 1,2" | grep -v '^SET$'
