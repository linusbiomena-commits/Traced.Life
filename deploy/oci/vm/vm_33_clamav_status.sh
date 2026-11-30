#!/bin/bash
# TRACED VM (Phase 9, PILOT): read-only status of the ClamAV container (diagnostics; changes nothing).
# Usage (root): vm_33_clamav_status.sh
set -uo pipefail
docker ps -a --filter name=traced-clamav --format '{{.Names}} {{.Status}} {{.Image}}'
echo "restarts: $(docker inspect traced-clamav --format '{{.RestartCount}}' 2>/dev/null) oom-killed: $(docker inspect traced-clamav --format '{{.State.OOMKilled}}' 2>/dev/null) exit: $(docker inspect traced-clamav --format '{{.State.ExitCode}}' 2>/dev/null)"
echo "== signature directory"; ls -la /var/lib/traced/clamav-db 2>&1 | head -20
echo "== processes in the container"; docker top traced-clamav 2>&1 | head -10
echo "== last log lines"; docker logs --tail 60 traced-clamav 2>&1 | cut -c1-200
echo "== memory"; free -m | sed -n 1,2p; docker stats --no-stream --format '{{.Name}} cpu={{.CPUPerc}} mem={{.MemUsage}}' | sort
