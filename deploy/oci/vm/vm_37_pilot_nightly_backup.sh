#!/bin/bash
# TRACED VM (owner approval 30 Nov 2026, UAT brief §13): automatic NIGHTLY backup of the synthetic PILOT database
# traced_preview, using only what already exists:
#   - same encryption as production (pg_dump -Fc | GPG AES-256, passphrase from Vault traced-backup-passphrase),
#   - same private bucket traced-db-backups (KMS-encrypted, no public access) under db/preview/,
#     whose existing lifecycle rule deletes objects after 35 days,
#   - same instance principal (no IAM or key change), no new paid resource.
# The PRODUCTION backup (traced-backup, 01:30 Riyadh, db/traced-*) is NOT modified.
# Monitoring evidence: a success timestamp file, a journal line (tag traced-backup-preview), and a new metric
# preview_backup_age_hours posted by the existing health job; a WARNING alarm is created separately from the admin PC.
# Also: the restore check now selects PRODUCTION dumps only (db/traced-*), so pilot dumps can never be verified by
# mistake in place of production.
# Idempotent. Runs one pilot backup immediately and prints the result. Usage (root): vm_37_pilot_nightly_backup.sh
set -euo pipefail
. /etc/traced/api.conf
[ "$MODE" = preview ] || { echo "refusing: API is not in preview mode"; exit 1; }
. /etc/traced/backup.env
PROD_BEFORE=$(sha256sum /usr/local/sbin/traced-backup | cut -d' ' -f1)

cat > /usr/local/sbin/traced-backup-preview <<'EOF'
#!/bin/bash
# Nightly encrypted backup of the synthetic pilot database traced_preview (vm_37). Production is backed up separately.
set -euo pipefail
. /etc/traced/backup.env
export OCI_CLI_AUTH=instance_principal
docker exec traced-postgres psql -U postgres -Atc "select 1 from pg_database where datname='traced_preview'" | grep -qx 1 || { logger -t traced-backup-preview "no traced_preview database"; exit 1; }
STAMP=$(date -u +%Y%m%dT%H%M%SZ); OBJ="db/preview/traced_preview-$STAMP.dump.gpg"
TMP=$(mktemp -d /var/tmp/traced-backup-preview.XXXX); trap 'rm -rf "$TMP"' EXIT
docker exec traced-postgres pg_dump -U postgres -d traced_preview -Fc -Z 6 > "$TMP/db.dump"
oci secrets secret-bundle get-secret-bundle-by-name --vault-id "$VAULT" --secret-name traced-backup-passphrase \
  --query 'data."secret-bundle-content".content' --raw-output | base64 -d > "$TMP/.p"
gpg --batch --yes --pinentry-mode loopback --passphrase-file "$TMP/.p" --symmetric --cipher-algo AES256 -o "$TMP/db.dump.gpg" "$TMP/db.dump"
shred -u "$TMP/.p"
SHA=$(sha256sum "$TMP/db.dump.gpg" | cut -d' ' -f1)
oci os object put --namespace "$NS" --bucket-name "$BUCKET" --name "$OBJ" --file "$TMP/db.dump.gpg" \
  --metadata "{\"sha256\":\"$SHA\"}" --no-overwrite >/dev/null
date +%s > /var/lib/traced/last-preview-backup-ok
logger -t traced-backup-preview "uploaded $OBJ sha256=$SHA size=$(stat -c %s "$TMP/db.dump.gpg")"
echo "uploaded $OBJ sha256=$SHA size=$(stat -c %s "$TMP/db.dump.gpg")"
EOF
chmod 700 /usr/local/sbin/traced-backup-preview

printf '[Unit]\nDescription=TRACED nightly encrypted backup of the synthetic pilot database (traced_preview)\nAfter=docker.service\n[Service]\nType=oneshot\nExecStart=/usr/local/sbin/traced-backup-preview\n' > /etc/systemd/system/traced-backup-preview.service
# 02:15 Riyadh: after the production backup (01:30) so the two never run together.
printf '[Unit]\nDescription=TRACED pilot database backup nightly 02:15 Asia/Riyadh\n[Timer]\nOnCalendar=*-*-* 02:15:00 Asia/Riyadh\nPersistent=true\nRandomizedDelaySec=300\n[Install]\nWantedBy=timers.target\n' > /etc/systemd/system/traced-backup-preview.timer
systemctl daemon-reload
systemctl enable --now traced-backup-preview.timer >/dev/null

# Restore check: production dumps only.
if grep -q -- "--prefix db/ --all" /usr/local/sbin/traced-restore-check; then
  sed -i 's|--prefix db/ --all|--prefix db/traced- --all|' /usr/local/sbin/traced-restore-check
fi
grep -q -- "--prefix db/traced- --all" /usr/local/sbin/traced-restore-check && echo "restore check: production dumps only (db/traced-*)"

# Health job: also post preview_backup_age_hours (existing metric namespace and permission).
if ! grep -q 'preview_backup_age_hours' /usr/local/sbin/traced-health; then
  sed -i 's|^age=\$(( ( \$(date +%s) - last ) / 3600 ))$|age=$(( ( $(date +%s) - last ) / 3600 ))\nplast=$(cat /var/lib/traced/last-preview-backup-ok 2>/dev/null \|\| echo 0)\npage=$(( ( $(date +%s) - plast ) / 3600 ))|' /usr/local/sbin/traced-health
  sed -i 's|,\$(m backup_age_hours \$age)\]|,$(m backup_age_hours $age),$(m preview_backup_age_hours $page)]|' /usr/local/sbin/traced-health
fi
grep -q 'm preview_backup_age_hours' /usr/local/sbin/traced-health && echo "health job: posts preview_backup_age_hours" || { echo "health job patch FAILED"; exit 1; }

echo "== first run now"
systemctl start traced-backup-preview.service
journalctl -t traced-backup-preview --no-pager -n 1 | tail -1
/usr/local/sbin/traced-health | tail -1
systemctl list-timers traced-backup-preview.timer traced-backup.timer --no-pager | head -4
export OCI_CLI_AUTH=instance_principal
echo "== pilot dumps stored (db/preview/)"
oci os object list --namespace "$NS" --bucket-name "$BUCKET" --prefix db/preview/ --all --query 'data[].size' --output json | tr -dc '0-9,\n' | tr ',' '\n' | awk 'NF{n++; s+=$1} END {printf "objects=%d total_bytes=%d\n", n, s}'
[ "$(sha256sum /usr/local/sbin/traced-backup | cut -d' ' -f1)" = "$PROD_BEFORE" ] && echo "production backup script unchanged (sha256 ${PROD_BEFORE:0:16})" || { echo "production backup script CHANGED"; exit 1; }
