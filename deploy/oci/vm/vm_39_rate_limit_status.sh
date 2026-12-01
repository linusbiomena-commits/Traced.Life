#!/bin/bash
# TRACED VM: READ-ONLY view of current per-IP rate-limit counters on the restricted pilot (traced_preview).
# Prints key prefixes and counts only (IP addresses are masked). Usage (root): vm_39_rate_limit_status.sh
set -euo pipefail
. /etc/traced/api.conf
[ "$MODE" = preview ] || { echo "refusing: not preview"; exit 1; }
docker exec traced-postgres psql -U postgres -d traced_preview -Atc \
  "select split_part(key, ':', 1) || ':' || split_part(key, ':', 2) || ':' || left(md5(split_part(key, ':', 3)), 6), to_char(window_start at time zone 'Asia/Riyadh','HH24:MI'), count
     from rate_limits where key like '%:ip:%' and window_start > now() - interval '2 hours' order by count desc limit 15"
