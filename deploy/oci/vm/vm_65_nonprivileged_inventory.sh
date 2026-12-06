#!/bin/bash
# TRACED VM: READ-ONLY inventory of NON-privileged accounts (customers, partner staff, home-visit coordinators,
# laboratory operators, MENA inventory, report reviewers, physicians, partner report viewers/downloaders) on the
# PILOT database traced_preview. Changes nothing (read-only transaction). Classification:
#   fixed_uat           uat-* accounts on the shared-password allowlist (kept for manual acceptance testing)
#   disposable_journey  <name>-<8-digit run id>@preview.tracedmena.test (created by an automated journey run)
#   other_synthetic     any other address on a reserved test domain (seeded or ad hoc test accounts)
#   real_domain         any other address: only the owner can classify it (never touched by automation)
# Flags: reserved_kit (has a registration linked to the reserved owner test kit TRC-SA-00115), open_registration
# (a registration that has not reached a final state). Keep the output in the private evidence folder only.
# Usage (root): vm_65_nonprivileged_inventory.sh
set -euo pipefail
. /etc/traced/api.conf
[ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: not preview"; exit 1; }
q() { docker exec traced-postgres psql -U postgres -d traced_preview -At -F ' | ' -c "SET default_transaction_read_only = on;" -c "$1" | grep -v '^SET$'; }
SYN="(u.email ~ '\.(test|example|invalid|localhost)\$' OR u.email ~ '@([a-z0-9-]+\.)*example\.(com|net|org)\$')"
FIXED="('uat-admin','uat-auditor','uat-collector','uat-coordinator','uat-customer','uat-lab','uat-mena','uat-partner-downloader','uat-partner-other-branch','uat-partner-viewer','uat-physician','uat-releaser','uat-reviewer','uat-admin-u1128','uat-auditor-u1128','uat-collector-u1128','uat-customer-u1128','uat-lab-u1128','uat-lab2-u1128')"
CLS="CASE WHEN NOT $SYN THEN 'real_domain'
          WHEN split_part(u.email,'@',1) IN $FIXED THEN 'fixed_uat'
          WHEN u.email ~ '^[a-z0-9-]+-[0-9]{8}@preview\.tracedmena\.test\$' THEN 'disposable_journey'
          ELSE 'other_synthetic' END"
BASE="WITH np AS (
  SELECT u.id, u.email, u.status, u.created_at, u.last_login_at, $CLS AS cat,
         coalesce(string_agg(DISTINCT ur.role_key, ',' ORDER BY ur.role_key), 'customer?') AS roles
    FROM users u LEFT JOIN user_roles ur ON ur.user_id = u.id
   WHERE u.id NOT IN (SELECT user_id FROM user_roles WHERE role_key IN ('super_admin','admin','auditor'))
   GROUP BY u.id),
 regs AS (
  SELECT r.account_user_id AS uid, count(*) AS n,
         count(*) FILTER (WHERE r.status NOT IN ('report_available','cancelled','rejected')) AS open_n,
         bool_or(EXISTS (SELECT 1 FROM samples s JOIN kits k ON k.id = s.kit_ref WHERE s.registration_id = r.id AND k.kit_code = 'TRC-SA-00115')) AS reserved
    FROM registrations r GROUP BY r.account_user_id),
 acts AS (SELECT actor_user_id AS uid, count(*) AS n, max(occurred_at) AS last FROM audit_logs GROUP BY actor_user_id)"
echo "== totals: role(s) | category | status | accounts | with registrations | open registrations | reserved kit"
q "$BASE SELECT np.roles, np.cat, np.status, count(*), count(regs.uid), coalesce(sum(regs.open_n),0), count(*) FILTER (WHERE regs.reserved)
     FROM np LEFT JOIN regs ON regs.uid = np.id GROUP BY 1,2,3 ORDER BY 2,1,3"
echo "== totals by category and status"
q "$BASE SELECT cat, status, count(*) FROM np GROUP BY 1,2 ORDER BY 1,2"
echo "== real-domain and other_synthetic accounts (owner to classify): email | roles | status | created | last login | registrations | audited actions | last action"
q "$BASE SELECT np.email, np.roles, np.status, to_char(np.created_at,'YYYY-MM-DD'), coalesce(to_char(np.last_login_at,'YYYY-MM-DD'),'never'),
          coalesce(regs.n,0), coalesce(acts.n,0), coalesce(to_char(acts.last,'YYYY-MM-DD'),'never')
     FROM np LEFT JOIN regs ON regs.uid = np.id LEFT JOIN acts ON acts.uid = np.id
    WHERE np.cat IN ('real_domain','other_synthetic') ORDER BY np.cat, np.email"
echo "== fixed UAT accounts: email | roles | status | last login"
q "$BASE SELECT email, roles, status, coalesce(to_char(last_login_at,'YYYY-MM-DD'),'never') FROM np WHERE cat = 'fixed_uat' ORDER BY email"
echo "== disposable journey accounts (ACTIVE): email | roles | created | last login | registrations | open | reserved kit"
q "$BASE SELECT np.email, np.roles, to_char(np.created_at,'YYYY-MM-DD'), coalesce(to_char(np.last_login_at,'YYYY-MM-DD'),'never'), coalesce(regs.n,0), coalesce(regs.open_n,0), coalesce(regs.reserved,false)
     FROM np LEFT JOIN regs ON regs.uid = np.id WHERE np.cat = 'disposable_journey' AND np.status = 'active' ORDER BY np.created_at, np.email"
