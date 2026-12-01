#!/bin/bash
# TRACED VM (owner request, 1 Dec 2026): ONE synthetic sample through Wareed → LinusBio MENA → international shipment →
# DEV-LAB-01, left awaiting laboratory receipt (RESTRICTED PILOT, traced_preview only). Runs deploy/oci/e2e/
# lab-handoff-sample.mjs (uploaded to ops/) inside the API image. Throwaway helper accounts labprep-*-<stamp>@ are
# created for the run and deactivated at the end. Captured mail is NOT deleted (other links may be pending).
# Usage (root): vm_51_lab_handoff_sample.sh <stamp: [a-z0-9]{4,12}> [owner-lab-email to assign to DEV-LAB-01]
set -uo pipefail
STAMP="$1"; OWNER_LAB_EMAIL="${2:-}"; [[ "$STAMP" =~ ^[a-z0-9]{4,12}$ ]] || { echo "bad stamp"; exit 2; }
[ -z "$OWNER_LAB_EMAIL" ] || [[ "$OWNER_LAB_EMAIL" =~ ^[a-z0-9._+-]+@[a-z0-9.-]+$ ]] || { echo "bad email"; exit 2; }
. /etc/traced/api.conf
[ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: API is not in preview mode on traced_preview"; exit 1; }
grep -q '^MAIL_CAPTURE_DOMAINS=preview.tracedmena.test' /run/traced/api.env || { echo "mail capture not enabled"; exit 1; }
docker run --rm --network traced-db --env-file /run/traced/api.env -v /var/lib/traced/devmail:/var/lib/traced/devmail "traced-api:$REF" \
  node --import tsx server/src/cli/create-user.ts --email "labprep-admin-$STAMP@preview.tracedmena.test" --role super_admin --locale en 2>&1 | tail -1
mkdir -p /opt/traced/e2e && oci os object get --auth instance_principal --namespace "$NS" --bucket-name traced-db-backups --name ops/lab-handoff-sample.mjs --file /opt/traced/e2e/lab-handoff-sample.mjs >/dev/null
docker run --rm --network traced-edge -e BASE=http://traced-api:8080/api/v1 -e ORIGIN="$APP_ORIGIN" -e MAILDIR=/mail -e STAMP="$STAMP" -e OWNER_LAB_EMAIL="$OWNER_LAB_EMAIL" \
  -v /var/lib/traced/devmail:/mail:ro -v /opt/traced/e2e:/e2e:ro "traced-api:$REF" \
  sh -c 'mkdir -p /tmp/q && cd /tmp/q && npm init -y >/dev/null 2>&1 && npm install --silent --no-audit --no-fund jsqr@1.4.0 pngjs@7.0.0 >/dev/null 2>&1 && cd /app && node /e2e/lab-handoff-sample.mjs'
rc=$?
# Deactivate the seed super admin too (created by the CLI above; not needed afterwards).
docker exec traced-postgres psql -U postgres -d traced_preview -Atc "update users set status = 'deactivated' where email = 'labprep-admin-$STAMP@preview.tracedmena.test' and status = 'active' returning 'seed admin deactivated'"
exit $rc
