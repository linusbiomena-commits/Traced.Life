#!/bin/bash
# TRACED VM: READ-ONLY comparison of the live pilot database with a restored copy (rollback verification for 0024).
# Usage (root): vm_42_restore_compare.sh <restored-db: traced_preview_r_[a-z0-9_]+>
set -euo pipefail
R="$1"; [[ "$R" =~ ^traced_preview_r_[a-z0-9_]{1,40}$ ]] || { echo "refusing: restored pilot copies only"; exit 2; }
. /etc/traced/api.conf; [ "$MODE" = preview ] || { echo "refusing: not preview"; exit 1; }
q() { docker exec traced-postgres psql -U postgres -d "$1" -At -F ' ' -c "$2"; }
SQL="select 'samples', count(*) from samples union all select 'samples_with_kit', count(kit_ref) from samples union all select 'samples_with_code', count(sample_code) from samples
 union all select 'report_files', count(*) from report_files union all select 'report_reviews', count(*) from report_reviews union all select 'personalised', count(*) from report_personalised_files
 union all select 'custody_events', count(*) from custody_events union all select 'lab_accessions', count(*) from lab_accessions union all select 'registrations', count(*) from registrations
 union all select 'users', count(*) from users union all select 'kits', count(*) from kits union all select 'audit_logs', count(*) from audit_logs"
echo "table live restored"; join <(q traced_preview "$SQL" | sort) <(q "$R" "$SQL" | sort)
echo "== restored: report_files whose sample exists: $(q "$R" "select count(*) from report_files f join samples s on s.id = f.sample_id")/$(q "$R" "select count(*) from report_files")"
echo "== restored: custody events whose sample exists: $(q "$R" "select count(*) from custody_events c join samples s on s.id = c.sample_id")/$(q "$R" "select count(*) from custody_events")"
echo "== restored: audit chain (NULL = intact): $(q "$R" "select coalesce(audit_verify_chain()::text, 'NULL')")"
echo "== restored: columns sample_code/sample_seq/kit_id present (previous backend c2222e1 needs them): $(q "$R" "select count(*) from information_schema.columns where table_name='samples' and column_name in ('sample_code','sample_seq','kit_id')")/3"
echo "== restored: migrations $(q "$R" "select string_agg(left(version,4), ',' order by version) from schema_migrations")"
