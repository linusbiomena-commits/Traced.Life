#!/bin/bash
# TRACED VM: privileged-account review on the PILOT database only (server/src/cli/privileged-accounts.ts).
#   vm_58_privileged_accounts.sh <image-ref> inventory          read-only classification + recommendation
#   vm_58_privileged_accounts.sh <image-ref> deactivate         DRY RUN (default): lists, changes nothing
#   vm_58_privileged_accounts.sh <image-ref> deactivate yes     deactivates ONLY synthetic seed/temporary privileged
#                                                               accounts (reserved test domains). Owner approval first.
# Never deletes, never changes roles, never touches a real e-mail domain; refuses production and refuses if no active
# real-domain super admin would remain. Take a vm_22 backup before "deactivate yes".
set -euo pipefail
IMG="$1"; CMD="${2:-inventory}"; CONFIRM="${3:-}"
[[ "$IMG" =~ ^[0-9a-f]{7,40}$ ]] || { echo "invalid image ref"; exit 2; }
case "$CMD" in inventory|deactivate) ;; *) echo "usage: <image-ref> inventory|deactivate [yes]"; exit 2;; esac
. /etc/traced/api.conf
[ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: API is not in preview mode on traced_preview"; exit 1; }
grep -q '^NODE_ENV=production' /run/traced/api.env && { echo "refusing: production environment"; exit 1; }
docker image inspect "traced-api:$IMG" >/dev/null || { echo "image traced-api:$IMG missing"; exit 1; }
EXTRA=()
[ "$CMD" = deactivate ] && [ "$CONFIRM" = yes ] && EXTRA=(--yes)
docker run --rm --network traced-db --env-file /run/traced/api.env "traced-api:$IMG" \
  node --import tsx server/src/cli/privileged-accounts.ts "$CMD" "${EXTRA[@]}"
