#!/bin/bash
# TRACED VM (8 Dec 2026, owner-approved): activate and authorise Wareed branches for TRACED (collection + drop-off; no home
# visits) in the production database. Owner's decision in chat, 8 Dec 2026: "All 101, not Hail 2" — every imported Wareed
# branch except "Hail Branch 2" (external ref ChIJ1w-3RABHdhURg7kn5tPL9qA), which stays inactive until Wareed confirms it.
#   * runs server/src/cli/authorize-branches.ts from the given commit's checkout, mounted read-only into the RUNNING API
#     image (no rebuild, no schema change); one transaction; services only added, never removed; nothing deleted;
#   * audited per branch (branch.activated, branch.authorization_changed; actor "system", reason = the approval reference).
# Usage (root): vm_79_wareed_authorize_branches.sh <vault-ocid> <git-commit> dry-run|apply
set -euo pipefail
VAULT="$1"; WANT="$2"; ACT="$3"
case "$ACT" in dry-run|apply) ;; *) echo "refusing: action must be dry-run or apply"; exit 2;; esac
EXCLUDE="ChIJ1w-3RABHdhURg7kn5tPL9qA"
REASON="Owner approval 8 Dec 2026: TRACED-Wareed partnership, all verified Wareed branches except Hail Branch 2 (unconfirmed)"
export OCI_CLI_AUTH=instance_principal
sec() { oci secrets secret-bundle get-secret-bundle-by-name --vault-id "$VAULT" --secret-name "$1" \
          --query 'data."secret-bundle-content".content' --raw-output | base64 -d; }
. /etc/traced/api.conf
[ "$DB" = traced ] && [ "$MODE" = production ] || { echo "refusing: the API is not on the production database (DB=$DB MODE=$MODE)"; exit 1; }
IMAGE="traced-api:$REF"
docker image inspect "$IMAGE" >/dev/null 2>&1 || { echo "refusing: running image $IMAGE missing"; exit 1; }
cd /opt/traced/app
git fetch --quiet origin
git -c advice.detachedHead=false checkout --quiet --detach "$WANT"
MOD=/opt/traced/app/server/src/modules/identifiers/branch-authorize.ts
CLI=/opt/traced/app/server/src/cli/authorize-branches.ts
[ -s "$MOD" ] && [ -s "$CLI" ] || { echo "refusing: authorize files missing at $WANT"; exit 1; }
echo "source: $(git rev-parse --short HEAD)  running image: $IMAGE"
pg() { docker exec traced-postgres psql -U postgres -d traced -v ON_ERROR_STOP=1 -At -F ' | ' -c "$1"; }
Q="SELECT count(*), count(*) FILTER (WHERE b.active), count(*) FILTER (WHERE b.active AND (b.traced_collection OR b.traced_dropoff OR b.traced_home)) FROM collection_branches b JOIN partners p ON p.id = b.partner_id WHERE p.code = 'WAREED'"
echo "-- before: Wareed branches total | active | authorised"; pg "$Q"
DATABASE_URL="postgres://traced_migrator:$(sec traced-db-migrator-password)@traced-postgres:5432/traced"; export DATABASE_URL
FLAG="--dry-run"; [ "$ACT" = apply ] && FLAG="--apply"
docker run --rm --network traced-db -e DATABASE_URL \
  -v "$MOD:/app/server/src/modules/identifiers/branch-authorize.ts:ro" -v "$CLI:/app/server/src/cli/authorize-branches.ts:ro" "$IMAGE" \
  node --import tsx server/src/cli/authorize-branches.ts --partner WAREED --services collection,dropoff --exclude "$EXCLUDE" --reason "$REASON" "$FLAG"
unset DATABASE_URL
echo "-- after: Wareed branches total | active | authorised"; pg "$Q"
echo "-- inactive Wareed branches:"; pg "SELECT b.code, b.name_en FROM collection_branches b JOIN partners p ON p.id = b.partner_id WHERE p.code = 'WAREED' AND NOT b.active ORDER BY b.code"
echo "-- audit: $(pg "SELECT count(*) FROM audit_logs WHERE user_agent = 'branch-authorize-cli' AND action = 'branch.activated'") activated, $(pg "SELECT count(*) FROM audit_logs WHERE user_agent = 'branch-authorize-cli' AND action = 'branch.authorization_changed'") authorisation record(s)"
