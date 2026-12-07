#!/bin/bash
# TRACED VM: strictly read-only inspection of the PRODUCTION database `traced` before production initialisation
# (owner instruction of 7 Dec 2026: "Do not assume the production database is empty"). Only SELECT statements as
# postgres inside the container. Prints the migration version, the row count of every table, identifier counters,
# the highest identifiers issued, account counts by role and e-mail DOMAINS only. Never prints names, e-mail
# addresses, tokens, phone numbers or any other personal data. Nothing is written.
# Usage (root): vm_69_prod_db_inspect_full.sh
set -uo pipefail
q() { docker exec traced-postgres psql -U postgres -d traced -At -F ' | ' -c "$1" 2>&1; }
has() { [ "$(q "select to_regclass('public.$1') is not null")" = t ]; }
col() { [ "$(q "select count(*) from information_schema.columns where table_schema = 'public' and table_name = '$1' and column_name = '$2'")" = 1 ]; }
echo "== API mode (api.conf, no secrets)"; grep -E '^(MODE|DB|NODE_ENV|REF|APP_ORIGIN)=' /etc/traced/api.conf
echo "== databases"; docker exec traced-postgres psql -U postgres -At -F ' | ' -c "select datname, pg_size_pretty(pg_database_size(datname)) from pg_database where datname like 'traced%' order by 1"
echo "== migrations"; q "select count(*) || ' applied, latest ' || coalesce(max(version)::text, 'none') || ', last applied ' || coalesce(to_char(max(applied_at), 'YYYY-MM-DD HH24:MI'), '-') from schema_migrations"
echo "== row count of every table (table | rows)"
nonzero=0
for t in $(q "select tablename from pg_tables where schemaname = 'public' order by 1"); do
  n=$(q "select count(*) from \"$t\""); echo "$t | $n"; [ "$n" != 0 ] && nonzero=$((nonzero + 1))
done
echo "== tables with rows: $nonzero"
echo "== identifier counters"
if has kit_sequence; then q "select 'kit_sequence.last_value', last_value from kit_sequence"; else echo "kit_sequence | absent (migration 0015 not applied)"; fi
if has customer_sequence; then q "select 'customer_sequence.last_value', last_value from customer_sequence"; else echo "customer_sequence | absent (migration 0015 not applied)"; fi
if has tracking_sequences; then echo "tracking_sequences (YYMM | last_value):"; q "select period, last_value from tracking_sequences order by period"; fi
echo "== identifiers already issued"
if has kits; then q "select 'kits', count(*), coalesce(min(kit_code), '-'), coalesce(max(kit_code), '-') from kits"; fi
if has registrations; then q "select 'registrations', count(*), count(tracking_id), coalesce(min(tracking_id), '-'), coalesce(max(tracking_id), '-') from registrations"; fi
if has users && col users customer_code; then q "select 'customer codes', count(customer_code), coalesce(max(customer_code), '-') from users"; fi
if has samples; then q "select 'samples', count(*) from samples"; fi
if has report_files; then q "select 'report_files', count(*) from report_files"; fi
echo "== accounts (counts only)"
if has users; then
  echo "-- users (status | accounts | e-mail verified):"; q "select status, count(*), count(email_verified_at) from users group by 1 order by 1"
  echo "-- e-mail domains (domain | accounts):"; q "select lower(split_part(email, '@', 2)), count(*) from users group by 1 order by 2 desc, 1"
  echo "-- roles (role | accounts):"; q "select role_key, count(*) from user_roles group by 1 order by 1"
fi
echo "== operational configuration"
if has partners; then echo "-- partners (code | active):"; q "select code, active from partners order by 1"; fi
if has laboratories; then echo "-- laboratories (code):"; q "select code from laboratories order by 1"; fi
if has collection_branches; then echo "-- branches (code | active):"; q "select code, active from collection_branches order by 1"; fi
if has consent_documents; then echo "-- consent documents (doc_type | version | locale | status):"; q "select doc_type, version, locale, status from consent_documents order by 1, 2, 3"; fi
if has consent_pack_versions; then echo "-- consent pack versions (version | status):"; q "select version, status from consent_pack_versions order by 1"; fi
if has collection_instructions; then echo "-- collection instructions (version | locale | status):"; q "select version, locale, status from collection_instructions order by 1, 2"; fi
echo "== audit chain first broken row (NULL = intact)"; q "select coalesce(audit_verify_chain()::text, 'NULL')"
echo "== audit actions recorded (action | rows)"; q "select action, count(*) from audit_logs group by 1 order by 2 desc limit 25"
