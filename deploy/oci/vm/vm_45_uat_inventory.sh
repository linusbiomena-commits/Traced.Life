#!/bin/bash
# TRACED VM: READ-ONLY inventory of the synthetic UAT accounts (uat-*@preview.tracedmena.test) and their orders on the
# RESTRICTED PILOT. Synthetic data only: addresses are fixed test addresses; no password hashes, secrets or tokens.
# Used when vm_38 refuses because the uat-* accounts already exist (it never deletes or recreates them).
set -euo pipefail
. /etc/traced/api.conf; [ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: not preview"; exit 1; }
q() { docker exec traced-postgres psql -U postgres -d traced_preview -At -F ' | ' -c "$1"; }
echo "== uat accounts: email | roles | status | password set | MFA enrolled | customer ID | created (Riyadh) | last login (Riyadh)"
q "select u.email, coalesce((select string_agg(role_key, ',' order by role_key) from user_roles r where r.user_id = u.id), '-'),
          u.status, (u.password_hash is not null), (u.mfa_enabled_at is not null), coalesce(u.customer_code, '-'),
          to_char(u.created_at at time zone 'Asia/Riyadh', 'YYYY-MM-DD HH24:MI'),
          coalesce(to_char(u.last_login_at at time zone 'Asia/Riyadh', 'YYYY-MM-DD HH24:MI'), '-')
     from users u where u.email like 'uat-%@preview.tracedmena.test' order by u.created_at, u.email"
echo "== uat orders: order ID | account | patient relationship | order status | kit IDs (current/all) | quarantined samples | partner ID | LIS ID | reports"
q "select coalesce(g.tracking_id, '-'), u.email, p.relationship, g.status,
          coalesce((select string_agg(k.kit_code || ':' || s.status, ',' order by s.created_at) from samples s join kits k on k.id = s.kit_ref where s.registration_id = g.id), '-'),
          (select count(*) from samples s where s.registration_id = g.id and s.legacy_quarantined_at is not null),
          coalesce((select string_agg(x.external_ref, ',') from order_partner_refs x where x.registration_id = g.id and x.superseded_at is null), '-'),
          coalesce((select string_agg(a.lis_id, ',') from lab_accessions a join samples s on s.id = a.sample_id where s.registration_id = g.id and a.superseded_at is null), '-'),
          (select count(*) from report_files f join samples s on s.id = f.sample_id where s.registration_id = g.id)
     from registrations g join users u on u.id = g.account_user_id join patients p on p.id = g.patient_id
    where u.email like 'uat-%@preview.tracedmena.test' order by g.created_at"
echo "== captured reset mails for uat-* (count only): $(ls /var/lib/traced/devmail/*-reset_password-*.txt 2>/dev/null | xargs -r head -qn1 | grep -c '^To: uat-' || true)"
