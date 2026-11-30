#!/bin/bash
# TRACED VM (Phase 9 Package 2A, PILOT ONLY): imports Wareed's published branch directory into traced_preview.
# Every branch is added INACTIVE with all TRACED authorisation flags OFF (owner rule I6); existing branches are
# never changed; re-running adds nothing. The CSV is uploaded beforehand to traced-db-backups/ops/ from the
# admin PC (it is public directory data, no personal data). Prints counts only.
# Usage (root): vm_32_import_partner_branches.sh [--dry-run|--import]
set -euo pipefail
MODE_ARG="${1:---dry-run}"
case "$MODE_ARG" in --dry-run|--import) ;; *) echo "usage: vm_32_import_partner_branches.sh [--dry-run|--import]"; exit 2;; esac
. /etc/traced/api.conf
. /etc/traced/backup.env
[ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: API is not in preview mode on traced_preview"; exit 1; }
export OCI_CLI_AUTH=instance_principal
TMP=$(mktemp -d /var/tmp/traced-branches.XXXX); trap 'rm -rf "$TMP"' EXIT
oci os object get --namespace "$NS" --bucket-name "$BUCKET" --name ops/wareed-branch-directory.csv --file "$TMP/branches.csv" >/dev/null
chmod 644 "$TMP/branches.csv"
echo "csv rows (incl. header): $(wc -l < "$TMP/branches.csv")"
docker run --rm --network traced-db --env-file /run/traced/api.env -v "$TMP/branches.csv:/data/branches.csv:ro" "traced-api:$REF" \
  node --import tsx server/src/cli/import-partner-branches.ts --partner WAREED --file /data/branches.csv "$MODE_ARG"
docker exec traced-postgres psql -U postgres -d traced_preview -Atc \
  "select 'branches with source_ref: ' || count(*) || ', active: ' || count(*) filter (where active) || ', any TRACED flag on: ' || count(*) filter (where traced_collection or traced_dropoff or traced_home) from collection_branches where source_ref is not null"
