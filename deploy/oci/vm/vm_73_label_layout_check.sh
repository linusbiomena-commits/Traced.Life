#!/bin/bash
# TRACED VM (7 Dec 2026): live check of the Admin ERP kit-label layouts on the RESTRICTED PILOT (traced_preview only).
# Creates ONE temporary synthetic super admin (labelcheck-admin-<stamp>@preview.tracedmena.test), runs
# deploy/oci/e2e/label-layout-check.mjs (uploaded to ops/) against one existing pilot kit using the PREVIEW endpoint only
# (no PDF, no print record), then deactivates the temporary admin. Captured mail is not deleted.
# Usage (root): vm_73_label_layout_check.sh <stamp: [a-z0-9]{4,12}> <pilot Kit ID, e.g. TRC-SA-00115>
set -uo pipefail
STAMP="$1"; KIT="$2"
[[ "$STAMP" =~ ^[a-z0-9]{4,12}$ ]] || { echo "bad stamp"; exit 2; }
[[ "$KIT" =~ ^TRC-SA-[0-9]{5,}$ ]] || { echo "bad kit id"; exit 2; }
. /etc/traced/api.conf
[ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: API is not in preview mode on traced_preview"; exit 1; }
grep -q '^MAIL_CAPTURE_DOMAINS=preview.tracedmena.test' /run/traced/api.env || { echo "mail capture not enabled"; exit 1; }
docker run --rm --network traced-db --env-file /run/traced/api.env -v /var/lib/traced/devmail:/var/lib/traced/devmail "traced-api:$REF" \
  node --import tsx server/src/cli/create-user.ts --email "labelcheck-admin-$STAMP@preview.tracedmena.test" --role super_admin --locale en 2>&1 | tail -1
mkdir -p /opt/traced/e2e && oci os object get --auth instance_principal --namespace "$NS" --bucket-name traced-db-backups --name ops/label-layout-check.mjs --file /opt/traced/e2e/label-layout-check.mjs >/dev/null
docker run --rm --network traced-edge -e BASE=http://traced-api:8080/api/v1 -e ORIGIN="$APP_ORIGIN" -e MAILDIR=/mail -e STAMP="$STAMP" -e KIT="$KIT" \
  -v /var/lib/traced/devmail:/mail:ro -v /opt/traced/e2e:/e2e:ro "traced-api:$REF" sh -c 'cd /app && node /e2e/label-layout-check.mjs'
rc=$?
docker exec traced-postgres psql -U postgres -d traced_preview -Atc "update users set status = 'deactivated' where email = 'labelcheck-admin-$STAMP@preview.tracedmena.test' and status = 'active' returning 'temporary admin deactivated'"
exit $rc
