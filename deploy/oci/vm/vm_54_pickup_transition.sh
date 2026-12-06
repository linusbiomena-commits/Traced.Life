#!/bin/bash
# TRACED VM: READ-ONLY transition inventory for D16 (migration 0026, LinusBio MENA physical pickup) on the PILOT
# database traced_preview. Lists samples waiting at a partner (ready_for_dispatch), legacy domestic dispatches
# (dispatched_to_mena) and pickups, and confirms that no pickup event exists for a legacy dispatch. Writes nothing
# (read-only transaction). Kit IDs only; no patient data.
# Usage (root): vm_54_pickup_transition.sh
set -euo pipefail
. /etc/traced/api.conf
[ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: API is not in preview mode on traced_preview"; exit 1; }
q() { docker exec traced-postgres psql -U postgres -d traced_preview -At -v ON_ERROR_STOP=1 \
        -c "SET default_transaction_read_only = on;" -c "$1"; }
echo "== migrations: $(q "select string_agg(left(version,4), ',' order by version) from schema_migrations")"
echo "== samples by pre-lab logistics status (status|count)"
q "select status, count(*) from samples where status in ('ready_for_dispatch','dispatched_to_mena','picked_up_from_partner','received_at_mena') group by 1 order by 1"
echo "== waiting at a partner: ready_for_dispatch (kit|branch|since|condition on the ready event)"
q "select k.kit_code, b.code, to_char(s.status_changed_at at time zone 'Asia/Riyadh','YYYY-MM-DD HH24:MI'),
          coalesce((select e.condition from custody_events e where e.sample_id = s.id and e.to_status = 'ready_for_dispatch'
                     order by e.id desc limit 1), '(none)')
     from samples s join kits k on k.id = s.kit_ref join collection_branches b on b.id = s.branch_id
    where s.status = 'ready_for_dispatch' order by s.status_changed_at"
echo "== legacy domestic dispatches still in transit: dispatched_to_mena (kit|branch|since)"
q "select k.kit_code, b.code, to_char(s.status_changed_at at time zone 'Asia/Riyadh','YYYY-MM-DD HH24:MI')
     from samples s join kits k on k.id = s.kit_ref join collection_branches b on b.id = s.branch_id
    where s.status = 'dispatched_to_mena' order by s.status_changed_at"
echo "== pickup events recorded for samples that had a legacy dispatch_to_mena event (must be 0 unless picked up after 0026)"
q "select count(*) from custody_events p where p.to_status = 'picked_up_from_partner'
      and exists (select 1 from custody_events d where d.sample_id = p.sample_id and d.to_status = 'dispatched_to_mena')"
echo "== pickup events / acknowledgements in total"
q "select (select count(*) from custody_events where to_status = 'picked_up_from_partner'), (select count(*) from custody_handover_acknowledgements)"
