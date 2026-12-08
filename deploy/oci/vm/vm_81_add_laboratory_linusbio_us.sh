#!/bin/bash
# TRACED VM (8 Dec 2026, owner in chat: "yes add the linusbio us"): add the US LinusBio laboratory to the PRODUCTION
# database so LinusBio MENA can choose it as the destination of an international shipment. Production started with no
# laboratories (the portal has no "add laboratory" screen yet).
#   * one row in `laboratories` (code LINUSBIO-US, name "LinusBio US", country US, active), one audit row
#     (laboratory.created, actor "system"); one transaction; idempotent (an existing LINUSBIO-US is left unchanged);
#   * nothing else is changed or deleted; no schema change; fixed values, no arguments are put into SQL.
# Usage (root): vm_81_add_laboratory_linusbio_us.sh dry-run|apply
set -euo pipefail
ACT="${1:-}"
case "$ACT" in dry-run|apply) ;; *) echo "refusing: action must be dry-run or apply"; exit 2;; esac
. /etc/traced/api.conf
[ "$DB" = traced ] && [ "$MODE" = production ] || { echo "refusing: the API is not on the production database (DB=$DB MODE=$MODE)"; exit 1; }
pg() { docker exec -i traced-postgres psql -U postgres -d traced -v ON_ERROR_STOP=1 -At -F ' | ' "$@"; }
echo "-- before: laboratories (code | name | country | active)"; pg -c "SELECT code, name, country, active FROM laboratories ORDER BY code"
END="ROLLBACK"; [ "$ACT" = apply ] && END="COMMIT"
pg <<SQL
BEGIN;
WITH ins AS (
  INSERT INTO laboratories (code, name, country) VALUES ('LINUSBIO-US', 'LinusBio US', 'US')
  ON CONFLICT (code) DO NOTHING RETURNING id
)
INSERT INTO audit_logs (actor_role, action, outcome, target_type, target_id, user_agent, metadata)
SELECT 'system', 'laboratory.created', 'success', 'laboratory', id::text, 'vm_81_add_laboratory',
       jsonb_build_object('code', 'LINUSBIO-US', 'country', 'US', 'reason', 'Owner approval 8 Dec 2026: destination laboratory for international shipments')
  FROM ins;
SELECT 'in transaction: ' || code || ' | ' || name || ' | ' || country || ' | active=' || active FROM laboratories WHERE code = 'LINUSBIO-US';
$END;
SQL
echo "-- $ACT done ($END)"
echo "-- after: laboratories (code | name | country | active)"; pg -c "SELECT code, name, country, active FROM laboratories ORDER BY code"
echo "-- audit rows laboratory.created: $(pg -c "SELECT count(*) FROM audit_logs WHERE action = 'laboratory.created'")"
echo "-- audit chain first broken row (NULL = intact): $(pg -c "SELECT coalesce(audit_verify_chain()::text, 'NULL')")"
