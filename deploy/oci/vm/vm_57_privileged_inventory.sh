#!/bin/bash
# TRACED VM: READ-ONLY privileged-account inventory (security hardening) on the PILOT database traced_preview.
# Lists every account holding super_admin, admin or auditor with status, MFA, last sign-in, audited actions and the
# same classification as server/src/cli/privileged-accounts.ts. Changes nothing (read-only transaction).
# Real-domain e-mail addresses are printed because only the owner can classify them: keep the output in the private
# evidence folder, never in the repository.
# Usage (root): vm_57_privileged_inventory.sh
set -euo pipefail
. /etc/traced/api.conf
[ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: not preview"; exit 1; }
q() { docker exec traced-postgres psql -U postgres -d traced_preview -At -F ' | ' -c "SET default_transaction_read_only = on;" -c "$1" | grep -v '^SET$'; }
SYN="(u.email ~ '\.(test|example|invalid|localhost)\$' OR u.email ~ '@([a-z0-9-]+\.)*example\.(com|net|org)\$')"
CLS="CASE WHEN NOT $SYN THEN 'real_domain_owner_to_confirm'
          WHEN split_part(u.email,'@',1) LIKE 'uat-seed-%' THEN 'seed_admin'
          WHEN split_part(u.email,'@',1) IN ('uat-admin','uat-auditor','uat-admin-u1128','uat-auditor-u1128') AND NOT bool_or(ur.role_key='super_admin') THEN 'fixed_uat'
          ELSE 'temporary_synthetic' END"
echo "== privileged accounts: email | roles | status | created | last login | MFA | audited actions | last action | category"
q "SELECT u.email, string_agg(DISTINCT ur.role_key, ',' ORDER BY ur.role_key), u.status, to_char(u.created_at,'YYYY-MM-DD'),
          coalesce(to_char(u.last_login_at,'YYYY-MM-DD'),'never'), CASE WHEN u.mfa_enabled_at IS NULL THEN 'no' ELSE 'yes' END,
          (SELECT count(*) FROM audit_logs a WHERE a.actor_user_id = u.id),
          coalesce((SELECT to_char(max(a.occurred_at),'YYYY-MM-DD') FROM audit_logs a WHERE a.actor_user_id = u.id),'never'),
          $CLS
     FROM users u JOIN user_roles ur ON ur.user_id = u.id
    WHERE u.id IN (SELECT user_id FROM user_roles WHERE role_key IN ('super_admin','admin','auditor'))
    GROUP BY u.id ORDER BY u.status, 9, u.email"
echo "== totals by category and status (role | category | status | accounts | without MFA)"
q "WITH p AS (SELECT u.id, u.status, u.mfa_enabled_at, $CLS AS cat, bool_or(ur.role_key='super_admin') sa, bool_or(ur.role_key='admin') ad, bool_or(ur.role_key='auditor') au
              FROM users u JOIN user_roles ur ON ur.user_id = u.id
             WHERE u.id IN (SELECT user_id FROM user_roles WHERE role_key IN ('super_admin','admin','auditor')) GROUP BY u.id)
   SELECT CASE WHEN sa THEN 'super_admin' WHEN ad THEN 'admin' ELSE 'auditor' END, cat, status, count(*), count(*) FILTER (WHERE mfa_enabled_at IS NULL)
     FROM p GROUP BY 1,2,3 ORDER BY 1,2,3"
