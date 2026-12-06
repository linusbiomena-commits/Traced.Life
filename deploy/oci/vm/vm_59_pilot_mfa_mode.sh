#!/bin/bash
# TRACED VM: DEPRECATED. Two-step verification is optional for every role by owner decision (6 Dec 2026), made
# permanent by migration 0028: accounts that turned it on must always verify; nobody is forced to enrol.
# "mandatory" is REFUSED. "optional" is kept only to restore the pilot setting on images built before 0028
# (from 0028 on, PILOT_MFA_OPTIONAL has no effect).
# Usage (root): vm_59_pilot_mfa_mode.sh optional
set -euo pipefail
case "${1:-}" in
  optional) VAL=true;;
  mandatory) echo "refusing: mandatory two-step verification is not approved (two-step is optional for every role)"; exit 2;;
  *) echo "usage: vm_59_pilot_mfa_mode.sh optional"; exit 2;;
esac
. /etc/traced/api.conf
[ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: not the pilot (preview on traced_preview)"; exit 1; }
GEN=/usr/local/sbin/traced-api-env
# One-time: let the env generator read the setting from api.conf instead of a fixed "true".
if grep -q 'echo "PILOT_MFA_OPTIONAL=true"' "$GEN"; then
  sed -i 's/echo "PILOT_MFA_OPTIONAL=true"/echo "PILOT_MFA_OPTIONAL=${PILOT_MFA_OPTIONAL:-true}"/' "$GEN"
fi
grep -q 'PILOT_MFA_OPTIONAL=${PILOT_MFA_OPTIONAL:-true}' "$GEN" || { echo "env generator not in the expected form; nothing changed"; exit 1; }
echo "previous: $(grep -E '^PILOT_MFA_OPTIONAL=' /run/traced/api.env || echo 'PILOT_MFA_OPTIONAL=(unset)')"
if grep -q '^PILOT_MFA_OPTIONAL=' /etc/traced/api.conf; then sed -i "s/^PILOT_MFA_OPTIONAL=.*/PILOT_MFA_OPTIONAL=$VAL/" /etc/traced/api.conf
else echo "PILOT_MFA_OPTIONAL=$VAL" >> /etc/traced/api.conf; fi
systemctl restart traced-api.service
for i in $(seq 1 30); do
  if docker exec traced-api node -e "fetch('http://127.0.0.1:8080/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then
    echo "healthy after ${i}x2s; now: $(grep -E '^PILOT_MFA_OPTIONAL=' /run/traced/api.env)"
    exit 0
  fi
  sleep 2
done
echo "NOT healthy: run vm_59_pilot_mfa_mode.sh optional to roll back"; docker logs --tail 20 traced-api 2>&1 | grep -v -i secret; exit 1
