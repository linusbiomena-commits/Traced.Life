#!/bin/bash
# TRACED VM: READ-ONLY. Laboratory-side requests between two Riyadh times today (default 13:40-15:00): who scanned, with
# what outcome, and whether that account is assigned to a laboratory. No names, tokens or patient data. Changes nothing.
set -uo pipefail
. /etc/traced/api.conf; [ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: not preview"; exit 1; }
FROM="${1:-13:40}"; TO="${2:-15:00}"
[[ "$FROM" =~ ^[0-9]{2}:[0-9]{2}$ && "$TO" =~ ^[0-9]{2}:[0-9]{2}$ ]] || { echo "bad time"; exit 1; }
q() { docker exec traced-postgres psql -U postgres -d traced_preview -At -F ' | ' -c "$1"; }
echo "== lab-side audit (Riyadh $FROM-$TO): time | action | outcome | role | account | account's laboratories"
q "select to_char(a.occurred_at at time zone 'Asia/Riyadh','HH24:MI:SS'), a.action, a.outcome, coalesce(a.actor_role,'-'), coalesce(u.email,'-'),
          coalesce((select string_agg(l.code, ',') from staff_lab_assignments s join laboratories l on l.id = s.laboratory_id where s.user_id = u.id and s.revoked_at is null), '(none)')
     from audit_logs a left join users u on u.id = a.actor_user_id
    where (a.occurred_at at time zone 'Asia/Riyadh')::date = (now() at time zone 'Asia/Riyadh')::date
      and to_char(a.occurred_at at time zone 'Asia/Riyadh','HH24:MI') between '$FROM' and '$TO'
      and (a.actor_role = 'lab_operator' or a.action like 'lab.%' or a.action like 'sample.%') and coalesce(a.actor_role,'') <> 'collection_staff'
    order by a.id" | tail -40
echo "== roles of mohdmz@karama.tech (owner test account): $(q "select coalesce(string_agg(role_key, ','), '-') from user_roles r join users u on u.id = r.user_id where u.email = 'mohdmz@karama.tech'")"
