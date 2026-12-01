#!/bin/bash
# TRACED VM: READ-ONLY laboratory access check on the RESTRICTED PILOT (owner request, 1 Dec 2026).
#  - accounts that can open the laboratory portal (permission custody.record_lab): roles, status, password set, MFA,
#    last sign-in, laboratory assignments;
#  - what is currently routed to DEV-LAB-01 and awaiting receipt;
#  - laboratory-side requests and sign-ins in the last 3 hours (who, outcome). No names, tokens or patient data.
set -uo pipefail
. /etc/traced/api.conf; [ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: not preview"; exit 1; }
q() { docker exec traced-postgres psql -U postgres -d traced_preview -At -F ' | ' -c "$1"; }
echo "== accounts with laboratory portal access (non-throwaway): email | roles | status | password | MFA | last sign-in (Riyadh) | laboratories"
q "select u.email, string_agg(distinct r.role_key, ','), u.status, (u.password_hash is not null), (u.mfa_enabled_at is not null),
          coalesce(to_char(u.last_login_at at time zone 'Asia/Riyadh','MM-DD HH24:MI'),'-'),
          coalesce((select string_agg(l.code, ',') from staff_lab_assignments a join laboratories l on l.id = a.laboratory_id where a.user_id = u.id and a.revoked_at is null), '(none)')
     from users u join user_roles r on r.user_id = u.id join role_permissions p on p.role_key = r.role_key and p.permission_key = 'custody.record_lab'
    where u.email not similar to '(lab|lab-other|admin|superadmin|collector|p9|labprep)-%' and u.email not like '%-1130%' and u.email not like '%-1201%'
    group by u.id order by u.last_login_at desc nulls last limit 25"
echo "== awaiting receipt at DEV-LAB-01 (dispatched / in transit): kit | order | status | dispatched (Riyadh) | via"
q "select k.kit_code, r.tracking_id, s.status, to_char(e.occurred_at at time zone 'Asia/Riyadh','MM-DD HH24:MI'), coalesce(e.handover->>'handedOverBy','-')
     from samples s join kits k on k.id = s.kit_ref join registrations r on r.id = s.registration_id join laboratories l on l.id = s.laboratory_id
     left join lateral (select occurred_at, handover from custody_events x where x.sample_id = s.id and x.to_status = 'dispatched' order by x.id desc limit 1) e on true
    where l.code = 'DEV-LAB-01' and s.status in ('dispatched', 'in_transit') order by e.occurred_at desc limit 20"
echo "== last 3 h: sign-ins and laboratory requests by non-synthetic or uat-* accounts: time | action | outcome | role | account"
q "select to_char(a.occurred_at at time zone 'Asia/Riyadh','HH24:MI:SS'), a.action, a.outcome, coalesce(a.actor_role,'-'), coalesce(u.email,'-')
     from audit_logs a left join users u on u.id = a.actor_user_id
    where a.occurred_at > now() - interval '3 hours'
      and (u.email not like '%@preview.tracedmena.test' or u.email like 'uat-%')
      and (a.action like 'auth.%' or a.action like 'sample.%' or a.action like 'custody.%' or a.action like 'lab%' or a.actor_role = 'lab_operator')
    order by a.id" | tail -40
