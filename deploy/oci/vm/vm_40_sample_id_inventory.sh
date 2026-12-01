#!/bin/bash
# TRACED VM: READ-ONLY inventory before removing the human-readable Sample ID (owner decision, 1 Dec 2026).
# Restricted pilot (traced_preview) only. Prints counts and identifier SHAPES only, no personal data.
# Usage (root): vm_40_sample_id_inventory.sh
set -euo pipefail
. /etc/traced/api.conf
[ "$MODE" = preview ] || { echo "refusing: not preview"; exit 1; }
q() { docker exec traced-postgres psql -U postgres -d traced_preview -At -F ' | ' -c "$1"; }
echo "== migrations"; q "select string_agg(version, ',' order by version) from schema_migrations" 2>/dev/null || q "select string_agg(id::text, ',') from schema_migrations"
echo "== samples: total | with kit_ref | without kit_ref | without kit_ref but interim kit_id text"
q "select count(*), count(kit_ref), count(*) filter (where kit_ref is null), count(*) filter (where kit_ref is null and kit_id is not null) from samples"
echo "== samples without kit_ref by status"; q "select status, count(*) from samples where kit_ref is null group by 1 order by 2 desc"
echo "== samples without kit_ref: interim kit_id shape"; q "select case when kit_id ~ '^TRC-SA-[0-9]{5}\$' then 'kit-code' when kit_id is null then 'null' else 'other' end, count(*) from samples where kit_ref is null group by 1"
echo "== orders with >1 sample (recollections)"; q "select count(*) from (select registration_id from samples group by 1 having count(*) > 1) x"
echo "== report_files: total | kit_id shape"; q "select case when kit_id ~ '^TRC-SA-[0-9]{5}\$' then 'kit-code' when kit_id ~ '-S[0-9]{2}\$' then 'sample-code' else 'other' end, count(*) from report_files group by 1"
echo "== report_files on samples without kit_ref"; q "select count(*) from report_files f join samples s on s.id = f.sample_id where s.kit_ref is null" 2>&1 | head -2
echo "== sample_qr_tokens by status"; q "select status, count(*) from sample_qr_tokens group by 1"
echo "== kits linked to a sample but not consumed"; q "select k.status, count(*) from samples s join kits k on k.id = s.kit_ref where k.status <> 'consumed' group by 1"
echo "== tables/columns referencing sample_code"; q "select table_name || '.' || column_name from information_schema.columns where table_schema='public' and column_name in ('sample_code','sample_seq')"
echo "== FKs referencing samples"; q "select conrelid::regclass || ' -> ' || conname from pg_constraint where confrelid = 'samples'::regclass"
