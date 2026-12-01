#!/bin/bash
# TRACED VM: ROLLBACK PREPARATION for migration 0024 (five identifiers). Restores an encrypted PILOT backup
# (db/preview/traced_preview-<stamp>.dump.gpg, made by vm_22) into a NEW database. It never overwrites or drops an
# existing database (operations runbook: "restore only into a NEW database"), never touches production `traced`, and
# does not switch the API. Pointing the API at the restored database is a separate, owner-approved step.
# Usage (root): vm_41_preview_restore_new.sh <backup-object-name> <new-db-name: traced_preview_r_[a-z0-9_]+>
set -euo pipefail
OBJ="$1"; NEWDB="$2"
. /etc/traced/backup.env
. /etc/traced/api.conf
export OCI_CLI_AUTH=instance_principal
[ "$MODE" = preview ] || { echo "refusing: not preview"; exit 1; }
case "$OBJ" in db/preview/traced_preview-*.dump.gpg) ;; *) echo "refusing: pilot backups only (db/preview/traced_preview-*.dump.gpg)"; exit 2;; esac
[[ "$NEWDB" =~ ^traced_preview_r_[a-z0-9_]{1,40}$ ]] || { echo "refusing: the new database name must match traced_preview_r_[a-z0-9_]+"; exit 2; }
exists=$(docker exec traced-postgres psql -U postgres -Atc "select count(*) from pg_database where datname = '$NEWDB'")
[ "$exists" = 0 ] || { echo "refusing: $NEWDB already exists (never overwritten)"; exit 3; }
TMP=$(mktemp -d /var/tmp/traced-preview-restore.XXXX); trap 'rm -rf "$TMP"' EXIT
oci os object get --namespace "$NS" --bucket-name "$BUCKET" --name "$OBJ" --file "$TMP/db.dump.gpg" >/dev/null
echo "downloaded $OBJ sha256=$(sha256sum "$TMP/db.dump.gpg" | cut -d' ' -f1)"
oci secrets secret-bundle get-secret-bundle-by-name --vault-id "$VAULT" --secret-name traced-backup-passphrase \
  --query 'data."secret-bundle-content".content' --raw-output | base64 -d > "$TMP/.p"
gpg --batch --yes --pinentry-mode loopback --passphrase-file "$TMP/.p" -d -o "$TMP/db.dump" "$TMP/db.dump.gpg" 2>/dev/null
shred -u "$TMP/.p"
docker exec traced-postgres psql -U postgres -c "CREATE DATABASE $NEWDB OWNER traced_migrator" >/dev/null
docker exec -i traced-postgres pg_restore -U postgres -d "$NEWDB" --no-owner --role=traced_migrator --exit-on-error < "$TMP/db.dump"
echo "restored into $NEWDB"
q() { docker exec traced-postgres psql -U postgres -d "$1" -At -c "$2"; }
echo "== migrations in $NEWDB: $(q "$NEWDB" "select string_agg(left(version,4), ',' order by version) from schema_migrations")"
echo "== samples / registrations / report_files / custody_events / audit_logs in $NEWDB:"
q "$NEWDB" "select (select count(*) from samples), (select count(*) from registrations), (select count(*) from report_files), (select count(*) from custody_events), (select count(*) from audit_logs)"
echo "== audit chain first broken row (NULL = intact): $(q "$NEWDB" "select coalesce(audit_verify_chain()::text, 'NULL')")"
echo "NOTE: the API still uses DB=$DB. Switching it to $NEWDB (with roles applied by vm_02 production-roles) needs the owner's approval."
