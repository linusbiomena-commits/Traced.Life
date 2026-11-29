#!/bin/bash
# TRACED VM (Phase 9 Package 1, PILOT ONLY): backup + restore test of the encrypted pilot report store.
# The files are already AES-256-GCM encrypted per report; the archive is uploaded to the EXISTING bucket
# traced-db-backups under reports/preview/ (35-day lifecycle, --no-overwrite), then downloaded again into a
# temporary folder and verified against the database: every report row must have its file, decrypt and match
# its SHA-256. No new cloud resource, no IAM change. Prints counts and object names only.
# Usage (root): vm_30_report_store_backup.sh
set -euo pipefail
. /etc/traced/api.conf
. /etc/traced/backup.env
[ "$MODE" = preview ] || { echo "refusing: API is not in preview mode"; exit 1; }
export OCI_CLI_AUTH=instance_principal
SRC=/var/lib/traced/reports
[ -d "$SRC/files" ] || { echo "no report store yet"; exit 1; }
STAMP=$(date -u +%Y%m%dT%H%M%SZ); OBJ="reports/preview/report-store-$STAMP.tar"
TMP=$(mktemp -d /var/tmp/traced-report-backup.XXXX); trap 'rm -rf "$TMP"' EXIT
tar -C "$SRC" -cf "$TMP/store.tar" files
SHA=$(sha256sum "$TMP/store.tar" | cut -d' ' -f1)
echo "files in store: $(find "$SRC/files" -type f -name '*.trc' | wc -l), archive $(du -h "$TMP/store.tar" | cut -f1)"
oci os object put --namespace "$NS" --bucket-name "$BUCKET" --name "$OBJ" --file "$TMP/store.tar" --metadata "{\"sha256\":\"$SHA\"}" --no-overwrite >/dev/null
echo "uploaded $OBJ sha256=$SHA"

# Restore test: fetch it back, check the checksum, unpack, and verify every report against the database.
mkdir -p "$TMP/restore"
oci os object get --namespace "$NS" --bucket-name "$BUCKET" --name "$OBJ" --file "$TMP/restored.tar" >/dev/null
[ "$(sha256sum "$TMP/restored.tar" | cut -d' ' -f1)" = "$SHA" ] || { echo "RESTORE FAILED: checksum differs"; exit 1; }
tar -C "$TMP/restore" -xf "$TMP/restored.tar"
chown -R 1000:1000 "$TMP/restore"
docker run --rm --network traced-db --env-file /run/traced/api.env -v "$TMP/restore:/restore:ro" "traced-api:$REF" \
  node --import tsx server/src/cli/verify-report-store.ts --dir /restore
echo "restore test passed"
