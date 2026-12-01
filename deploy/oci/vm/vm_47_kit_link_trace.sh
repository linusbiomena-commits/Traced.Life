#!/bin/bash
# TRACED VM: READ-ONLY trace of a kit-link attempt on the RESTRICTED PILOT for one order (argument: order ID, e.g.
# TRC-SA-12/26-00035). Prints branch/kit stock, audit action names and API status lines for that collection session.
# No names, answers, documents or tokens are printed.
set -uo pipefail
. /etc/traced/api.conf; [ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: not preview"; exit 1; }
ORDER="$1"; [[ "$ORDER" =~ ^TRC-SA-[0-9]{2}/[0-9]{2}-[0-9]{5}$ ]] || { echo "bad order id"; exit 1; }
q() { docker exec traced-postgres psql -U postgres -d traced_preview -At -F ' | ' -c "$1"; }
REG=$(q "select id from registrations where tracking_id = '$ORDER'")
echo "== order branch | method | status: $(q "select b.code, r.collection_method, r.status from registrations r join collection_branches b on b.id = r.branch_id where r.id = '$REG'")"
echo "== sessions for the order: id | staff | staff branch active assignments | session branch"
q "select cs.id, su.email, (select string_agg(b2.code, ',') from staff_branch_assignments sa join collection_branches b2 on b2.id = sa.branch_id where sa.user_id = su.id and sa.revoked_at is null), b.code
     from collection_sessions cs join users su on su.id = cs.staff_user_id join collection_branches b on b.id = cs.branch_id where cs.registration_id = '$REG' order by cs.created_at"
echo "== kits at the order's branch by status: $(q "select coalesce(string_agg(status || '=' || n, ', '), 'none') from (select k.status, count(*) n from kits k join registrations r on r.branch_id = k.branch_id where r.id = '$REG' group by 1) x")"
echo "== kit assignments ever for the order: $(q "select count(*) from kit_assignments where registration_id = '$REG'")"
echo "== audit actions on the order (last 36 h): time | action | actor role"
q "select to_char(occurred_at at time zone 'Asia/Riyadh', 'HH24:MI:SS'), action, outcome, coalesce(actor_role, '-'), coalesce(metadata->>'code', metadata->>'reason', '') from audit_logs
    where occurred_at > now() - interval '36 hours' and (target_id = '$REG' or target_id in (select id::text from collection_sessions where registration_id = '$REG') or metadata::text like '%$REG%') order by id" 2>&1 | tail -40
echo "== API lines for this order's sessions (container lifetime): method path status"
for s in $(q "select id from collection_sessions where registration_id = '$REG'"); do docker logs traced-api 2>&1 | grep "$s" | grep -oE '"(method|path|status)":"?[^,"]*' | paste -d' ' - - - | tail -30; done
