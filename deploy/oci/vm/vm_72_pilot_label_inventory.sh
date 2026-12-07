#!/bin/bash
# TRACED VM: READ-ONLY inventory of the PILOT kits and their printed labels (traced_preview), for the owner's retrieval
# and destruction record before production starts again at TRC-SA-00001 (the printed Kit ID text of a pilot label
# equals a production Kit ID; the pilot QR itself is refused by production). Kit IDs, statuses, branch codes and print
# history only: no personal data, no tokens. Writes nothing.
# Usage (root): vm_72_pilot_label_inventory.sh
set -euo pipefail
q() { docker exec traced-postgres psql -U postgres -d traced_preview -v ON_ERROR_STOP=1 -At -F ' | ' -c "$1"; }
echo "== database traced_preview marked: $(q "select environment from deployment_environment")"
echo "== pilot kits: $(q "select count(*) || ' kits, ' || coalesce(min(kit_code), '-') || ' .. ' || coalesce(max(kit_code), '-') from kits")"
echo "== by status (status | kits)"; q "select status, count(*) from kits group by 1 order by 1"
echo "== recorded label prints: $(q "select count(*) || ' prints of ' || count(distinct kit_id) || ' kits, ' || coalesce(to_char(min(printed_at) at time zone 'Asia/Riyadh', 'YYYY-MM-DD'), '-') || ' .. ' || coalesce(to_char(max(printed_at) at time zone 'Asia/Riyadh', 'YYYY-MM-DD'), '-') from kit_label_prints")"
echo "== by label size (size | prints)"; q "select label_size, count(*) from kit_label_prints group by 1 order by 1"
echo "== kits that may exist physically (printed, or moved beyond 'generated') but were never recorded as printed: $(q "select count(*) from kits k where k.status <> 'generated' and not exists (select 1 from kit_label_prints p where p.kit_id = k.id)")"
echo "== every pilot kit that may exist physically (Kit ID | status | branch | recorded prints | first print | last print)"
q "select k.kit_code, k.status, coalesce(b.code, '-'), count(p.id),
          coalesce(to_char(min(p.printed_at) at time zone 'Asia/Riyadh', 'YYYY-MM-DD'), '-'),
          coalesce(to_char(max(p.printed_at) at time zone 'Asia/Riyadh', 'YYYY-MM-DD'), '-')
     from kits k left join kit_label_prints p on p.kit_id = k.id left join collection_branches b on b.id = k.branch_id
    group by k.id, k.kit_seq, k.kit_code, k.status, b.code
   having count(p.id) > 0 or k.status <> 'generated'
    order by k.kit_seq"
echo "== kits never printed and still 'generated' (no physical label expected): $(q "select count(*) from kits k where k.status = 'generated' and not exists (select 1 from kit_label_prints p where p.kit_id = k.id)")"
echo "Note: on-screen label previews (label.svg) are not recorded; a preview printed from the browser would not appear above."
