#!/bin/bash
# TRACED VM (7 Dec 2026, after the production transition): small owner-authorised operations on the PRODUCTION server.
#   accounts       read-only: production accounts (masked e-mail, roles, status, created, how) and identifier counters
#   clamav-check   read-only: whether anything in production uses the pilot virus-scanner container traced-clamav
#   clamav-stop    owner authorisation 7 Dec 2026: stop + disable traced-clamav after clamav-check passes. The image and its
#                  signature database (/var/lib/traced/clamav-db) are kept, so it can be started again for an approved
#                  production report store (systemctl enable --now traced-clamav.service).
# Never touches traced_preview or its backups.
set -uo pipefail
ACT="${1:-accounts}"
case "$ACT" in accounts|clamav-check|clamav-stop) ;; *) echo "refusing: action must be accounts, clamav-check or clamav-stop"; exit 2;; esac
. /etc/traced/api.conf
[ "$MODE" = production ] && [ "$DB" = traced ] || { echo "refusing: the API is not in production mode (MODE=$MODE DB=$DB)"; exit 1; }
pg() { docker exec traced-postgres psql -U postgres -d traced -v ON_ERROR_STOP=1 -At -F ' | ' -c "$1"; }
fails=0; ok() { echo "PASS  $1"; }; bad() { echo "FAIL  $1"; fails=$((fails + 1)); }

echo "== API: traced-api image $(docker inspect -f '{{.Config.Image}}' traced-api), database $(docker exec traced-api node -e "console.log(new URL(process.env.DATABASE_URL).pathname)")"
if [ "$ACT" = accounts ]; then
  echo "== production accounts (masked e-mail | roles | status | e-mail verified | created UTC | password set | origin)"
  pg "select regexp_replace(u.email, '^(.).*(.)@', '\\1***\\2@'), coalesce(string_agg(ur.role_key, ',' order by ur.role_key), '-'), u.status, (u.email_verified_at is not null), to_char(u.created_at, 'YYYY-MM-DD HH24:MI'), (u.password_hash is not null), coalesce((select a.action from audit_logs a where a.target_id::text = u.id::text order by a.occurred_at limit 1), '-') from users u left join user_roles ur on ur.user_id = u.id group by u.id order by u.created_at" 2>&1 | sed 's/^/  /'
  echo "== counters: kit $(pg "select last_value from kit_sequence"), customer $(pg "select last_value from customer_sequence"), tracking periods $(pg "select count(*) from tracking_sequences")"
  echo "== operational rows: kits $(pg "select count(*) from kits"), registrations $(pg "select count(*) from registrations"), patients $(pg "select count(*) from patients"), samples $(pg "select count(*) from samples")"
  echo "== audit actions (action | rows):"; pg "select action, count(*) from audit_logs group by 1 order by 1" | sed 's/^/  /'
  exit 0
fi

# clamav-check / clamav-stop
envc=$(grep -cE '^(CLAMD_HOST|PILOT_REPORTS|REPORT_STORAGE_DIR)=' /run/traced/api.env)
[ "$envc" = 0 ] && ok "production API settings name no virus scanner and no report storage" || bad "production settings reference the scanner/report storage ($envc lines)"
rep=$(docker exec traced-api node --import tsx -e "import('./server/src/config.ts').then(m=>{const c=m.loadConfig(process.env);console.log(c.reports?'on':'off')})" 2>/dev/null | tail -1)
[ "$rep" = off ] && ok "report uploads are switched off in production (the only feature that uses the scanner)" || bad "reports: $rep"
nets=$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' traced-clamav 2>/dev/null | xargs)
echo "INFO  traced-clamav: $(docker inspect -f '{{.State.Status}}' traced-clamav 2>/dev/null || echo absent), networks: ${nets:--}"
if [ "$ACT" = clamav-check ]; then echo "RESULT: $fails failure(s) (check only)"; [ "$fails" = 0 ]; exit; fi
[ "$fails" = 0 ] || { echo "refusing to stop: $fails check failure(s)"; exit 1; }
systemctl disable --now traced-clamav.service >/dev/null 2>&1 || true
docker rm -f traced-clamav >/dev/null 2>&1 || true
docker ps --format '{{.Names}}' | grep -qx traced-clamav && bad "traced-clamav still running" || ok "traced-clamav stopped and disabled (image and /var/lib/traced/clamav-db kept)"
h=$(docker exec traced-caddy wget -q -T 5 -O- http://traced-api:8080/api/v1/health 2>&1); [ -n "$h" ] && ok "production API still healthy through Caddy: $h" || bad "API health after stopping the scanner"
echo "INFO  containers now: $(docker ps --format '{{.Names}}' | sort | xargs)"
echo "RESULT: $fails failure(s)"
[ "$fails" = 0 ]
