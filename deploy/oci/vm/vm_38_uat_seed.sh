#!/bin/bash
# TRACED VM (owner approval 30 Nov 2026, UAT "Option 1"): dedicated SYNTHETIC UAT accounts + scenario orders on the
# RESTRICTED PILOT (traced_preview only). Runs deploy/oci/e2e/uat-seed.mjs inside the API image against the API.
# Afterwards only the password-reset mails of the uat-* accounts are kept in the capture folder (the owner opens them
# via vm_18 and chooses each password in the browser); every other captured file is deleted.
# Refuses to run twice (fixed uat-* addresses). Usage (root): vm_38_uat_seed.sh <vault-ocid>
set -uo pipefail
VAULT="$1"
. /etc/traced/api.conf
[ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: API is not in preview mode on traced_preview"; exit 1; }
grep -q '^MAIL_CAPTURE_DOMAINS=preview.tracedmena.test' /run/traced/api.env || { echo "mail capture not enabled"; exit 1; }
# Only this seed's own addresses (uat-<role>@, letters and hyphens). The 28 Nov final-UAT accounts (uat-<role>-u1128@,
# created by vm_17) are a different, older set and must not block the seed; they are left untouched.
n=$(docker exec traced-postgres psql -U postgres -d traced_preview -Atc "select count(*) from users where email ~ '^uat-[a-z-]+@preview[.]tracedmena[.]test\$'")
[ "$n" = 0 ] || { echo "refusing: $n uat-* accounts already exist"; exit 1; }
export OCI_CLI_AUTH=instance_principal
MIG=$(oci secrets secret-bundle get-secret-bundle-by-name --vault-id "$VAULT" --secret-name traced-db-migrator-password --query 'data."secret-bundle-content".content' --raw-output | base64 -d)
DATABASE_URL="postgres://traced_migrator:$MIG@traced-postgres:5432/traced_preview" NODE_ENV=development \
  docker run --rm --network traced-db -e DATABASE_URL -e NODE_ENV "traced-api:$REF" node --import tsx server/src/cli/seed-dev.ts 2>&1 | tail -1
unset MIG
find /var/lib/traced/devmail -type f -delete
docker run --rm --network traced-db --env-file /run/traced/api.env -v /var/lib/traced/devmail:/var/lib/traced/devmail "traced-api:$REF" \
  node --import tsx server/src/cli/create-user.ts --email "uat-seed-admin@preview.tracedmena.test" --role super_admin --locale en 2>&1 | tail -1
mkdir -p /opt/traced/e2e && oci os object get --namespace "$NS" --bucket-name traced-db-backups --name ops/uat-seed.mjs --file /opt/traced/e2e/uat-seed.mjs >/dev/null
docker run --rm --network traced-edge -e BASE=http://traced-api:8080/api/v1 -e ORIGIN="$APP_ORIGIN" -e MAILDIR=/mail \
  -v /var/lib/traced/devmail:/mail:ro -v /opt/traced/e2e:/e2e:ro "traced-api:$REF" \
  sh -c 'mkdir -p /tmp/q && cd /tmp/q && npm init -y >/dev/null 2>&1 && npm install --silent --no-audit --no-fund jsqr@1.4.0 pngjs@7.0.0 >/dev/null 2>&1 && cd /app && node /e2e/uat-seed.mjs'
rc=$?
# Keep only the newest reset mail per uat-* owner account; delete everything else (one-time links of seed actors).
keep=$(for f in $(ls -t /var/lib/traced/devmail/*-reset_password-*.txt 2>/dev/null); do head -1 "$f" | grep -q '^To: uat-.*@preview.tracedmena.test$' && echo "$(head -1 "$f") $f"; done | awk '!seen[$2]++ {print $3}')
for f in /var/lib/traced/devmail/*; do echo "$keep" | grep -qx "$f" || echo "$keep" | grep -qx "${f%.*}.txt" || rm -f "$f"; done
echo "captured reset mails kept: $(ls /var/lib/traced/devmail/*.txt 2>/dev/null | wc -l)"
exit $rc
