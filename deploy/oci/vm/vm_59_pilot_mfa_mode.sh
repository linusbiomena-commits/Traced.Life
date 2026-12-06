#!/bin/bash
# TRACED VM: switch two-step verification on the PILOT between "optional for accounts that have not enrolled"
# (PILOT_MFA_OPTIONAL=true, the 28 Nov 2026 pilot setting) and "mandatory for every staff role" (false, the same
# behaviour production always has). OWNER APPROVAL REQUIRED. Run only after the owner's own super-admin account has
# enrolled an authenticator and saved its recovery codes (Admin → Settings → Two-step verification).
# Effect of "mandatory": every staff account must set up two-step at its next sign-in (it is taken to the setup page;
# not locked out) and protected operations are refused until it has. Customers are unaffected.
# Rollback: run again with "optional".
# Usage (root): vm_59_pilot_mfa_mode.sh mandatory|optional
set -euo pipefail
case "${1:-}" in mandatory) VAL=false;; optional) VAL=true;; *) echo "usage: vm_59_pilot_mfa_mode.sh mandatory|optional"; exit 2;; esac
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
