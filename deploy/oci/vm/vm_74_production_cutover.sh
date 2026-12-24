#!/bin/bash
# TRACED VM (7 Dec 2026, owner instruction): PERMANENT transition of the public API (api.tracedmena.life, used by
# www.tracedmena.life and every portal) from the pilot database traced_preview to the clean production database traced.
# The owner chose this over a separate staging link: "Switch all portals together to the new production backend",
# "Keep the existing access password temporarily", "I do not want to switch back to the old pilot environment for
# normal operations". The website's pilot password gate (Vercel) is NOT touched here and stays on.
#
# What changes: /etc/traced/api.conf (REF, MODE=production, DB=traced, NODE_ENV=production, DEVIDV=false), then the
# existing traced-api.service restarts with the env generator's production branch (traced-prod-* keys, production
# checkpoint folder, no PILOT_*/capture switches). Caddy, the proxy secret, the timers and the website are unchanged:
# the one API name now serves production. The private staging container traced-api-prod is removed. Then the pilot
# database is isolated: REVOKE CONNECT ON DATABASE traced_preview FROM PUBLIC, traced_app, traced_readonly (it stays
# intact as the historical archive; postgres-run backups keep working; reversible with GRANT CONNECT).
# Nothing here creates a kit, order, customer or account: the first identifiers stay TRC-SA-00001, CUS-SA-00001 and
# TRC-SA-MM/YY-00001.
#
# Usage (root): vm_74_production_cutover.sh <git-commit> check      read-only: what would run, env validated in a throwaway container
#               vm_74_production_cutover.sh <git-commit> switch     the transition (rolls back automatically if the API does not start)
#               vm_74_production_cutover.sh <git-commit> verify     read-only checks after the switch
#               vm_74_production_cutover.sh <git-commit> ref        AFTER the switch: move the production API to another image
#                                                                   (vm_02 <vault> <commit> traced builds it); previous REF restored if unhealthy
#               vm_74_production_cutover.sh <git-commit> invite <email> <role> [en|ar] [branch-code]
#                   production account for a REAL person the owner has named (never test/shared/synthetic addresses); a
#                   one-time setup link is e-mailed (Resend) and the person sets their own password. super_admin only with
#                   the owner's separate authorisation; the role is never defaulted.
set -uo pipefail
NEW="$1"; ACT="${2:-check}"
[[ "$NEW" =~ ^[0-9a-f]{7,40}$ ]] || { echo "refusing: bad commit"; exit 2; }
case "$ACT" in check|switch|verify|ref|invite) ;; *) echo "refusing: action must be check, switch, verify, ref or invite"; exit 2;; esac
CONF=/etc/traced/api.conf; LIVEGEN=/usr/local/sbin/traced-api-env
# The server's installed env generator can predate the production key branch (found 7 Dec 2026: it would have given
# production the PILOT's keys). The switch therefore re-installs through the CURRENT vm_07_api_install.sh (fetched from
# ops/ in the bucket, uploaded just before), and the check renders the env with that new generator.
V07=/root/vm_07_api_install.sh; GEN=$(mktemp)
. "$CONF"
export OCI_CLI_AUTH=instance_principal
oci os object get --auth instance_principal --namespace "$NS" --bucket-name traced-db-backups --name ops/vm_07_api_install.sh --file "$V07" >/dev/null 2>&1 || { echo "refusing: cannot fetch ops/vm_07_api_install.sh"; [ "$ACT" != verify ] && exit 1; }
[ -s "$V07" ] && awk '/^cat > \/usr\/local\/sbin\/traced-api-env <<.EOF.$/{f=1;next} f&&/^EOF$/{exit} f' "$V07" > "$GEN"
pg() { docker exec traced-postgres psql -U postgres -d "${2:-traced}" -v ON_ERROR_STOP=1 -At -F ' | ' -c "$1"; }
fails=0; ok() { echo "PASS  $1"; }; bad() { echo "FAIL  $1"; fails=$((fails + 1)); }
FORBIDDEN='^(PILOT_REPORTS=true|PILOT_REPORT_RELEASE=true|PILOT_CONSENT_PACK=true|PILOT_BRANCH_DIRECTORY=true|PILOT_REGISTRATION_PHASE9=true|MAIL_CAPTURE_DOMAINS=|MAIL_DEV_DIR=|DEV_IDENTITY_VERIFICATION=true|TRUST_PROXY=|REPORT_STORAGE_DIR=|CLAMD_HOST=)'
FORBIDDEN_POLICY='^PILOT_RELEASE_POLICY=' # any value other than reviewer_confirmed is refused by the server in production

# Production env as the generator would write it, into a separate file (the live /run/traced/api.env is untouched).
render_prod_env() { # $1 = output file
  local tmpconf; tmpconf=$(mktemp)
  sed -e "s/^REF=.*/REF=$NEW/" -e 's/^MODE=.*/MODE=production/' -e 's/^DB=.*/DB=traced/' -e 's/^NODE_ENV=.*/NODE_ENV=production/' -e 's/^DEVIDV=.*/DEVIDV=false/' "$CONF" > "$tmpconf"
  local tmpgen; tmpgen=$(mktemp)
  sed -e "s#^\. /etc/traced/api.conf#. $tmpconf#" -e "s#/run/traced/api.env.tmp#$1.tmp#g" -e "s#mv $1.tmp /run/traced/api.env#mv $1.tmp $1#" \
      -e 's#^echo "TRACED_PROXY_SECRET=.*caddy.env$#true#' "$GEN" > "$tmpgen"
  # the generator ends by moving its temp file to /run/traced/api.env and writing caddy.env: redirect both to the scratch file
  sed -i -e "s#mv $1.tmp /run/traced/api.env#mv $1.tmp $1#" "$tmpgen"
  bash "$tmpgen" >/dev/null 2>&1; local rc=$?
  rm -f "$tmpconf" "$tmpgen"; return $rc
}

if [ "$ACT" = check ] || [ "$ACT" = switch ]; then
  . "$CONF"
  echo "== current: REF=$REF MODE=$MODE DB=$DB NODE_ENV=$NODE_ENV API_HOST=$API_HOST APP_ORIGIN=$APP_ORIGIN"
  [ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: the API is not in pilot mode now (MODE=$MODE DB=$DB)"; [ "$ACT" = switch ] && exit 1; }
  [ "$APP_ORIGIN" = https://www.tracedmena.life ] && ok "APP_ORIGIN $APP_ORIGIN (website unchanged)" || bad "APP_ORIGIN $APP_ORIGIN"
  [ "$(pg "select environment from deployment_environment")" = production ] && ok "database traced is marked production" || bad "traced not marked production"
  [ "$(pg "select environment from deployment_environment" traced_preview)" = pilot ] && ok "database traced_preview is marked pilot" || bad "traced_preview not marked pilot"
  docker image inspect "traced-api:$NEW" >/dev/null 2>&1 && ok "image traced-api:$NEW present" || bad "image traced-api:$NEW missing (vm_02 <vault> $NEW traced)"
  grep -q 'KP=traced-prod-' "$GEN" && ok "new env generator (current vm_07) has the production key branch (traced-prod-*)" || bad "new env generator has no production key branch"
  grep -q 'KP=traced-prod-' "$LIVEGEN" && echo "INFO  installed generator already production-aware" || echo "INFO  installed generator is the older one (no production keys): the switch re-installs it via vm_07"
  echo "== generator lines that are NOT inside the preview-only block (must contain no PILOT_ switch):"
  awk '/if \[ "\$MODE" = preview \]; then/{inb=1} inb&&/^  fi$/{inb=0;next} !inb&&/echo "(PILOT_|MAIL_CAPTURE|MAIL_DEV|REPORT_|CLAMD)/{print "  " $0}' "$GEN"
  echo "== scheduled jobs (traced-*.timer):"; systemctl list-timers --all --no-pager 'traced-*' 2>/dev/null | awk 'NR>1 && /traced-/{print "  " $(NF-1)}' | sort -u
  E=$(mktemp -p /run/traced prodenv.XXXX); chmod 600 "$E"
  if render_prod_env "$E" && [ -s "$E" ]; then
    grep -Eq "$FORBIDDEN" "$E" && bad "rendered production env contains a pilot-only switch: $(grep -Eo "$FORBIDDEN" "$E" | cut -d= -f1 | xargs)" || ok "rendered production env has no pilot-only switch"
    if grep -Eq "$FORBIDDEN_POLICY" "$E" && ! grep -q '^PILOT_RELEASE_POLICY=reviewer_confirmed$' "$E"; then bad "PILOT_RELEASE_POLICY set (production refuses it)"; fi
    grep -q '^NODE_ENV=production$' "$E" && grep -q '/traced$' <<<"$(grep '^DATABASE_URL=' "$E")" && ok "rendered: NODE_ENV=production, database traced" || bad "rendered env not production/traced"
    v=$(docker run --rm --network traced-db --env-file "$E" "traced-api:$NEW" node --import tsx -e "import('./server/src/config.ts').then(m=>{const c=m.loadConfig(process.env);console.log('config ok', c.env, 'mfaOptionalForAllRoles', 'reports', c.reports?'on':'off', 'release', c.releasePolicy, 'pilotKitSeqMax', c.pilotKitSeqMax, 'printedGuard', c.pilotPrintedKitGuard)}).catch(e=>{console.log('config REFUSED:', e.message);process.exit(1)})" 2>&1 | tail -1)
    [[ "$v" == "config ok production"* ]] && ok "the server accepts the production env: $v" || bad "server refuses the production env: $v"
    pk=$(grep -c '^TOKEN_HMAC_KEY=' "$E"); a=$(grep '^TOKEN_HMAC_KEY=' "$E" | sha256sum | cut -c1-16); b=$(grep '^TOKEN_HMAC_KEY=' /run/traced/api.env | sha256sum | cut -c1-16)
    [ "$pk" = 1 ] && [ "$a" != "$b" ] && ok "production token key differs from the pilot's (values not shown)" || bad "token key same as the pilot's or missing"
  else bad "could not render the production env"; fi
  rm -f "$E" "$E.tmp"
  echo "== pilot database before isolation: $(pg "select string_agg(r, ',') from (select rolname r from pg_roles where rolname in ('traced_app','traced_readonly') and has_database_privilege(rolname,'traced_preview','CONNECT')) x" traced_preview) can connect"
  if [ "$ACT" = check ]; then echo "RESULT: $fails failure(s) (check only, nothing changed)"; [ "$fails" = 0 ]; exit; fi
  [ "$fails" = 0 ] || { echo "refusing to switch: $fails check failure(s)"; exit 1; }

  # ---- switch ----
  BK=/etc/traced/pilot-config-$(date -u +%Y%m%dT%H%M%SZ); install -d -m 700 "$BK"
  for f in "$CONF" "$LIVEGEN" /etc/traced/Caddyfile /etc/systemd/system/traced-api.service /usr/local/sbin/traced-internal /usr/local/sbin/traced-checkpoint-upload            /etc/systemd/system/traced-outbox.service /etc/systemd/system/traced-outbox.timer /etc/systemd/system/traced-audit-checkpoint.service            /etc/systemd/system/traced-audit-checkpoint.timer /etc/systemd/system/traced-checkpoint-upload.service /etc/systemd/system/traced-checkpoint-upload.timer; do
    [ -e "$f" ] && cp -p "$f" "$BK/$(echo "$f" | tr / _)"
  done
  echo "saved the pilot server configuration (REF=$REF) in $BK"
  FROM_NAME=${MAIL_FROM%% <*}; FROM_ADDR=${MAIL_FROM##*<}; FROM_ADDR=${FROM_ADDR%>}
  docker rm -f traced-api-prod >/dev/null 2>&1 && echo "removed the private staging container traced-api-prod" || true
  rm -f /run/traced/api-prod.env
  echo "vm_07 $API_HOST $APP_ORIGIN $FROM_NAME <$FROM_ADDR> reply-to $MAIL_REPLY_TO production"
  bash "$V07" "$VAULT" "$NS" "$NEW" "$API_HOST" "$APP_ORIGIN" "$FROM_NAME" "$FROM_ADDR" "$MAIL_REPLY_TO" production 2>&1 | tail -6; rc=${PIPESTATUS[0]}
  healthy=no
  for _ in $(seq 1 45); do
    docker exec traced-api node -e "fetch('http://127.0.0.1:8080/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null && { healthy=yes; break; }
    sleep 2
  done
  if [ "$rc" != 0 ] || [ "$healthy" != yes ]; then
    echo "FAIL  production API did not become healthy (restart rc=$rc); last log lines:"; docker logs traced-api 2>&1 | tail -8
    for b in "$BK"/*; do cp -p "$b" "$(basename "$b" | tr _ /)"; done
    systemctl daemon-reload; systemctl restart traced-api.service
    echo "ROLLED BACK to the saved pilot configuration ($BK)"; exit 1
  fi
  echo "production API healthy on traced-api:$NEW"
  pg "REVOKE CONNECT ON DATABASE traced_preview FROM PUBLIC, traced_app, traced_readonly" >/dev/null && echo "pilot database traced_preview isolated (CONNECT revoked; data and backups kept)"
fi

if [ "$ACT" = invite ]; then
  EMAIL="${3:-}"; ROLE="${4:-}"; LOCALE="${5:-en}"; BRANCH="${6:-}"
  [ "$MODE" = production ] && [ "$DB" = traced ] || { echo "refusing: the API is not in production mode"; exit 1; }
  [[ "$EMAIL" =~ ^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$ ]] || { echo "refusing: give a lower-case e-mail address"; exit 2; }
  case "$EMAIL" in *@preview.tracedmena.test|*@example.com|*@example.org|*@example.net|*.test|*.invalid|uat-*|*+uat*) echo "refusing: synthetic or test address"; exit 2;; esac
  [[ "$ROLE" =~ ^[a-z_]{3,40}$ ]] || { echo "refusing: give the role explicitly"; exit 2; }
  [[ "$LOCALE" =~ ^(en|ar)$ ]] || { echo "refusing: locale en or ar"; exit 2; }
  [ -z "$BRANCH" ] || [[ "$BRANCH" =~ ^[A-Z0-9-]{2,30}$ ]] || { echo "refusing: bad branch code"; exit 2; }
  [ "$(pg "select count(*) from users where email = '$EMAIL'")" = 0 ] || { echo "refusing: an account with this address already exists in production"; exit 1; }
  [ "$(docker exec traced-api node -e "console.log(new URL(process.env.DATABASE_URL).pathname)")" = /traced ] || { echo "refusing: API not on traced"; exit 1; }
  args=(--email "$EMAIL" --role "$ROLE" --locale "$LOCALE"); [ -n "$BRANCH" ] && args+=(--branch "$BRANCH")
  cid=$(docker create --network traced-db --env-file /run/traced/api.env "traced-api:$REF" node --import tsx server/src/cli/create-user.ts "${args[@]}")
  docker network connect traced-edge "$cid"
  rc=0; docker start -a "$cid" || rc=$?; docker rm "$cid" >/dev/null
  echo "production accounts now: $(pg "select count(*) from users")"; exit $rc
fi

if [ "$ACT" = ref ]; then
  [ "$MODE" = production ] && [ "$DB" = traced ] || { echo "refusing: the API is not in production mode (MODE=$MODE)"; exit 1; }
  docker image inspect "traced-api:$NEW" >/dev/null 2>&1 || { echo "refusing: image traced-api:$NEW missing (vm_02 <vault> $NEW traced)"; exit 1; }
  OLD=$REF; cp -p "$CONF" "$CONF.before-$NEW"
  sed -i "s/^REF=.*/REF=$NEW/" "$CONF"; systemctl restart traced-api.service; rc=$?; healthy=no
  for _ in $(seq 1 45); do
    docker exec traced-api node -e "fetch('http://127.0.0.1:8080/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null && { healthy=yes; break; }
    sleep 2
  done
  if [ "$rc" != 0 ] || [ "$healthy" != yes ]; then
    echo "FAIL  traced-api:$NEW not healthy; last log lines:"; docker logs traced-api 2>&1 | tail -8
    cp -p "$CONF.before-$NEW" "$CONF"; systemctl restart traced-api.service; echo "ROLLED BACK to traced-api:$OLD"; exit 1
  fi
  echo "production API moved traced-api:$OLD -> traced-api:$NEW"
fi

# ---- verification (read-only) ----
. "$CONF"
echo "== after: REF=$REF MODE=$MODE DB=$DB NODE_ENV=$NODE_ENV"
[ "$MODE" = production ] && [ "$DB" = traced ] && ok "api.conf: production on traced" || bad "api.conf: MODE=$MODE DB=$DB"
img=$(docker inspect -f '{{.Config.Image}}' traced-api 2>/dev/null); [ "$img" = "traced-api:$NEW" ] && ok "public API image $img" || bad "public API image $img"
db=$(docker exec traced-api node -e "console.log(new URL(process.env.DATABASE_URL).pathname)"); [ "$db" = /traced ] && ok "public API database $db" || bad "public API database $db"
envs=$(docker exec traced-api node -e "const e=process.env;console.log(['NODE_ENV','TRACED_DEPLOYMENT_MODE','MAIL_TRANSPORT','AUDIT_CHECKPOINT_DIR'].map(k=>k+'='+e[k]).join(' '), Object.keys(e).filter(k=>/^(PILOT_|MAIL_CAPTURE|MAIL_DEV|DEV_IDENTITY_VERIFICATION|REPORT_STORAGE|CLAMD)/.test(k)&&!/^PILOT_(MFA_OPTIONAL|LABELS_RETIRED|KIT_SEQ_MAX)$/.test(k)&&!(e.REPORTS_ENABLED==='true'&&!e.PILOT_REPORTS&&/^(REPORT_STORAGE_|CLAMD_HOST$)/.test(k))&&e[k]!=='false').join(','))")
# 9 Dec 2026 (owner approval): production reports (vm_82) use REPORT_STORAGE_* and CLAMD_HOST; they count as pilot-only only without REPORTS_ENABLED.
echo "INFO  production reports: $(docker exec traced-api node -e "const e=process.env;console.log(e.REPORTS_ENABLED==='true'?'on, bucket '+e.REPORT_BUCKET+', scanner '+e.CLAMD_HOST:'off')")"
echo "INFO  $envs"
[[ "$(echo $envs)" == "NODE_ENV=production TRACED_DEPLOYMENT_MODE=production MAIL_TRANSPORT=resend AUDIT_CHECKPOINT_DIR=/var/lib/traced/checkpoints/production" ]] && ok "production settings, no pilot-only switch active" || bad "settings: $envs"
docker ps --format '{{.Names}}' | grep -qx traced-api-prod && bad "staging container traced-api-prod still running" || ok "no separate staging container (one production API)"
h=$(docker exec traced-caddy wget -q -T 5 -O- http://traced-api:8080/api/v1/health 2>&1); [ -n "$h" ] && ok "Caddy (public entry) reaches the production API: $h" || bad "Caddy cannot reach the API"
# Pilot sessions: a session cookie from the pilot is meaningless here (no sessions in traced, different signing key).
for ck in "__Host-traced_sid=pilot-$(date +%s)" "__Host-traced_sid=$(head -c 32 /dev/urandom | base64 | tr -d '=+/')"; do
  s=$(docker exec traced-api node -e "fetch('http://127.0.0.1:8080/api/v1/auth/me',{headers:{cookie:process.argv[1]}}).then(r=>console.log(r.status))" "$ck")
  [ "$s" = 401 ] && ok "an unknown/pilot session cookie is refused (401)" || bad "session cookie answered $s"
done
nc=$(pg "select count(*) from pg_roles where rolname in ('traced_app','traced_readonly') and has_database_privilege(rolname,'traced_preview','CONNECT')" traced_preview)
pub=$(pg "select has_database_privilege('public','traced_preview','CONNECT')" 2>/dev/null || echo '?')
[ "$nc" = 0 ] && ok "application roles cannot connect to the pilot archive traced_preview" || bad "$nc application role(s) can still connect to traced_preview"
echo "INFO  pilot archive kept: $(pg "select count(*) from users" traced_preview) users, $(pg "select count(*) from kits" traced_preview) kits, $(pg "select count(*) from registrations" traced_preview) orders, $(pg "select count(*) from audit_logs" traced_preview) audit rows (read as postgres only)"
echo "INFO  pilot Kit IDs: $(pg "select min(kit_code) || ' .. ' || max(kit_code) || ' (' || count(*) || ' kits), last kit_sequence ' || (select last_value from kit_sequence) from kits" traced_preview); production typed-ID pilot range (pilotKitSeqMax, null = typed Kit IDs accepted): $(docker exec traced-api node --import tsx -e "import('./server/src/config.ts').then(m=>console.log(m.loadConfig(process.env).pilotKitSeqMax))" 2>/dev/null | tail -1)"
echo "== production database traced"
# Live production (owner, 8 Dec 2026): the database is no longer expected to be empty. Existing records are
# VERIFIED, never reset or deleted: counters must cover every issued identifier, and the inventory is listed.
k=$(pg "select last_value from kit_sequence"); c=$(pg "select last_value from customer_sequence"); t=$(pg "select count(*) from tracking_sequences")
kmax=$(pg "select coalesce(max(kit_seq), 0) from kits"); kn=$(pg "select count(*) from kits")
[ "$kmax" -le "$k" ] && ok "kit_sequence $k covers every issued Kit ID (highest TRC-SA-$(printf %05d "$kmax"), $kn kits); next Kit ID TRC-SA-$(printf %05d $((k + 1)))" || bad "kit_sequence $k is below the highest issued kit_seq $kmax"
cmax=$(pg "select coalesce(max(substring(customer_code from 8)::bigint), 0) from users where customer_code is not null")
[ "${cmax:-0}" -le "$c" ] && ok "customer_sequence $c covers every issued Customer ID (highest CUS-SA-$(printf %05d "$cmax"), $(pg "select count(*) from users where customer_code is not null") assigned)" || bad "customer_sequence $c is below the highest issued Customer ID $cmax"
echo "INFO  Order Tracking periods used: $t"
echo "INFO  kits by status: $(pg "select coalesce(string_agg(status || ' ' || n, ', ' order by status), 'none') from (select status, count(*) n from kits group by 1) x")"
echo "INFO  kit codes: $(pg "select coalesce(min(kit_code) || ' .. ' || max(kit_code), 'none') from kits"); batches $(pg "select count(*) from kit_batches"); label prints $(pg "select count(*) from kit_label_prints"); kit events $(pg "select count(*) from kit_events")"
echo "INFO  accounts by role: $(pg "select coalesce(string_agg(r || ' ' || n, ', ' order by r), 'none') from (select coalesce(ur.role_key, '(no role)') r, count(distinct u.id) n from users u left join user_roles ur on ur.user_id = u.id group by 1) x"); by status: $(pg "select string_agg(status || ' ' || n, ', ' order by status) from (select status, count(*) n from users group by 1) x")"
echo "INFO  orders $(pg "select count(*) from registrations"), patients $(pg "select count(*) from patients"), samples $(pg "select count(*) from samples")"
echo "INFO  e-mail outbox by kind/status: $(pg "select coalesce(string_agg(kind || ':' || status || ' ' || n, ', ' order by kind, status), 'none') from (select kind, status, count(*) n from email_outbox group by 1, 2) x")"
echo "INFO  audit events by action: $(pg "select coalesce(string_agg(action || ' ' || n, ', ' order by action), 'none') from (select action, count(*) n from audit_logs group by 1) x")"
echo "INFO  security/system rows since the switch (allowed): audit_logs $(pg "select count(*) from audit_logs"), sessions $(pg "select count(*) from sessions"), rate_limits $(pg "select count(*) from rate_limits")"
echo "INFO  scheduled jobs: $(systemctl is-active traced-outbox.timer traced-audit-checkpoint.timer traced-checkpoint-upload.timer | xargs)"
echo "RESULT: $fails failure(s)"
[ "$fails" = 0 ]
