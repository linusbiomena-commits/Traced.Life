#!/bin/bash
# TRACED VM (9 Dec 2026): production laboratory reports switch (owner approval, "Approve as proposed":
# docs/reports/production-report-storage-proposal-2026-12-09.md). Run only after the bucket and IAM exist
# (deploy/oci/create-report-bucket.sh apply) and the API with migration 0042 is live (vm_74 <commit> ref).
#   check    read-only: generator, settings, scanner, memory, bucket visibility (default)
#   enable   starts the virus scanner traced-clamav (kept since vm_75 clamav-stop), verifies it (clean + EICAR test
#            string), sets REPORTS=on in /etc/traced/api.conf and restarts the API
#   disable  REPORTS=off, restarts the API, stops the scanner. Stored reports stay in the bucket.
set -uo pipefail
ACT="${1:-check}"; case "$ACT" in check|enable|disable) ;; *) echo "refusing: action must be check, enable or disable"; exit 2;; esac
CONFF=/etc/traced/api.conf; . "$CONFF"
[ "$MODE" = production ] && [ "$DB" = traced ] || { echo "refusing: the API is not in production mode (MODE=$MODE DB=$DB)"; exit 1; }
STAMP=$(date -u +%Y%m%dT%H%M%SZ); GEN=/usr/local/sbin/traced-api-env
fails=0; ok() { echo "PASS  $1"; }; bad() { echo "FAIL  $1"; fails=$((fails + 1)); }
mem() { free -m | awk '/Mem:/ {print $3" MB used of "$2" MB, available "$7" MB"}'; }
avail() { free -m | awk '/Mem:/ {print $7}'; }
clamd_cmd() { docker exec traced-api node -e "const s=require('net').connect(3310,'traced-clamav');let o='';s.on('data',d=>o+=d);s.on('end',()=>{console.log(o.replace(/\0/g,'').trim())});s.on('error',()=>process.exit(1));s.end('z'+process.argv[1]+'\0')" "$1" 2>/dev/null; }
clamd_stream() { docker exec traced-api node -e "const b=Buffer.from(process.argv[1],'base64');const s=require('net').connect(3310,'traced-clamav');let o='';s.on('data',d=>o+=d);s.on('end',()=>{console.log(o.replace(/\0/g,'').trim())});s.on('error',()=>process.exit(1));const l=Buffer.alloc(4);l.writeUInt32BE(b.length);s.write('zINSTREAM\0');s.write(l);s.write(b);s.end(Buffer.alloc(4))" "$1" 2>/dev/null; }
api_reports() { docker exec traced-api node -e "const e=process.env;console.log([e.REPORTS_ENABLED||'-',e.REPORT_BUCKET||'-',e.CLAMD_HOST||'-'].join(' '))" 2>/dev/null; }
health() { docker exec traced-api node -e "fetch('http://127.0.0.1:8080/api/v1/health').then(r=>console.log(r.status)).catch(()=>console.log('down'))" 2>/dev/null; }
restart_api() {
  systemctl restart traced-api.service
  for i in $(seq 1 30); do [ "$(health)" = 200 ] && { ok "API healthy after restart (${i}x5s)"; return; }; sleep 5; done
  bad "API not healthy after restart"
}

echo "== API image: $(docker inspect -f '{{.Config.Image}}' traced-api 2>/dev/null)   host memory: $(mem)"
# The settings generator comes from the current vm_07 (uploaded to ops/ before this run); vm_74 'ref' does not reinstall it.
NEWGEN=$(mktemp); V07=/root/vm_07_api_install.sh
oci os object get --auth instance_principal --namespace "$NS" --bucket-name traced-db-backups --name ops/vm_07_api_install.sh --file "$V07" >/dev/null 2>&1
[ -s "$V07" ] && awk '/^cat > \/usr\/local\/sbin\/traced-api-env <<.EOF.$/{f=1;next} f&&/^EOF$/{exit} f' "$V07" > "$NEWGEN"
if grep -q 'REPORTS:-off' "$GEN"; then ok "installed settings generator has the production report branch"
elif grep -q 'REPORTS:-off' "$NEWGEN" && grep -q 'KP=traced-prod-' "$NEWGEN"; then
  echo "INFO  installed generator has no report branch; current vm_07 generator differs by (diff, no secrets in it):"; diff "$GEN" "$NEWGEN" | sed 's/^/      /'
  ok "current vm_07 generator has the report branch (enable installs it)"
else bad "no generator with the report branch (upload the current vm_07 to ops/)"; fi
echo "INFO  api.conf REPORTS=${REPORTS:-off}; API env (REPORTS_ENABLED BUCKET CLAMD): $(api_reports)"
echo "INFO  traced-clamav: $(docker inspect -f '{{.State.Status}} oom-killed={{.State.OOMKilled}}' traced-clamav 2>/dev/null || echo absent); unit enabled: $(systemctl is-enabled traced-clamav.service 2>/dev/null || echo no)"
OCI_CLI_AUTH=instance_principal oci os bucket get --namespace "$NS" --bucket-name traced-production-reports --query 'data.{public:"public-access-type",versioning:versioning}' >/tmp/rb.$$ 2>&1 \
  && ok "server can see traced-production-reports: $(tr -d '\n ' </tmp/rb.$$)" || bad "server cannot see traced-production-reports (bucket or IAM missing)"
rm -f /tmp/rb.$$
# The API container's own path (SDK + instance principal): look up an object that never exists. "absent" proves sign-in and
# read permission without writing anything (a written object would be kept for 10 years by the retention rule).
probe=$(docker exec traced-api node --import tsx -e "import('./server/src/modules/reports/object-store.ts').then(m=>m.ociObjectBackend({namespace:process.argv[1],bucket:'traced-production-reports',region:'me-riyadh-1'}).head('reports/00000000-0000-0000-0000-000000000000/v0.trc')).then(r=>console.log(r===null?'absent':'present'),e=>console.log('error '+e.message))" "$NS" 2>&1 | tail -1)
[ "$probe" = absent ] && ok "API container reaches the bucket with its instance principal (lookup of a non-existent object: absent)" || bad "API container bucket probe: $probe"
[ "$ACT" = check ] && { echo "RESULT: $fails failure(s) (check only)"; [ "$fails" = 0 ]; exit; }
[ "$fails" = 0 ] || { echo "refusing: fix the failures above first"; exit 1; }

install -d -m 700 /root/traced-config-backups; cp -a "$CONFF" "/root/traced-config-backups/api.conf.$STAMP"
setconf() { if grep -q '^REPORTS=' "$CONFF"; then sed -i "s/^REPORTS=.*/REPORTS=$1/" "$CONFF"; else echo "REPORTS=$1" >> "$CONFF"; fi; }
if [ "$ACT" = enable ]; then
  if ! grep -q 'REPORTS:-off' "$GEN"; then cp -p "$GEN" "/root/traced-config-backups/traced-api-env.$STAMP"; install -m 700 "$NEWGEN" "$GEN"; ok "settings generator installed from current vm_07 (old one in /root/traced-config-backups)"; fi
  [ "$(avail)" -ge 1500 ] || { echo "refusing: only $(avail) MB memory available; the scanner needs about 1.2 GB"; exit 1; }
  systemctl enable --now traced-clamav.service >/dev/null 2>&1 || { bad "could not start traced-clamav.service"; exit 1; }
  echo -n "== waiting for clamd"
  for i in $(seq 1 60); do clamd_cmd PING | grep -q PONG && { echo " ready after ${i}x10s"; break; }; echo -n "."; sleep 10; done
  echo "INFO  clamd: $(clamd_cmd VERSION)"
  [ "$(clamd_stream "$(printf '%%PDF-1.4\n%%%%EOF\n' | base64 -w0)")" = "stream: OK" ] && ok "clean file: OK" || bad "clean file not reported OK"
  EICAR='X5O!P%@AP[4\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'
  clamd_stream "$(printf '%s' "$EICAR" | base64 -w0)" | grep -q FOUND && ok "EICAR test string: FOUND" || bad "EICAR test string not detected"
  [ "$fails" = 0 ] || { echo "refusing: scanner not verified; reports stay off"; exit 1; }
  setconf on; restart_api
  [ "$(api_reports)" = "true traced-production-reports traced-clamav" ] && ok "API runs with production reports on" || bad "API settings: $(api_reports)"
else
  setconf off; restart_api
  [ "$(api_reports | cut -d' ' -f1)" = "-" ] && ok "production reports off" || bad "API settings: $(api_reports)"
  systemctl disable --now traced-clamav.service >/dev/null 2>&1; docker rm -f traced-clamav >/dev/null 2>&1 || true
  ok "scanner stopped (image and signatures kept)"
fi
echo "== host memory: $(mem)"
echo "RESULT: $fails failure(s)"; [ "$fails" = 0 ]
