#!/bin/bash
# TRACED VM: READ-ONLY account counts on the pilot database traced_preview (no emails, no secrets).
# Usage (root): vm_55_account_counts.sh
set -euo pipefail
. /etc/traced/api.conf
[ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: not preview"; exit 1; }
q() { docker exec traced-postgres psql -U postgres -d traced_preview -At -F ' | ' -c "SET default_transaction_read_only = on;" -c "$1" | grep -v '^SET$'; }
echo "== all accounts | synthetic (@preview.tracedmena.test) | other domains"
q "select count(*), count(*) filter (where email like '%@preview.tracedmena.test'), count(*) filter (where email not like '%@preview.tracedmena.test') from users"
echo "== synthetic accounts by kind (uat-* fixed UAT accounts vs automated journey/seed accounts) | active"
q "select case when email like 'uat-%' then 'uat-* (fixed UAT)' else 'automated journey/seed' end, count(*), count(*) filter (where status='active') from users where email like '%@preview.tracedmena.test' group by 1 order by 1"
echo "== synthetic accounts created per day (Riyadh)"
q "select to_char(created_at at time zone 'Asia/Riyadh','YYYY-MM-DD'), count(*) from users where email like '%@preview.tracedmena.test' group by 1 order by 1"
echo "== fixed UAT accounts (local part | roles | status | password set | last login)"
q "select split_part(u.email,'@',1), coalesce(string_agg(ur.role_key, ',' order by ur.role_key),'(none)'), u.status, (u.password_hash is not null),
          coalesce(to_char(u.last_login_at at time zone 'Asia/Riyadh','YYYY-MM-DD'),'never')
     from users u left join user_roles ur on ur.user_id = u.id
    where u.email like 'uat-%@preview.tracedmena.test' group by u.id order by 1"
