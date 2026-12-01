#!/bin/bash
# TRACED VM: READ-ONLY status of a laboratory-handoff run (vm_51) by its stamp: helper accounts, the kit and order it
# created and their custody state, and the owner lab account's laboratory assignment. Changes nothing.
# Usage (root): vm_53_labprep_status.sh <stamp> [owner-lab-email]
set -uo pipefail
STAMP="$1"; OWNER="${2:-}"; [[ "$STAMP" =~ ^[a-z0-9]{4,12}$ ]] || { echo "bad stamp"; exit 2; }
[ -z "$OWNER" ] || [[ "$OWNER" =~ ^[a-z0-9._+-]+@[a-z0-9.-]+$ ]] || { echo "bad email"; exit 2; }
. /etc/traced/api.conf; [ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: not preview"; exit 1; }
q() { docker exec traced-postgres psql -U postgres -d traced_preview -At -F ' | ' -c "$1"; }
echo "== still running: $(docker ps --format '{{.Command}}' | grep -c lab-handoff-sample)"
echo "== helper accounts: email | status"; q "select email, status from users where email like 'labprep-%-$STAMP@preview.tracedmena.test' order by email"
echo "== order(s) of the helper customer: order | status | kit | sample status | laboratory"
q "select r.tracking_id, r.status, coalesce(k.kit_code,'-'), coalesce(s.status,'-'), coalesce(l.code,'-') from registrations r join users u on u.id = r.account_user_id
     left join samples s on s.registration_id = r.id left join kits k on k.id = s.kit_ref left join laboratories l on l.id = s.laboratory_id
    where u.email = 'labprep-customer-$STAMP@preview.tracedmena.test'"
echo "== kit batch for the run: kit | status"; q "select k.kit_code, k.status from kits k join kit_batches b on b.id = k.batch_id where b.note like 'Laboratory handoff test kit%' order by k.kit_seq"
[ -n "$OWNER" ] && echo "== owner lab assignments: $(q "select coalesce(string_agg(l.code, ','), '(none)') from staff_lab_assignments a join laboratories l on l.id = a.laboratory_id join users u on u.id = a.user_id where u.email = '$OWNER' and a.revoked_at is null")"
