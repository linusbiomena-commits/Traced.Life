#!/bin/bash
# TRACED VM (Phase 9 Package 1, PILOT ONLY): measures what the virus scanner and PDF processing cost on
# the 4 GB server (owner condition B6): CPU, memory, scan duration, and the effect on API and PostgreSQL
# response times while a scan runs. Uses synthetic random data only; stores nothing.
# Usage (root): vm_31_report_metrics.sh
set -uo pipefail
. /etc/traced/api.conf
[ "$MODE" = preview ] || { echo "refusing: API is not in preview mode"; exit 1; }

echo "== server"; nproc; free -m | sed -n 1,3p; uptime; df -h / | tail -1
echo "== containers (idle)"; docker stats --no-stream --format '{{.Name}} cpu={{.CPUPerc}} mem={{.MemUsage}} ({{.MemPerc}})' | sort

api_ms() { docker exec traced-api node -e "const t=Date.now();fetch('http://127.0.0.1:8080/api/v1/health').then(r=>r.text()).then(()=>console.log(Date.now()-t))" 2>/dev/null; }
pg_ms() { local t0=$(date +%s%N); docker exec traced-postgres psql -U postgres -d traced_preview -Atc 'select count(*) from audit_logs' >/dev/null; echo $(( ($(date +%s%N) - t0) / 1000000 )); }
avg() { awk '{s+=$1; n++} END {if (n) printf "%.0f", s/n; else print "-"}'; }

echo "== baseline (10 samples): api health ms / postgres query ms"
B_API=$(for i in $(seq 10); do api_ms; done | avg); B_PG=$(for i in $(seq 10); do pg_ms; done | avg)
echo "api=${B_API} ms  postgres=${B_PG} ms"

# One clamd scan of 25 MB of random data (the upload maximum) from inside the API container, timed, while
# sampling container stats and API/PostgreSQL latency in parallel.
SAMPLES=$(mktemp); LAT=$(mktemp)
( for i in $(seq 1 40); do docker stats --no-stream --format '{{.Name}} {{.CPUPerc}} {{.MemUsage}}' traced-clamav traced-api traced-postgres >> "$SAMPLES"; sleep 0.5; done ) &
SP=$!
( for i in $(seq 1 20); do echo "$(api_ms) $(pg_ms)" >> "$LAT"; sleep 0.5; done ) &
LP=$!
docker exec traced-api node -e "
const net=require('net');const crypto=require('crypto');
const data=crypto.randomBytes(25*1024*1024);const t=Date.now();
const s=net.connect(3310,'traced-clamav');let o='';
s.on('data',d=>o+=d);s.on('end',()=>{console.log('scan 25 MB:', Date.now()-t, 'ms ->', o.replace(/\0/g,'').trim())});
s.on('error',e=>{console.log('scan failed:', e.message)});
s.write('zINSTREAM\0');for(let off=0;off<data.length;off+=1048576){const p=data.subarray(off,off+1048576);const l=Buffer.alloc(4);l.writeUInt32BE(p.length);s.write(l);s.write(p);}s.write(Buffer.alloc(4));"
wait $SP $LP
echo "== during scan: peak per container"
awk '{name=$1; cpu=$2; sub("%","",cpu); mem=$3; if (cpu+0>pk[name]) pk[name]=cpu+0; m[name]=m[name]" "mem} END {for (n in pk) printf "%s peak_cpu=%.1f%% mem_samples:%s\n", n, pk[n], substr(m[n],1,80)}' "$SAMPLES" | sort
echo "== during scan (20 samples): api health ms / postgres query ms"
echo "api=$(cut -d' ' -f1 "$LAT" | avg) ms (max $(cut -d' ' -f1 "$LAT" | sort -n | tail -1))  postgres=$(cut -d' ' -f2 "$LAT" | avg) ms (max $(cut -d' ' -f2 "$LAT" | sort -n | tail -1))"
rm -f "$SAMPLES" "$LAT"

echo "== PDF processing of uploaded pilot reports (from report_files.processing; synthetic files)"
docker exec traced-postgres psql -U postgres -d traced_preview -Atc \
  "select version, status, size_bytes, processing->>'inspectMs' as inspect_ms, processing->>'scanMs' as scan_ms, processing->>'pages' as pages from report_files order by uploaded_at desc limit 10" 2>/dev/null || echo "(no reports yet)"
echo "== containers (after)"; docker stats --no-stream --format '{{.Name}} cpu={{.CPUPerc}} mem={{.MemUsage}} ({{.MemPerc}})' | sort
free -m | sed -n 1,2p
