#!/bin/bash
# TRACED VM (Phase 9 Package 1, RESTRICTED PILOT ONLY): laboratory PDF reports on the existing server.
#   1. encrypted report store /var/lib/traced/reports (owner uid 1000 = "node" in the API image, mode 0700)
#   2. ClamAV daemon container "traced-clamav" on the private docker network (no published port), capped at
#      1.5 GB RAM and 0.8 CPU so it can never starve PostgreSQL or the API; signatures via freshclam
#   3. pilot switches in the API env (PILOT_REPORTS etc.; the API refuses them in production) + volume mount
#   4. restarts the API and prints memory/CPU before and after, so the owner sees the real cost (B6)
# No new cloud resource, no IAM change, no database change. Refuses to run unless the API is in preview mode.
# Usage (root): vm_29_pilot_reports.sh
set -euo pipefail
. /etc/traced/api.conf
[ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: API is not in preview mode on traced_preview"; exit 1; }

echo "== before"; free -m | sed -n 1,2p; df -h / | tail -1
docker stats --no-stream --format '{{.Name}} cpu={{.CPUPerc}} mem={{.MemUsage}}' | sort

# 1. report store
install -d -m 700 -o 1000 -g 1000 /var/lib/traced/reports
echo "report store: $(stat -c '%U:%G %a' /var/lib/traced/reports)"

# 2. ClamAV
# Talks to clamd from inside the API container (same private network; no port is published on the host).
clamd_cmd() { docker exec traced-api node -e "const s=require('net').connect(3310,'traced-clamav');let o='';s.on('data',d=>o+=d);s.on('end',()=>{console.log(o.replace(/\0/g,'').trim())});s.on('error',()=>process.exit(1));s.write('z'+process.argv[1]+'\0')" "$1" 2>/dev/null || true; }
install -d -m 755 /etc/traced/clamav
cat > /etc/traced/clamav/clamd.conf <<'EOF'
Foreground yes
LogTime yes
# The image's start-up script waits for this local socket before it reports ready (no LogFile: the
# image's /dev/stdout is not writable as a log file).
LocalSocket /tmp/clamd.sock
TCPSocket 3310
TCPAddr 0.0.0.0
# Uploads are at most 25 MB; allow some headroom for the stream framing.
StreamMaxLength 30M
MaxFileSize 30M
MaxScanSize 60M
# Keep only one signature set in memory during updates (halves peak RAM on a 4 GB server).
ConcurrentDatabaseReload no
MaxThreads 2
DatabaseDirectory /var/lib/clamav
EOF
install -d -m 755 /var/lib/traced/clamav-db
IMAGE=clamav/clamav-debian:1.4
docker image inspect "$IMAGE" >/dev/null 2>&1 || docker pull -q "$IMAGE"
echo "clamav image: $IMAGE ($(docker image inspect "$IMAGE" --format '{{.Architecture}}'))"
cat > /etc/systemd/system/traced-clamav.service <<EOF
[Unit]
Description=TRACED ClamAV daemon (pilot report virus scan)
After=docker.service
Requires=docker.service
[Service]
Type=oneshot
RemainAfterExit=yes
ExecStartPre=-/usr/bin/docker rm -f traced-clamav
# traced-db is the private, internet-less network shared with PostgreSQL and the API (the API reaches clamd
# there). Signature updates need outbound HTTPS, so ClamAV ALSO joins its own egress-only network; PostgreSQL
# and the API never join it, and no port is published. No report content leaves: clamd only downloads signatures.
ExecStartPre=-/usr/bin/docker network create traced-clamav-egress
ExecStart=/usr/bin/docker run -d --name traced-clamav --restart unless-stopped --network traced-clamav-egress \
  --memory 1536m --memory-swap 1536m --cpus 0.8 \
  -v /etc/traced/clamav/clamd.conf:/etc/clamav/clamd.conf:ro -v /var/lib/traced/clamav-db:/var/lib/clamav $IMAGE
ExecStart=/usr/bin/docker network connect traced-db traced-clamav
ExecStop=/usr/bin/docker rm -f traced-clamav
[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable traced-clamav.service >/dev/null
systemctl restart traced-clamav.service
echo -n "waiting for clamd (first start downloads signatures)"
for i in $(seq 1 90); do
  if clamd_cmd PING | grep -q PONG; then echo " ready after ${i}x10s"; break; fi
  echo -n "."; sleep 10
done
clamd_cmd VERSION | grep -q ClamAV && echo "clamd: $(clamd_cmd VERSION)" || echo "clamd NOT ready yet: uploads stay quarantined until it is (rescan from the admin page)"

# 3. pilot switches + volume (idempotent; the same lines are in vm_07 for future installs)
if ! grep -q 'PILOT_REPORTS=true' /usr/local/sbin/traced-api-env; then
  sed -i 's|^    echo "PILOT_REGISTRATION_PHASE9=true"$|    echo "PILOT_REGISTRATION_PHASE9=true"\n    # Owner approval B6/B8 (29 Nov 2026): synthetic PDF reports in encrypted storage on this server; refused in production.\n    echo "PILOT_REPORTS=true"\n    echo "REPORT_STORAGE_DIR=/var/lib/traced/reports"\n    echo "REPORT_STORAGE_QUOTA_MB=2048"\n    echo "REPORT_MIN_FREE_DISK_MB=4096"\n    echo "CLAMD_HOST=traced-clamav"|' /usr/local/sbin/traced-api-env
fi
grep -q 'PILOT_REPORTS=true' /usr/local/sbin/traced-api-env || { echo "could not add the pilot switches"; exit 1; }
if ! grep -q '/var/lib/traced/reports:/var/lib/traced/reports' /etc/systemd/system/traced-api.service; then
  sed -i 's|-v /var/lib/traced/devmail:/var/lib/traced/devmail traced-api:|-v /var/lib/traced/devmail:/var/lib/traced/devmail -v /var/lib/traced/reports:/var/lib/traced/reports traced-api:|' /etc/systemd/system/traced-api.service
fi
grep -q '/var/lib/traced/reports:/var/lib/traced/reports' /etc/systemd/system/traced-api.service || { echo "could not add the report volume"; exit 1; }
systemctl daemon-reload
systemctl restart traced-api.service
for i in $(seq 1 30); do
  docker exec traced-api node -e "fetch('http://127.0.0.1:8080/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null && { echo "api healthy after ${i}x2s ($(docker inspect traced-api --format '{{.Config.Image}}'))"; break; }
  sleep 2
done
grep -E '^(PILOT_REPORTS|REPORT_STORAGE_DIR|REPORT_STORAGE_QUOTA_MB|REPORT_MIN_FREE_DISK_MB|CLAMD_HOST)=' /run/traced/api.env

echo "== after"; free -m | sed -n 1,2p; df -h / | tail -1
docker stats --no-stream --format '{{.Name}} cpu={{.CPUPerc}} mem={{.MemUsage}}' | sort
