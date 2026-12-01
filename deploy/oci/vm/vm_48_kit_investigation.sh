#!/bin/bash
# TRACED VM: READ-ONLY investigation of permanent kits on the RESTRICTED PILOT (owner request, 1 Dec 2026).
# Arguments: Kit IDs (TRC-SA-00001 ...). Prints kit lifecycle, kit events, linked order, sample custody and the sample's
# destination laboratory vs. laboratory assignments. No names, birth data, answers or tokens. Changes nothing.
set -uo pipefail
. /etc/traced/api.conf; [ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: not preview"; exit 1; }
q() { docker exec traced-postgres psql -U postgres -d traced_preview -At -F ' | ' -c "$1"; }
echo "== laboratories: code | active | assigned operators"
q "select l.code, l.active, (select string_agg(u.email, ',') from staff_lab_assignments a join users u on u.id = a.user_id where a.laboratory_id = l.id and a.revoked_at is null) from laboratories l order by l.code"
for K in "$@"; do
  [[ "$K" =~ ^TRC-SA-[0-9]{5,}$ ]] || { echo "bad kit id $K"; continue; }
  echo; echo "######## $K"
  echo "== kit: status | partner | branch | status changed (Riyadh)"
  q "select k.status, coalesce(p.code,'-'), coalesce(b.code,'-'), to_char(k.status_changed_at at time zone 'Asia/Riyadh','MM-DD HH24:MI') from kits k left join partners p on p.id = k.partner_id left join collection_branches b on b.id = k.branch_id where k.kit_code = '$K'"
  echo "== kit events: time | event | from -> to | branch | actor role"
  q "select to_char(e.occurred_at at time zone 'Asia/Riyadh','MM-DD HH24:MI'), e.event_type, coalesce(e.from_status,'-') || ' -> ' || coalesce(e.to_status,'-'), coalesce(b.code,'-'), coalesce(e.actor_role,'-')
       from kit_events e join kits k on k.id = e.kit_id left join collection_branches b on b.id = e.branch_id where k.kit_code = '$K' order by e.id"
  echo "== linked orders: order | assigned | released"
  q "select r.tracking_id, to_char(a.assigned_at at time zone 'Asia/Riyadh','MM-DD HH24:MI'), coalesce(to_char(a.released_at at time zone 'Asia/Riyadh','MM-DD HH24:MI'),'-') from kit_assignments a join kits k on k.id = a.kit_id join registrations r on r.id = a.registration_id where k.kit_code = '$K' order by a.id"
  echo "== sample: order | status | destination laboratory | collected (Riyadh)"
  q "select r.tracking_id, s.status, coalesce(l.code,'(none)'), to_char(s.collected_at at time zone 'Asia/Riyadh','MM-DD HH24:MI') from samples s join kits k on k.id = s.kit_ref join registrations r on r.id = s.registration_id left join laboratories l on l.id = s.laboratory_id where k.kit_code = '$K'"
  echo "== custody: time | from -> to | location | actor role | handover (courier/tracking/lab)"
  q "select to_char(e.occurred_at at time zone 'Asia/Riyadh','MM-DD HH24:MI'), coalesce(e.from_status,'-') || ' -> ' || e.to_status, e.location_type, e.actor_role,
            coalesce(e.handover->>'courier','') || ' / ' || coalesce(e.handover->>'shipmentTrackingNumber','') || ' / ' || coalesce(e.handover->>'destinationLaboratory','')
       from custody_events e join samples s on s.id = e.sample_id join kits k on k.id = s.kit_ref where k.kit_code = '$K' order by e.id"
  echo "== lab-side audit for this sample (scans/refusals): time | action | outcome | role"
  q "select to_char(a.occurred_at at time zone 'Asia/Riyadh','MM-DD HH24:MI'), a.action, a.outcome, coalesce(a.actor_role,'-') from audit_logs a
      where a.target_id in (select s.id::text from samples s join kits k on k.id = s.kit_ref where k.kit_code = '$K') and a.occurred_at > now() - interval '2 days' order by a.id" | tail -15
done
