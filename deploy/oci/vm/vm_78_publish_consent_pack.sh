#!/bin/bash
# TRACED VM (8 Dec 2026): publish the legally approved consent pack LBM-TRC-CON-001 v1.0 with publish-consent-pack.
# Usage (root): vm_78_publish_consent_pack.sh <publisher-email> <dry-run|publish> [v1.0|v1.1]   (default v1.0)
#   v1.1 (8 Dec 2026): v1.0 with the owner's two changes (no staff ID-check row; "gender"); its own approval record.
#   The owner confirmed the legal approval and keeps its reference confidential, so the stored approval reference is
#   the fixed statement "Legal approval confirmed by the owner; approval reference withheld by the owner as
#   confidential. Publication of v1.0 with its final values approved by the owner on 2026-12-08 (recorded <date>)"
#   (--approval-reference-withheld; nothing is invented). The text is the image's own v1.0 transcription with the three
#   owner-approved final values (FINAL_VALUES). Connects as the least-privilege traced_app role. "dry-run" writes nothing.
set -euo pipefail
PUBLISHER="$1"; ACTION="$2"; REVISION="${3:-v1.0}"
case "$REVISION" in v1.0|v1.1) ;; *) echo "revision must be v1.0 or v1.1"; exit 2;; esac
[[ "$PUBLISHER" =~ ^[^@[:space:]]+@[^@[:space:]]+$ ]] || { echo "invalid publisher email"; exit 2; }
case "$ACTION" in dry-run) FLAG=--dry-run;; publish) FLAG=--publish;; *) echo "action must be dry-run or publish"; exit 2;; esac
. /etc/traced/api.conf
case "$MODE" in production) TARGET=production;; preview) TARGET=preview;; *) echo "unknown MODE $MODE"; exit 1;; esac
echo "API mode: $MODE (database $DB), image traced-api:$REF, target $TARGET, action $ACTION, revision $REVISION"
docker run --rm --entrypoint test "traced-api:$REF" -f server/src/cli/publish-consent-pack.ts \
  || { echo "image traced-api:$REF has no publish-consent-pack command: deploy a newer image first (migration 0039 required)"; exit 1; }
cid=$(docker create --network traced-db --env-file /run/traced/api.env "traced-api:$REF" \
  node --import tsx server/src/cli/publish-consent-pack.ts --publisher "$PUBLISHER" --target "$TARGET" --revision "$REVISION" --approval-reference-withheld "$FLAG")
docker start -a "$cid" && rc=0 || rc=$?
docker rm "$cid" >/dev/null
echo "== stored pack revisions (reference | version | status | approved UTC):"
docker exec traced-postgres psql -U postgres -d "$DB" -At -F ' | ' -c "select reference, version, status, coalesce(to_char(approved_at, 'YYYY-MM-DD HH24:MI'), '-') from consent_pack_versions order by created_at" | sed 's/^/  /'
exit $rc
