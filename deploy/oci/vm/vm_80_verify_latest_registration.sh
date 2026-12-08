#!/bin/bash
# TRACED VM (8 Dec 2026): READ-ONLY verification of the most recent customer registrations in PRODUCTION (owner's test
# order): tracking ID, branch, QR token, confirmation email delivery, consent pack acceptance (version, time, declaration,
# signer role) and the audit trail. Prints identifiers, statuses and times only: no names, emails, birth dates, answers,
# tokens or signatures. Changes nothing. Usage (root): vm_80_verify_latest_registration.sh
set -uo pipefail
. /etc/traced/api.conf
[ "$MODE" = production ] && [ "$DB" = traced ] || { echo "refusing: the API is not in production mode (MODE=$MODE DB=$DB)"; exit 1; }
pg() { docker exec traced-postgres psql -U postgres -d traced -v ON_ERROR_STOP=1 -At -F ' | ' -c "$1"; }

echo "== API image $(docker inspect -f '{{.Config.Image}}' traced-api); registrations in production: $(pg "select count(*) from registrations")"
echo "== latest registrations (created UTC | tracking ID | status | method | branch | product | relationship-free summary):"
pg "select to_char(r.created_at, 'YYYY-MM-DD HH24:MI:SS'), coalesce(r.tracking_id, '-'), r.status, r.collection_method, coalesce(b.code || ' ' || b.name_en, '-'), r.product
      from registrations r left join collection_branches b on b.id = coalesce(r.branch_id, r.preferred_branch_id) order by r.created_at desc limit 3" | sed 's/^/  /'
R=$(pg "select id from registrations order by created_at desc limit 1")
[ -n "$R" ] || { echo "no registration found"; exit 0; }
echo "== latest registration $R"
echo "  branch active/authorised: $(pg "select b.active || ' / collection=' || b.traced_collection || ' dropoff=' || b.traced_dropoff || ' / partner ' || p.code || ' active=' || p.active from registrations r join collection_branches b on b.id = coalesce(r.branch_id, r.preferred_branch_id) join partners p on p.id = b.partner_id where r.id = '$R'")"
echo "  QR tokens (status | created UTC):"
pg "select status, to_char(created_at, 'YYYY-MM-DD HH24:MI:SS') from customer_qr_tokens where registration_id = '$R' order by created_at" | sed 's/^/    /'
echo "  emails (kind | status | attempts | provider | sent UTC | last error):"
pg "select kind, status, attempts, coalesce(provider, '-'), coalesce(to_char(sent_at, 'YYYY-MM-DD HH24:MI:SS'), '-'), coalesce(left(last_error, 120), '-') from email_outbox where registration_id = '$R' order by created_at" | sed 's/^/    /'
echo "  consent acceptance (pack | version | pack status | signer role | locale | declaration items | signed UTC | tracking ID on consent):"
pg "select v.reference, v.version, v.status, oc.signer_role, oc.locale, oc.declaration_items::text, to_char(oc.signed_at, 'YYYY-MM-DD HH24:MI:SS'), coalesce(oc.tracking_id, '-')
      from order_consents oc join consent_pack_versions v on v.id = oc.pack_version_id where oc.registration_id = '$R' order by oc.signed_at" | sed 's/^/    /'
echo "  consents at signing (C1-C4 required | O1 O2 O3 optional | evidence hash stored | signature method):"
pg "select c1 and c2 and c3 and c4, o1 || ' ' || o2 || ' ' || o3, length(evidence_sha256) = 32, signature_method from order_consents where registration_id = '$R'" | sed 's/^/    /'
echo "  later consent changes (item | value | channel; empty = none since signing):"
pg "select e.item, e.value, e.channel from consent_choice_events e join order_consents oc on oc.id = e.order_consent_id where oc.registration_id = '$R' order by e.created_at, e.item" | sed 's/^/    /'
echo "  questionnaire sections (section | pack version | complete | blocks collection):"
pg "select q.section, v.version, q.complete, q.blocks_collection from questionnaire_answers q join consent_pack_versions v on v.id = q.pack_version_id where q.registration_id = '$R' order by q.created_at" | sed 's/^/    /'
echo "  audit for this registration (UTC | action | outcome | role):"
pg "select to_char(occurred_at, 'YYYY-MM-DD HH24:MI:SS'), action, outcome, coalesce(actor_role, '-') from audit_logs where target_id = '$R' or metadata->>'registrationId' = '$R' order by chain_seq" | sed 's/^/    /'
echo "== audit chain check (NULL = intact): $(pg "select coalesce(audit_verify_chain()::text, 'intact')")"
exit 0
