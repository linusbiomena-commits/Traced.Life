#!/bin/bash
# TRACED VM (owner authorisation 1 Dec 2026, "ClamAV recovery"): recover the pilot virus scanner after clamd was OOM-killed.
#  1. records the state before; backs up clamd.conf, freshclam.conf and the systemd unit;
#  2. keeps ConcurrentDatabaseReload no (clamd) and adds TestDatabases no (freshclam): freshclam otherwise LOADS every new
#     signature set to test it while clamd holds its own copy (~2x ~1 GB > the 1.5 GB cap). clamd still verifies every
#     database it loads, so scanning is not weakened. No server upgrade, no new infrastructure;
#  3. restarts traced-clamav, waits for clamd, then verifies: version + signature date, memory, a clean PDF (OK) and the
#     standard harmless EICAR test string (FOUND).
# Usage (root): vm_50_clamav_recover.sh
set -uo pipefail
. /etc/traced/api.conf; [ "$MODE" = preview ] || { echo "refusing: not preview"; exit 1; }
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
UNIT=/etc/systemd/system/traced-clamav.service
CONF=/etc/traced/clamav
clamd_cmd() { docker exec traced-api node -e "const s=require('net').connect(3310,'traced-clamav');let o='';s.on('data',d=>o+=d);s.on('end',()=>{console.log(o.replace(/\0/g,'').trim())});s.on('error',()=>process.exit(1));s.write('z'+process.argv[1]+'\0')" "$1" 2>/dev/null || true; }
# INSTREAM scan of a payload given as base64 (from inside the API container, private network).
clamd_stream() { docker exec traced-api node -e "const b=Buffer.from(process.argv[1],'base64');const s=require('net').connect(3310,'traced-clamav');let o='';s.on('data',d=>o+=d);s.on('end',()=>{console.log(o.replace(/\0/g,'').trim())});s.on('error',e=>{console.log('ERROR '+e.message);process.exit(1)});s.write('zINSTREAM\0');const l=Buffer.alloc(4);l.writeUInt32BE(b.length);s.write(l);s.write(b);s.write(Buffer.alloc(4))" "$1" 2>/dev/null || echo "scan call failed"; }

echo "== before: $(docker inspect traced-clamav --format 'status={{.State.Status}} health={{if .State.Health}}{{.State.Health.Status}}{{end}} oom-killed={{.State.OOMKilled}} restarts={{.RestartCount}}' 2>&1)"
echo "== processes: $(docker top traced-clamav -o comm 2>/dev/null | tail -n +2 | tr '\n' ' ')"
echo "== clamd PING before: $(clamd_cmd PING)"
echo "== host memory before: $(free -m | awk '/Mem:/ {print $3" MB used of "$2" MB, available "$7" MB"}')"

install -d -m 700 /root/traced-config-backups
cp -a "$CONF/clamd.conf" "/root/traced-config-backups/clamd.conf.$STAMP"
cp -a "$UNIT" "/root/traced-config-backups/traced-clamav.service.$STAMP"
[ -f "$CONF/freshclam.conf" ] && cp -a "$CONF/freshclam.conf" "/root/traced-config-backups/freshclam.conf.$STAMP"
echo "== backups: $(ls /root/traced-config-backups | grep "$STAMP" | tr '\n' ' ')"

grep -q '^ConcurrentDatabaseReload no' "$CONF/clamd.conf" || echo 'ConcurrentDatabaseReload no' >> "$CONF/clamd.conf"
echo "== clamd.conf: $(grep -E '^(ConcurrentDatabaseReload|MaxThreads|StreamMaxLength)' "$CONF/clamd.conf" | tr '\n' ';')"
if [ ! -f "$CONF/freshclam.conf" ]; then
  docker cp traced-clamav:/etc/clamav/freshclam.conf "$CONF/freshclam.conf" 2>/dev/null || printf 'DatabaseDirectory /var/lib/clamav\nDatabaseMirror database.clamav.net\nForeground yes\n' > "$CONF/freshclam.conf"
fi
grep -q '^TestDatabases no' "$CONF/freshclam.conf" || echo 'TestDatabases no' >> "$CONF/freshclam.conf"
chmod 644 "$CONF/freshclam.conf"
echo "== freshclam.conf: $(grep -E '^(TestDatabases|Checks|DatabaseMirror)' "$CONF/freshclam.conf" | tr '\n' ';')"
grep -q 'freshclam.conf:/etc/clamav/freshclam.conf' "$UNIT" || \
  sed -i 's|-v /etc/traced/clamav/clamd.conf:/etc/clamav/clamd.conf:ro|-v /etc/traced/clamav/clamd.conf:/etc/clamav/clamd.conf:ro -v /etc/traced/clamav/freshclam.conf:/etc/clamav/freshclam.conf:ro|' "$UNIT"
echo "== unit mounts: $(grep -o '\-v [^ ]*' "$UNIT" | tr '\n' ' ')"

systemctl daemon-reload
systemctl restart traced-clamav.service
echo -n "== waiting for clamd"
for i in $(seq 1 60); do
  if clamd_cmd PING | grep -q PONG; then echo " ready after ${i}x10s"; break; fi
  echo -n "."; sleep 10
done
echo "== clamd VERSION: $(clamd_cmd VERSION)"
echo "== container: $(docker inspect traced-clamav --format 'status={{.State.Status}} oom-killed={{.State.OOMKilled}}')"
echo "== clamav memory: $(docker stats --no-stream --format '{{.MemUsage}} ({{.MemPerc}})' traced-clamav)"
echo "== host memory after: $(free -m | awk '/Mem:/ {print $3" MB used of "$2" MB, available "$7" MB"}')"
# A minimal clean PDF, and the EICAR anti-virus test string (harmless by design; it never touches report storage).
PDF=$(printf '%%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%%%EOF\n' | base64 -w0)
EICAR=$(printf '%s' 'X5O!P%@AP[4\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*' | base64 -w0)
echo "== clean PDF scan: $(clamd_stream "$PDF")"
echo "== EICAR test scan: $(clamd_stream "$EICAR")"
echo "rollback: cp /root/traced-config-backups/*.$STAMP back to $CONF / $UNIT, systemctl daemon-reload, systemctl restart traced-clamav"
