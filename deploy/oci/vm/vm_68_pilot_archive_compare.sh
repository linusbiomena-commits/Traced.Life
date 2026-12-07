#!/bin/bash
# TRACED VM: strictly read-only comparison of the PILOT database traced_preview with an isolated restored copy
# (traced_preview_r_*, made by vm_41 from a vm_22 backup): the table list, the row count of EVERY table in the
# public schema, the migration version and the audit chain of both. Only SELECT statements as postgres inside the
# container; prints counts, never row contents. Rows written to the live pilot after the backup show as DIFF
# (expected only in live tables such as sessions, rate_limits, audit_logs or email_outbox).
# Usage (root): vm_68_pilot_archive_compare.sh <restored-db: traced_preview_r_[a-z0-9_]+>
set -uo pipefail
R="${1:-}"
[[ "$R" =~ ^traced_preview_r_[a-z0-9_]{1,40}$ ]] || { echo "refusing: the restored database must match traced_preview_r_[a-z0-9_]+"; exit 2; }
q() { docker exec traced-postgres psql -U postgres -d "$1" -At -F ' | ' -c "$2" 2>&1; }
[ "$(docker exec traced-postgres psql -U postgres -Atc "select count(*) from pg_database where datname = '$R'")" = 1 ] || { echo "refusing: $R does not exist"; exit 2; }
MIG="select count(*) || ' applied, latest ' || max(version) from schema_migrations"
echo "== migrations: traced_preview $(q traced_preview "$MIG") | $R $(q "$R" "$MIG")"
TP=$(q traced_preview "select tablename from pg_tables where schemaname = 'public' order by 1")
TR=$(q "$R" "select tablename from pg_tables where schemaname = 'public' order by 1")
if [ "$TP" = "$TR" ]; then echo "== table list identical ($(echo "$TP" | wc -l) tables)"; else echo "== TABLE LIST DIFFERS"; diff <(echo "$TP") <(echo "$TR"); fi
echo "== row counts (table | traced_preview | $R)"
same=0; differ=0; total_p=0; total_r=0
for t in $TP; do
  a=$(q traced_preview "select count(*) from \"$t\""); b=$(q "$R" "select count(*) from \"$t\"")
  an=${a//[^0-9]/}; bn=${b//[^0-9]/}; total_p=$((total_p + ${an:-0})); total_r=$((total_r + ${bn:-0}))
  if [ "$a" = "$b" ]; then same=$((same + 1)); echo "$t | $a | $b"; else differ=$((differ + 1)); echo "DIFF $t | $a | $b"; fi
done
echo "== summary: $same tables equal, $differ differ; rows traced_preview $total_p, restored $total_r"
echo "== audit chain first broken row (NULL = intact): traced_preview $(q traced_preview "select coalesce(audit_verify_chain()::text, 'NULL')") | $R $(q "$R" "select coalesce(audit_verify_chain()::text, 'NULL')")"
AUD="select count(*) || ' (max chain_seq ' || coalesce(max(chain_seq), 0) || ')' from audit_logs"
echo "== audit rows: traced_preview $(q traced_preview "$AUD") | $R $(q "$R" "$AUD")"
