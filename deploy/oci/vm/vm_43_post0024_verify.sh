#!/bin/bash
# TRACED VM: READ-ONLY verification of migration 0024 on the pilot (traced_preview). Counts and shapes only.
set -euo pipefail
. /etc/traced/api.conf; [ "$MODE" = preview ] || { echo "refusing: not preview"; exit 1; }
q() { docker exec traced-postgres psql -U postgres -d traced_preview -At -F ' | ' -c "$1"; }
echo "== migrations: $(q "select string_agg(left(version,4), ',' order by version) from schema_migrations")"
echo "== samples columns sample_code/sample_seq/kit_id still present: $(q "select count(*) from information_schema.columns where table_name='samples' and column_name in ('sample_code','sample_seq','kit_id')")"
echo "== samples total | with kit | quarantined (no kit): $(q "select count(*), count(kit_ref), count(*) filter (where legacy_quarantined_at is not null) from samples")"
echo "== legacy archive rows | distinct samples: $(q "select count(*), count(distinct sample_id) from sample_legacy_refs")"
echo "== traced_app privileges on sample_legacy_refs: $(q "select coalesce(string_agg(privilege_type, ','), 'none') from information_schema.role_table_grants where table_name='sample_legacy_refs' and grantee='traced_app'")"
echo "== report_files total | on existing samples: $(q "select count(*), count(s.id) from report_files f left join samples s on s.id = f.sample_id")"
echo "== custody_events total | on existing samples: $(q "select count(*), count(s.id) from custody_events c left join samples s on s.id = c.sample_id")"
echo "== audit chain (NULL = intact): $(q "select coalesce(audit_verify_chain()::text, 'NULL')")"
echo "== production traced migrations: $(docker exec traced-postgres psql -U postgres -d traced -At -c "select string_agg(left(version,4), ',' order by version) from schema_migrations")"
