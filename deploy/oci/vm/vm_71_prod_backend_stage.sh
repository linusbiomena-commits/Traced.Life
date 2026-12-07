#!/bin/bash
# TRACED VM: PRODUCTION BACKEND STAGING (owner instruction of 7 Dec 2026: "Prepare and verify the production backend
# without exposing unfinished services to real customers").
# Runs a SECOND API container, traced-api-prod, with NODE_ENV=production on the production database `traced`:
#   - internal database network ONLY (traced-db): no host port, not on Caddy's network (traced-edge), no scheduled
#     jobs. Neither the website nor the internet can reach it. The pilot (traced-api on traced_preview, Caddy, timers,
#     /etc/traced/api.conf) is not changed.
#   - production-only keys (traced-prod-token-hmac-key, traced-prod-data-encryption-key, traced-prod-audit-checkpoint-key,
#     created by deploy/oci/create-prod-secrets.sh). Shared: database role password, Resend key, proxy and cron secrets.
#   - every production refusal of config.ts applies: no PILOT_*, DEV_* or MAIL_CAPTURE_DOMAINS, two-person release,
#     reports off until the approved private store exists. The server refuses to start unless `traced` is marked
#     'production' (migration 0036).
# Verification is READ-ONLY on `traced`: it never creates a kit, order, customer or account, so the first identifiers
# stay TRC-SA-00001 / CUS-SA-00001 / TRC-SA-MM/YY-00001.
# Usage (root): vm_71_prod_backend_stage.sh <vault-ocid> <git-commit> <start|verify|stop>
#              vm_71_prod_backend_stage.sh <vault-ocid> <git-commit> invite <email> <role> [en|ar] [branch-code]   (owner-named people only)
set -euo pipefail
VAULT="$1"; REF="$2"; ACT="${3:-verify}"
[[ "$REF" =~ ^[0-9a-f]{7,40}$ ]] || { echo "refusing: bad commit"; exit 2; }
case "$ACT" in start|verify|stop|invite) ;; *) echo "refusing: action must be start, verify, stop or invite"; exit 2;; esac
. /etc/traced/api.conf
# api.conf defines REF (the PILOT image); the production commit is this script's argument. Keep them apart (7 Dec 2026 fix:
# before this line existed, sourcing api.conf silently replaced the requested production commit with the pilot's).
PILOT_REF="${REF:-}"; REF="$2"
[ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: the public API is no longer the pilot (MODE=$MODE DB=$DB); production runs through vm_07 now"; exit 1; }
C=traced-api-prod
pg() { docker exec traced-postgres psql -U postgres -d traced -v ON_ERROR_STOP=1 -At -F ' | ' -c "$1"; }
has() { [ "$(pg "select to_regclass('public.$1') is not null")" = t ]; }
inapi() { docker exec "$1" node -e "$2"; }

if [ "$ACT" = stop ]; then
  docker rm -f "$C" >/dev/null 2>&1 && echo "stopped and removed $C" || echo "$C was not running"
  rm -f /run/traced/api-prod.env; exit 0
fi

if [ "$ACT" = invite ]; then
  # Production account for a REAL person the owner has named (never a test, shared or synthetic address). The person
  # receives a one-time setup link by e-mail (Resend) and sets their own password; MFA stays optional. Only this
  # one-off CLI container joins the outbound network (traced-edge) while it runs; the staging API never does.
  # A Super Administrator needs the owner's separate authorisation, so the role is never defaulted.
  EMAIL="${4:-}"; ROLE="${5:-}"; LOCALE="${6:-en}"; BRANCH="${7:-}"
  [[ "$EMAIL" =~ ^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$ ]] || { echo "refusing: give a lower-case e-mail address"; exit 2; }
  case "$EMAIL" in *@preview.tracedmena.test|*@example.com|*@example.org|*@example.net|*.test|*.invalid|uat-*|*+uat*) echo "refusing: synthetic or test address"; exit 2;; esac
  [[ "$ROLE" =~ ^[a-z_]{3,40}$ ]] || { echo "refusing: give the role explicitly"; exit 2; }
  [[ "$LOCALE" =~ ^(en|ar)$ ]] || { echo "refusing: locale en or ar"; exit 2; }
  [ -z "$BRANCH" ] || [[ "$BRANCH" =~ ^[A-Z0-9-]{2,30}$ ]] || { echo "refusing: bad branch code"; exit 2; }
  [ -f /run/traced/api-prod.env ] && [ "$(docker inspect -f '{{.State.Running}}' "$C" 2>/dev/null)" = true ] || { echo "refusing: start the production staging backend first"; exit 1; }
  [ "$(pg "select count(*) from users where email = '$EMAIL'")" = 0 ] || { echo "refusing: an account with this address already exists in production"; exit 1; }
  args=(--email "$EMAIL" --role "$ROLE" --locale "$LOCALE"); [ -n "$BRANCH" ] && args+=(--branch "$BRANCH")
  cid=$(docker create --network traced-db --env-file /run/traced/api-prod.env "traced-api:$REF" node --import tsx server/src/cli/create-user.ts "${args[@]}")
  docker network connect traced-edge "$cid"
  rc=0; docker start -a "$cid" || rc=$?; docker rm "$cid" >/dev/null; exit $rc
fi

if [ "$ACT" = start ]; then
  [ "$(pg "select environment from deployment_environment")" = production ] || { echo "refusing: database traced is not marked production (vm_70)"; exit 1; }
  docker image inspect "traced-api:$REF" >/dev/null 2>&1 || { echo "refusing: image traced-api:$REF missing (vm_02 <vault> $REF traced builds it)"; exit 1; }
  export OCI_CLI_AUTH=instance_principal
  sec() { oci secrets secret-bundle get-secret-bundle-by-name --vault-id "$VAULT" --secret-name "$1" \
            --query 'data."secret-bundle-content".content' --raw-output | base64 -d; }
  raw() { oci secrets secret-bundle get-secret-bundle-by-name --vault-id "$VAULT" --secret-name "$1" --query 'data."secret-bundle-content".content' --raw-output; }
  for s in traced-prod-token-hmac-key traced-prod-data-encryption-key traced-prod-audit-checkpoint-key; do
    [ -n "$(sec "$s" 2>/dev/null)" ] || { echo "refusing: cannot read Vault secret $s (run deploy/oci/create-prod-secrets.sh on the admin PC)"; exit 1; }
  done
  install -d -m 700 /run/traced
  install -d -m 750 -o 1000 -g 1000 /var/lib/traced/checkpoints/production   # same folder vm_07 uses in production mode
  umask 077
  {
    echo "NODE_ENV=production"
    echo "HOST=0.0.0.0"
    echo "PORT=8080"
    echo "DATABASE_URL=postgres://traced_app:$(sec traced-db-app-password)@traced-postgres:5432/traced"
    echo "DB_POOL_MAX=5"
    echo "APP_ORIGIN=$APP_ORIGIN"
    echo "COOKIE_SECURE=true"
    echo "TOKEN_HMAC_KEY=$(sec traced-prod-token-hmac-key)"
    echo "DATA_ENCRYPTION_KEY=$(sec traced-prod-data-encryption-key)"
    echo "AUDIT_CHECKPOINT_KEY=$(sec traced-prod-audit-checkpoint-key)"
    echo "AUDIT_CHECKPOINT_DIR=/var/lib/traced/checkpoints/production"
    echo "INTERNAL_CRON_SECRET=$(sec traced-internal-cron-secret)"
    echo "MAIL_TRANSPORT=resend"
    echo "MAIL_FROM=$MAIL_FROM"
    echo "MAIL_REPLY_TO=$MAIL_REPLY_TO"
    echo "RESEND_API_KEY=$(sec traced-resend-api-key)"
    echo "CUSTOMER_STATUS_EMAILS=false"
    echo "DEV_IDENTITY_VERIFICATION=false"
    echo "TRACED_DEPLOYMENT_MODE=production-staging"
    echo "AUTO_MIGRATE=false"
    echo "TRUSTED_PROXY_HOPS=2"
    echo "TRUSTED_PROXY_SECRET=$(raw traced-proxy-secret)"
  } > /run/traced/api-prod.env.tmp
  mv /run/traced/api-prod.env.tmp /run/traced/api-prod.env
  umask 022
  docker rm -f "$C" >/dev/null 2>&1 || true
  docker run -d --name "$C" --restart no --network traced-db --env-file /run/traced/api-prod.env --read-only --tmpfs /tmp \
    --memory 512m -v /var/lib/traced/checkpoints/production:/var/lib/traced/checkpoints/production "traced-api:$REF" >/dev/null
  for _ in $(seq 1 30); do
    inapi "$C" "fetch('http://127.0.0.1:8080/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null && break
    [ "$(docker inspect -f '{{.State.Running}}' "$C" 2>/dev/null)" = true ] || { echo "FAIL $C stopped; its last log lines:"; docker logs "$C" 2>&1 | tail -5; exit 1; }
    sleep 2
  done
  echo "started $C (traced-api:$REF) on traced"
fi

# ---- verification (read-only) ----
fails=0
ok() { echo "PASS  $1"; }
bad() { echo "FAIL  $1"; fails=$((fails + 1)); }
[ "$(docker inspect -f '{{.State.Running}}' "$C" 2>/dev/null)" = true ] || { echo "FAIL  $C is not running"; exit 1; }
img=$(docker inspect -f '{{.Config.Image}}' "$C"); [ "$img" = "traced-api:$REF" ] && ok "image $img" || bad "image $img (expected traced-api:$REF)"
ports=$(docker port "$C" 2>/dev/null || true); bind=$(docker inspect -f '{{json .HostConfig.PortBindings}}' "$C")
[ -z "$ports" ] && { [ "$bind" = '{}' ] || [ "$bind" = null ]; } && ok "no host port published" || bad "host ports: $ports $bind"
nets=$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$C" | xargs); [ "$nets" = traced-db ] && ok "networks: $nets only (not Caddy's traced-edge)" || bad "networks: $nets"
if ! docker exec traced-caddy wget -q -T 3 -O- http://traced-api:8080/api/v1/health >/dev/null 2>&1; then bad "control failed: Caddy cannot reach the pilot API either (test not meaningful)"
elif docker exec traced-caddy wget -q -T 3 -O- "http://$C:8080/api/v1/health" >/dev/null 2>&1; then bad "Caddy can reach $C"
else ok "Caddy (the only public entry) reaches the pilot API but not $C"; fi
h=$(inapi "$C" "fetch('http://127.0.0.1:8080/api/v1/health').then(async r=>console.log(r.status, await r.text()))" 2>&1 || true)
[[ "$h" == "200 "* ]] && ok "production health $h (the server only starts on a database marked 'production')" || bad "production health: $h"
lg=$(docker logs "$C" 2>&1 | tail -n 100 || true); [[ "$lg" == *'"mail":"resend"'* ]] && ok "started with mail transport resend" || echo "INFO  start-up log line not found (log format)"
envs=$(inapi "$C" "const e=process.env;const out=[];for(const k of ['NODE_ENV','MAIL_TRANSPORT','TRUSTED_PROXY_HOPS','AUTO_MIGRATE','CUSTOMER_STATUS_EMAILS','DEV_IDENTITY_VERIFICATION','SERVE_STATIC'])out.push(k+'='+e[k]);for(const k of ['PILOT_REPORTS','PILOT_REPORT_RELEASE','PILOT_CONSENT_PACK','PILOT_BRANCH_DIRECTORY','PILOT_REGISTRATION_PHASE9','PILOT_RELEASE_POLICY','PILOT_MFA_OPTIONAL','MAIL_CAPTURE_DOMAINS','TRUST_PROXY'])if(k in e)out.push(k+'=SET');console.log(out.join(' '))")
echo "INFO  $envs"
[[ "$envs" == *"NODE_ENV=production"* && "$envs" != *"=SET"* && "$envs" != *"SERVE_STATIC=true"* ]] && ok "NODE_ENV=production, SERVE_STATIC not true (the image sets false), no pilot/development switch set" || bad "unexpected settings: $envs"
for k in TOKEN_HMAC_KEY DATA_ENCRYPTION_KEY AUDIT_CHECKPOINT_KEY; do
  a=$(docker exec traced-api printenv "$k" | sha256sum | cut -c1-64); b=$(docker exec "$C" printenv "$k" | sha256sum | cut -c1-64)
  [ "$a" != "$b" ] && ok "$k differs from the pilot's (values not shown)" || bad "$k is the SAME as the pilot's"
done
db=$(inapi "$C" "console.log(new URL(process.env.DATABASE_URL).pathname)"); [ "$db" = /traced ] && ok "database $db" || bad "database $db"
pd=$(inapi traced-api "console.log(new URL(process.env.DATABASE_URL).pathname)"); [ "$pd" = /traced_preview ] && ok "pilot API still on $pd (unchanged)" || bad "pilot API database $pd"

echo "== production database traced (read-only)"
echo "marker: $(pg "select environment || ' since ' || to_char(marked_at, 'YYYY-MM-DD HH24:MI') || ' UTC' from deployment_environment")"
echo "migrations: $(pg "select count(*) || ', latest ' || max(version) from schema_migrations")"
k=$(pg "select last_value from kit_sequence"); c=$(pg "select last_value from customer_sequence"); t=$(pg "select count(*) from tracking_sequences")
[ "$k" = 0 ] && ok "kit_sequence 0: first Kit ID TRC-SA-00001" || bad "kit_sequence $k"
[ "$c" = 0 ] && ok "customer_sequence 0: first Customer ID CUS-SA-00001" || bad "customer_sequence $c"
[ "$t" = 0 ] && ok "no Order Tracking period used: first ID TRC-SA-$(TZ=Asia/Riyadh date +%m/%y)-00001 (this month, Riyadh time)" || bad "tracking periods used: $t"
for tb in users kits registrations samples audit_logs; do has "$tb" && echo "rows $tb: $(pg "select count(*) from $tb")"; done
echo "accounts by role (role | accounts | active):"; pg "select r.key, count(ur.user_id), count(*) filter (where u.status = 'active') from roles r left join user_roles ur on ur.role_key = r.key left join users u on u.id = ur.user_id group by 1 order by 1"
echo "consent documents approved for production (type | locale | version):"; pg "select doc_type, locale, version from consent_documents where status = 'approved' order by 1, 2" | sed 's/^/  /'; echo "  (none listed = registration cannot complete in production)"
echo "collection instructions approved (version | locale):"; pg "select version, locale from collection_instructions where status = 'approved' order by 1, 2" | sed 's/^/  /'; echo "  (none listed = collection cannot start in production)"
echo "branches: $(pg "select count(*) || ' total, ' || count(*) filter (where active) || ' active' from collection_branches")"
echo "== server resources"; free -m | sed -n 1,2p; docker stats --no-stream --format '{{.Name}} {{.MemUsage}}' | sort
echo "RESULT: $fails failure(s)"
[ "$fails" = 0 ]
