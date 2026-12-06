#!/bin/bash
# TRACED VM: privileged-account review on the PILOT database only (server/src/cli/privileged-accounts.ts).
#   vm_58_privileged_accounts.sh <image-ref> inventory          read-only classification + recommendation
#   vm_58_privileged_accounts.sh <image-ref> deactivate         DRY RUN (default): lists, changes nothing
#   vm_58_privileged_accounts.sh <image-ref> deactivate yes     deactivates ONLY synthetic seed/temporary privileged
#                                                               accounts (reserved test domains). Owner approval first.
#   vm_58_privileged_accounts.sh <image-ref> deactivate dry|yes ops/<list-object>
#       EXACT LIST mode: only the e-mail addresses in the owner-approved list (uploaded privately to
#       traced-db-backups/ops/, never committed). Nothing outside the list is touched.
# Never deletes, never changes roles, never touches a real e-mail domain; refuses production and refuses if no active
# real-domain super admin would remain. Take a vm_22 backup before "deactivate yes".
set -euo pipefail
IMG="$1"; CMD="${2:-inventory}"; CONFIRM="${3:-}"; LIST_OBJ="${4:-}"
[[ "$IMG" =~ ^[0-9a-f]{7,40}$ ]] || { echo "invalid image ref"; exit 2; }
case "$CMD" in inventory|deactivate) ;; *) echo "usage: <image-ref> inventory|deactivate [yes]"; exit 2;; esac
. /etc/traced/api.conf
[ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: API is not in preview mode on traced_preview"; exit 1; }
grep -q '^NODE_ENV=production' /run/traced/api.env && { echo "refusing: production environment"; exit 1; }
docker image inspect "traced-api:$IMG" >/dev/null || { echo "image traced-api:$IMG missing"; exit 1; }
EXTRA=(); MOUNT=()
[ "$CMD" = deactivate ] && [ "$CONFIRM" = yes ] && EXTRA=(--yes)
if [ -n "$LIST_OBJ" ]; then
  [[ "$LIST_OBJ" =~ ^ops/[A-Za-z0-9._-]+$ ]] || { echo "invalid list object"; exit 2; }
  [ "$CMD" = deactivate ] || { echo "a list is only used with deactivate"; exit 2; }
  export OCI_CLI_AUTH=instance_principal
  TMP=$(mktemp -d /var/tmp/traced-list.XXXX); trap 'rm -rf "$TMP"' EXIT
  oci os object get --namespace "$NS" --bucket-name traced-db-backups --name "$LIST_OBJ" --file "$TMP/list.txt" >/dev/null
  chmod 755 "$TMP"; chmod 644 "$TMP/list.txt"
  echo "approved list: $(grep -c . "$TMP/list.txt") line(s), sha256 $(sha256sum "$TMP/list.txt" | cut -c1-16)"
  MOUNT=(-v "$TMP/list.txt:/tmp/approved-list.txt:ro"); EXTRA+=(--only /tmp/approved-list.txt)
fi
docker run --rm --network traced-db --env-file /run/traced/api.env "${MOUNT[@]}" "traced-api:$IMG" \
  node --import tsx server/src/cli/privileged-accounts.ts "$CMD" "${EXTRA[@]}"
