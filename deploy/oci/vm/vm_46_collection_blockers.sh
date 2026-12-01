#!/bin/bash
# TRACED VM: READ-ONLY diagnosis of "Collection eligibility: Blocked" on the RESTRICTED PILOT. For every collection
# session opened in the last 36 hours: order ID, staff account, method, order status and each eligibility input as a
# flag. No names, dates of birth, answers, documents or tokens are printed.
set -euo pipefail
. /etc/traced/api.conf; [ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: not preview"; exit 1; }
q() { docker exec traced-postgres psql -U postgres -d traced_preview -At -F ' | ' -c "$1"; }
echo "== sessions: opened (Riyadh) | order | staff | method | order status | consent pack | consent withdrawn | sample Q complete | residence Q | hair-product block | kit linked | partner ref | patient identity | guardian identity | relationship | open sample"
q "select to_char(cs.created_at at time zone 'Asia/Riyadh','MM-DD HH24:MI'), r.tracking_id, su.email, r.collection_method, r.status,
          (oc.id is not null),
          exists (select 1 from consent_choice_events e where e.order_consent_id = oc.id and e.item like 'C%' and not e.value),
          coalesce((select a.complete from questionnaire_answers a where a.registration_id = r.id and a.section = 'sample' order by a.id desc limit 1)::text, 'none'),
          exists (select 1 from questionnaire_answers a where a.registration_id = r.id and a.section = 'residence'),
          coalesce((select a.blocks_collection from questionnaire_answers a where a.registration_id = r.id and a.section = 'sample' order by a.id desc limit 1)::text, 'none'),
          exists (select 1 from kit_assignments ka where ka.registration_id = r.id and ka.released_at is null),
          exists (select 1 from order_partner_refs x where x.registration_id = r.id and x.superseded_at is null),
          coalesce((select v.status || '/' || v.method from identity_verifications v where v.collection_session_id = cs.id and v.subject = 'patient' order by v.id desc limit 1), 'none'),
          coalesce((select v.status || '/' || v.method from identity_verifications v where v.collection_session_id = cs.id and v.subject = 'guardian' order by v.id desc limit 1), 'none'),
          p.relationship,
          exists (select 1 from samples s where s.registration_id = r.id and s.status <> 'rejected')
     from collection_sessions cs join registrations r on r.id = cs.registration_id join users su on su.id = cs.staff_user_id
     join patients p on p.id = r.patient_id left join order_consents oc on oc.registration_id = r.id
    where cs.created_at > now() - interval '36 hours' order by cs.created_at desc limit 40"
echo "== identity methods in use on the pilot (all time): method | status | count"
q "select method, status, count(*) from identity_verifications group by 1, 2 order by 1, 2"
