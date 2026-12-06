#!/bin/bash
# TRACED VM: set the owner's shared UAT password (stored by the OWNER in OCI Vault as secret
# "traced-uat-shared-password") on the allowlisted synthetic uat-* accounts of the PILOT database only.
# The password never appears in arguments, output or logs: it is read from Vault into a 0600 file in a private
# temp dir, passed to the container as an env file, and deleted. Super admins and inactive accounts are skipped.
# Usage (root): vm_56_uat_shared_password.sh <vault-ocid> <image-ref containing server/src/cli/set-uat-password.ts>
set -euo pipefail
VAULT="$1"; IMG="$2"
[[ "$IMG" =~ ^[0-9a-f]{7,40}$ ]] || { echo "invalid image ref"; exit 2; }
. /etc/traced/api.conf
[ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: API is not in preview mode on traced_preview"; exit 1; }
grep -q '^NODE_ENV=production' /run/traced/api.env && { echo "refusing: production environment"; exit 1; }
docker image inspect "traced-api:$IMG" >/dev/null || { echo "image traced-api:$IMG missing"; exit 1; }
export OCI_CLI_AUTH=instance_principal
TMP=$(mktemp -d /run/traced-uatpw.XXXX); chmod 700 "$TMP"; trap 'rm -rf "$TMP"' EXIT
B64=$(oci secrets secret-bundle get-secret-bundle-by-name --vault-id "$VAULT" --secret-name traced-uat-shared-password \
        --query 'data."secret-bundle-content".content' --raw-output 2>/dev/null) || { echo "secret traced-uat-shared-password not readable (create it in the Vault first)"; exit 1; }
PW=$(printf '%s' "$B64" | base64 -d | tr -d '\r\n')
case "$PW" in *$'\n'*|'') echo "secret is empty"; exit 1;; esac
umask 077; printf 'UAT_SHARED_PASSWORD=%s\n' "$PW" > "$TMP/pw.env"; unset PW B64
docker run --rm --network traced-db --env-file /run/traced/api.env --env-file "$TMP/pw.env" "traced-api:$IMG" \
  node --import tsx server/src/cli/set-uat-password.ts
