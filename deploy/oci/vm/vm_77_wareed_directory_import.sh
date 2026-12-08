#!/bin/bash
# TRACED VM (8 Dec 2026, owner-approved): import Wareed's published branch directory into the production database
# with the migration-0038 import CLI. Owner: "Import all 102 verified official Wareed branches", "Keep ambiguous,
# duplicate or unverified branch records inactive until confirmed", "Do not automatically delete the 13 unmatched
# legacy branch records".
#   * new branches arrive INACTIVE and NOT authorised; existing branches get the published directory fields only;
#     codes are permanent; nothing is deleted or deactivated; one transaction; audited (branch.directory_imported);
#   * the file is docs/wareed/wareed-branches.json from the server's checkout of the SAME commit as the running image,
#     checked against the SHA-256 given on the command line, mounted read-only;
#   * activation and TRACED authorisation are NOT done here (Admin → Branches, audited per branch).
# Usage (root): vm_77_wareed_directory_import.sh <vault-ocid> <git-commit> <sha256-of-json> dry-run|import
set -euo pipefail
VAULT="$1"; WANT="$2"; SUM="$3"; ACT="$4"
case "$ACT" in dry-run|import) ;; *) echo "refusing: action must be dry-run or import"; exit 2;; esac
[[ "$SUM" =~ ^[0-9a-f]{64}$ ]] || { echo "refusing: sha256 must be 64 hex characters"; exit 2; }
export OCI_CLI_AUTH=instance_principal
sec() { oci secrets secret-bundle get-secret-bundle-by-name --vault-id "$VAULT" --secret-name "$1" \
          --query 'data."secret-bundle-content".content' --raw-output | base64 -d; }
. /etc/traced/api.conf
RUNNING="$REF"; REF="$WANT"
[ "$DB" = traced ] && [ "$MODE" = production ] || { echo "refusing: the API is not on the production database (DB=$DB MODE=$MODE)"; exit 1; }
docker image inspect "traced-api:$REF" >/dev/null 2>&1 || { echo "refusing: image traced-api:$REF not built (run vm_02 first)"; exit 1; }
cd /opt/traced/app
git -c advice.detachedHead=false checkout --quiet --detach "$REF"
FILE=/opt/traced/app/docs/wareed/wareed-branches.json
[ -s "$FILE" ] || { echo "refusing: $FILE missing at $REF"; exit 1; }
GOT=$(sha256sum "$FILE" | cut -c1-64)
[ "$GOT" = "$SUM" ] || { echo "refusing: sha256 mismatch ($GOT)"; exit 1; }
echo "source: $(git rev-parse --short HEAD)  file sha256 OK  running API REF: $RUNNING"
pg() { docker exec traced-postgres psql -U postgres -d traced -v ON_ERROR_STOP=1 -At -F ' | ' -c "$1"; }
echo "-- migrations: $(pg "SELECT max(version) FROM schema_migrations")"
echo "-- before: Wareed branches total | active | authorised"
pg "SELECT count(*), count(*) FILTER (WHERE b.active), count(*) FILTER (WHERE b.active AND (b.traced_collection OR b.traced_dropoff OR b.traced_home)) FROM collection_branches b JOIN partners p ON p.id = b.partner_id WHERE p.code = 'WAREED'"
DATABASE_URL="postgres://traced_migrator:$(sec traced-db-migrator-password)@traced-postgres:5432/traced"; export DATABASE_URL
FLAG="--dry-run"; [ "$ACT" = import ] && FLAG="--import"
docker run --rm --network traced-db -e DATABASE_URL -v "$FILE:/data/wareed-branches.json:ro" "traced-api:$REF" \
  node --import tsx server/src/cli/import-branch-directory.ts --file /data/wareed-branches.json "$FLAG" > /root/wareed-import.json
unset DATABASE_URL
# Summary only (branch names are public directory data; no personal data involved).
docker run --rm -v /root/wareed-import.json:/r.json:ro "traced-api:$REF" node -e 'const r=JSON.parse(require("fs").readFileSync("/r.json","utf8"));
console.log(JSON.stringify({dryRun:r.dryRun,read:r.read,added:r.added.length,updated:r.updated.length,unchanged:r.unchanged,noLongerListed:r.noLongerListed.length,relisted:r.relisted.length,earlierNotMatched:r.earlierNotMatched.length,problems:r.problems}));
for (const u of r.earlierNotMatched) console.log("earlier-not-matched", u.code, u.cityEn);'
echo "-- after: Wareed branches total | active | authorised"
pg "SELECT count(*), count(*) FILTER (WHERE b.active), count(*) FILTER (WHERE b.active AND (b.traced_collection OR b.traced_dropoff OR b.traced_home)) FROM collection_branches b JOIN partners p ON p.id = b.partner_id WHERE p.code = 'WAREED'"
echo "-- audit: $(pg "SELECT count(*) FROM audit_logs WHERE action = 'branch.directory_imported'") directory import record(s)"
rm -f /root/wareed-import.json
