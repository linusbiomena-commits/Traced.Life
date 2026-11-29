#!/bin/bash
# TRACED VM: acceptance test of the deployed publish-consent command on the PILOT database only (Phase 8F).
# Synthetic documents (marked SYNTHETIC, no legal wording) are published to traced_preview with an effective
# date about 11 months ahead, so pilot users never see them. Runs the command exactly as vm_21 does (API image,
# api.env = least-privilege traced_app on traced_preview); checks results with read-only SELECTs as postgres.
# Usage (root): vm_24_preview_consent_tool_test.sh <super-admin-email> <admin-email>
set -uo pipefail
SA="$1"; ADM="$2"
. /etc/traced/api.conf
[ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: API is not in preview mode on traced_preview"; exit 1; }
q() { docker exec traced-postgres psql -U postgres -d "$1" -At -c "$2"; }
WORK=$(mktemp -d /root/consent-test.XXXXXX); trap 'rm -rf "$WORK"' EXIT
EFF=$(date -u -d '+330 days' +%Y-%m-%dT00:00:00Z)
VER="9.$(date -u +%m%d%H%M)"   # unique synthetic version per run
mk() { # dir version [omit-type] [extra-body-text]
  local d="$WORK/$1" v="$2" omit="${3:-}" extra="${4:-}"; mkdir -p "$d"; local docs=""
  for t in privacy_policy sample_collection_consent accuracy_declaration guardian_authorization; do
    [ "$t" = "$omit" ] && continue
    printf 'SYNTHETIC TEST TEXT for %s. Not legal wording.%s\n' "$t" "$extra" > "$d/$t.en.txt"
    printf 'نص اختبار اصطناعي SYNTHETIC للنوع %s.\n' "$t" > "$d/$t.ar.txt"
    docs="$docs{\"type\":\"$t\",\"locale\":\"en\",\"title\":\"Synthetic $t\",\"bodyFile\":\"$t.en.txt\"},{\"type\":\"$t\",\"locale\":\"ar\",\"title\":\"اختبار $t\",\"bodyFile\":\"$t.ar.txt\"},"
  done
  printf '{"version":"%s","effectiveFrom":"%s","approvalReference":"SYNTHETIC-PILOT-REF-%s","documents":[%s]}\n' "$v" "$EFF" "$v" "${docs%,}" > "$d/manifest.json"
  chmod -R a+rX "$d"
}
run() { # name expected-exit dir publisher target flag...
  local name="$1" exp="$2" dir="$3" pub="$4" tgt="$5"; shift 5
  local out rc
  out=$(docker run --rm --network traced-db --env-file /run/traced/api.env -v "$WORK/$dir:/release:ro" "traced-api:$REF" \
        node --import tsx server/src/cli/publish-consent.ts --manifest /release/manifest.json --publisher "$pub" --target "$tgt" "$@" 2>&1); rc=$?
  if [ "$rc" = "$exp" ]; then echo "PASS  $name (exit $rc)"; else echo "FAIL  $name (exit $rc, expected $exp)"; FAILS=$((FAILS+1)); fi
  echo "$out" | sed 's/^/      /' | head -${LINES_SHOWN:-4}
}
FAILS=0
DOCS0=$(q traced_preview "select count(*) from consent_documents"); AUD0=$(q traced_preview "select count(*) from audit_logs where action='consent.published'")
REC0=$(q traced_preview "select md5(string_agg(c.id::text||d.id::text||encode(d.content_sha256,'hex'), ',' order by c.id)) from consent_records c join consent_documents d on d.id=c.consent_document_id")
PROD0=$(q traced "select count(*) from consent_documents")||PROD0="?"
echo "image traced-api:$REF; synthetic version $VER; effective $EFF"
echo "before: docs=$DOCS0 consent.published=$AUD0 production consent docs=$PROD0"

mk good "$VER"; mk incomplete "$VER-b" guardian_authorization; mk provisional "0.2-provisional"; mk placeholder "$VER-c" "" " [PROVISIONAL DRAFT - NOT LEGALLY APPROVED]"
LINES_SHOWN=12 run "dry run: valid release (4 types x EN/AR)" 0 good "$SA" preview --dry-run
[ "$(q traced_preview "select count(*) from consent_documents")" = "$DOCS0" ] && echo "PASS  dry run wrote nothing" || { echo "FAIL  dry run wrote rows"; FAILS=$((FAILS+1)); }
run "refused: publisher without consent.manage (admin)" 1 good "$ADM" preview --dry-run
run "refused: unknown publisher" 1 good "nobody@preview.tracedmena.test" preview --dry-run
run "refused: incomplete release (guardian_authorization missing)" 1 incomplete "$SA" preview --dry-run
run "refused: provisional version" 1 provisional "$SA" preview --dry-run
run "refused: provisional/placeholder wording" 1 placeholder "$SA" preview --dry-run
run "refused: target production on the pilot DB + synthetic content" 1 good "$SA" production --dry-run
run "refused: neither --dry-run nor --publish" 2 good "$SA" preview
LINES_SHOWN=3 run "publish: valid synthetic release" 0 good "$SA" preview --publish
run "refused: same version again (no overwrite)" 1 good "$SA" preview --publish

echo "== published rows (read-only check)"
q traced_preview "select doc_type, locale, version, status, approval_reference is not null, published_by is not null, approved_at is not null, to_char(effective_from,'YYYY-MM-DD'), left(encode(content_sha256,'hex'),16) from consent_documents where version='$VER' order by doc_type, locale"
N=$(q traced_preview "select count(*) from consent_documents where version='$VER' and status='approved' and approval_reference like 'SYNTHETIC-PILOT-REF-%' and published_by is not null")
[ "$N" = 8 ] && echo "PASS  8 approved rows with reference + publisher" || { echo "FAIL  expected 8 rows, got $N"; FAILS=$((FAILS+1)); }
A=$(q traced_preview "select count(*) from audit_logs where action='consent.published'"); [ "$((A-AUD0))" = 8 ] && echo "PASS  8 consent.published audit entries" || { echo "FAIL  audit delta $((A-AUD0))"; FAILS=$((FAILS+1)); }
q traced_preview "select metadata->>'docType', metadata->>'locale', metadata->>'version', left(metadata->>'sha256',16), metadata->>'target' from audit_logs where action='consent.published' order by chain_seq desc limit 2"
C=$(q traced_preview "select coalesce('BROKEN '||audit_verify_chain(), 'intact')"); [ "$C" = intact ] && echo "PASS  audit chain intact" || { echo "FAIL  audit chain $C"; FAILS=$((FAILS+1)); }
REC1=$(q traced_preview "select md5(string_agg(c.id::text||d.id::text||encode(d.content_sha256,'hex'), ',' order by c.id)) from consent_records c join consent_documents d on d.id=c.consent_document_id")
[ "$REC0" = "$REC1" ] && echo "PASS  historical consent records unchanged" || { echo "FAIL  consent records changed"; FAILS=$((FAILS+1)); }
S=$(q traced_preview "select count(*) from consent_documents d where d.status='approved' and d.effective_from <= now() and d.version='$VER'"); [ "$S" = 0 ] && echo "PASS  synthetic version not yet effective (pilot users unaffected)" || { echo "FAIL  synthetic docs effective"; FAILS=$((FAILS+1)); }

echo "== restricted permissions (traced_app, connection from api.env)"
APPURL=$(grep '^DATABASE_URL=' /run/traced/api.env | cut -d= -f2-)
perm() { docker run --rm --network traced-db -e U="$APPURL" "traced-api:$REF" node -e "
const {Client}=require('pg');const c=new Client({connectionString:process.env.U});c.connect().then(()=>c.query(process.argv[1])).then(()=>{console.log('ALLOWED');process.exit(0)},e=>{console.log('denied: '+e.message.split('\n')[0]);process.exit(0)})" "$1"; }
for s in "update consent_documents set status='retired' where false" "delete from consent_documents where false" "truncate consent_documents"; do
  r=$(perm "$s"); case "$r" in denied*) echo "PASS  traced_app: $s -> $r";; *) echo "FAIL  traced_app: $s -> $r"; FAILS=$((FAILS+1));; esac
done
echo "== owner-level trigger protection (as postgres, inside a rolled-back transaction)"
for s in "update consent_documents set body='x' where version='$VER'" "update consent_documents set approval_reference='OTHER' where version='$VER'" "update consent_documents set status='approved' where status='provisional'"; do
  r=$(docker exec traced-postgres psql -U postgres -d traced_preview -At -c "begin; $s; rollback;" 2>&1 | grep -o 'immutable\|not allowed\|UPDATE 0' | head -1)
  case "$r" in immutable|"not allowed") echo "PASS  refused by trigger: ${s:0:60}";; *) echo "INFO  ${s:0:60} -> ${r:-no rows}";; esac
done
echo "== production database untouched"
echo "traced migrations: $(q traced "select string_agg(left(version,4), ',' order by version) from schema_migrations")"
echo "traced consent docs: $(q traced "select count(*) from consent_documents") (before: $PROD0)"
echo "traced_preview migrations: $(q traced_preview "select string_agg(left(version,4), ',' order by version) from schema_migrations")"
echo "RESULT: $FAILS failure(s)"
exit $FAILS
