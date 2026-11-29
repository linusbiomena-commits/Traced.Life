#!/bin/bash
# TRACED VM: encrypted backup of the PILOT database traced_preview before a pilot change (the nightly
# timer backs up only the production database traced). Same encryption as traced-backup (gpg AES-256,
# passphrase from Vault), uploaded to traced-db-backups under db/preview/ (35-day lifecycle), no overwrite.
# Also prints the migration list of BOTH databases, so before/after can be compared. Writes nothing to the databases.
# Usage (root): vm_22_preview_backup.sh
set -euo pipefail
. /etc/traced/backup.env
. /etc/traced/api.conf
export OCI_CLI_AUTH=instance_principal
echo "API: MODE=$MODE DB=$DB REF=$REF"
for d in traced traced_preview; do
  echo "== migrations in $d: $(docker exec traced-postgres psql -U postgres -d "$d" -At -c "select string_agg(left(version,4), ',' order by version) from schema_migrations")"
done
STAMP=$(date -u +%Y%m%dT%H%M%SZ); OBJ="db/preview/traced_preview-$STAMP.dump.gpg"
TMP=$(mktemp -d /var/tmp/traced-preview-backup.XXXX); trap 'rm -rf "$TMP"' EXIT
docker exec traced-postgres pg_dump -U postgres -d traced_preview -Fc -Z 6 > "$TMP/db.dump"
oci secrets secret-bundle get-secret-bundle-by-name --vault-id "$VAULT" --secret-name traced-backup-passphrase \
  --query 'data."secret-bundle-content".content' --raw-output | base64 -d > "$TMP/.p"
gpg --batch --yes --pinentry-mode loopback --passphrase-file "$TMP/.p" --symmetric --cipher-algo AES256 -o "$TMP/db.dump.gpg" "$TMP/db.dump"
shred -u "$TMP/.p"
SHA=$(sha256sum "$TMP/db.dump.gpg" | cut -d' ' -f1)
oci os object put --namespace "$NS" --bucket-name "$BUCKET" --name "$OBJ" --file "$TMP/db.dump.gpg" \
  --metadata "{\"sha256\":\"$SHA\"}" --no-overwrite >/dev/null
# Prove the dump is restorable: list its table of contents (no restore into a live database).
echo "dump entries: $(docker exec -i traced-postgres pg_restore --list < "$TMP/db.dump" | grep -c 'TABLE DATA')"
echo "uploaded $OBJ sha256=$SHA size=$(stat -c %s "$TMP/db.dump.gpg")"
