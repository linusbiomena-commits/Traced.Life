#!/bin/bash
# TRACED VM (7 Dec 2026): READ-ONLY view of customer registration in PRODUCTION: the Customer Registration setting
# (migration 0037), its audit trail, and what still blocks customers (approved consent texts EN/AR, active branches,
# approved collection instructions). Changes nothing. Never touches traced_preview.
set -uo pipefail
. /etc/traced/api.conf
[ "$MODE" = production ] && [ "$DB" = traced ] || { echo "refusing: the API is not in production mode (MODE=$MODE DB=$DB)"; exit 1; }
pg() { docker exec traced-postgres psql -U postgres -d traced -v ON_ERROR_STOP=1 -At -F ' | ' -c "$1"; }

echo "== API: traced-api image $(docker inspect -f '{{.Config.Image}}' traced-api), database $(docker exec traced-api node -e "console.log(new URL(process.env.DATABASE_URL).pathname)")"
echo "== migrations 0037 / 0039 applied: $(pg "select count(*) from schema_migrations where version like '0037_%'" 2>/dev/null || echo '?') / $(pg "select count(*) from schema_migrations where version like '0039_%'" 2>/dev/null || echo '?')"
echo "== setting (key | value | updated UTC | changed by account):"
pg "select key, value, to_char(updated_at, 'YYYY-MM-DD HH24:MI'), coalesce(updated_by::text, '-') from platform_settings order by key" | sed 's/^/  /'
echo "== permission registration.control held by roles: $(pg "select coalesce(string_agg(role_key, ','), '-') from role_permissions where permission_key = 'registration.control'")"
echo "== setting changes audited: $(pg "select count(*) from audit_logs where action = 'settings.customer_registration_changed'")"
echo "== consent documents (status | locale | types): "
pg "select status, locale, count(distinct doc_type) from consent_documents where effective_from <= now() group by 1, 2 order by 1, 2" | sed 's/^/  /'
echo "   approved types per language (production needs 4 EN + 4 AR): EN $(pg "select count(distinct doc_type) from consent_documents where status = 'approved' and locale = 'en' and effective_from <= now()"), AR $(pg "select count(distinct doc_type) from consent_documents where status = 'approved' and locale = 'ar' and effective_from <= now()")"
echo "== consent pack revisions (reference | version | status | approved UTC | approval reference) — production needs LBM-TRC-CON-001 1.0 approved:"
pg "select reference, version, status, coalesce(to_char(approved_at, 'YYYY-MM-DD HH24:MI'), '-'), coalesce(approval_reference, '-') from consent_pack_versions order by created_at" 2>/dev/null | sed 's/^/  /'
echo "== active collection branches (any partner): $(pg "select count(*) from collection_branches where active")"
echo "== customer-selectable branches (readiness rule: active WAREED branch of an active partner, TRACED collection or drop-off): $(pg "select count(*) from collection_branches b join partners p on p.id = b.partner_id where b.active and p.active and p.code = 'WAREED' and (b.traced_collection or b.traced_dropoff)")"
echo "   WAREED partner active: $(pg "select coalesce(string_agg(active::text, ','), 'missing') from partners where code = 'WAREED'"); WAREED branches total / active / authorised (any service): $(pg "select count(*) || ' / ' || count(*) filter (where b.active) || ' / ' || count(*) filter (where b.traced_collection or b.traced_dropoff or b.traced_home) from collection_branches b join partners p on p.id = b.partner_id where p.code = 'WAREED'")"
echo "   active or authorised WAREED branches (code | name | active | collection | drop-off | home | city):"
pg "select b.code, b.name_en, b.active, b.traced_collection, b.traced_dropoff, b.traced_home, b.city_en from collection_branches b join partners p on p.id = b.partner_id where p.code = 'WAREED' and (b.active or b.traced_collection or b.traced_dropoff or b.traced_home) order by b.code limit 30" | sed 's/^/     /'
echo "   branch audit (UTC | action | outcome | role | branch code), last 10:"
pg "select to_char(occurred_at, 'YYYY-MM-DD HH24:MI'), action, outcome, coalesce(actor_role, '-'), coalesce(metadata->>'code', target_id, '-') from audit_logs where action like 'branch.%' and action <> 'branch.exported' order by occurred_at desc limit 10" | sed 's/^/     /'
echo "== consent pack publication audit: $(pg "select coalesce(string_agg(to_char(occurred_at, 'YYYY-MM-DD HH24:MI') || ' ' || outcome || ' ' || coalesce(actor_role, '-'), '; '), 'none') from audit_logs where action = 'consent_pack.published'")"
echo "== consent pack acceptances recorded: $(pg "select count(*) from order_consents" 2>/dev/null || echo '?')"
echo "== approved collection instructions: $(pg "select count(*) from collection_instructions where status = 'approved'" 2>/dev/null || echo '?')"
echo "== registrations in production: $(pg "select count(*) from registrations")"
exit 0
