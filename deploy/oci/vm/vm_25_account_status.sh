#!/bin/bash
# TRACED VM: read-only status of ONE account in both databases (pilot traced_preview and production traced).
# Prints id prefix, roles, status, flags and timestamps only; never password hashes, secrets or tokens.
# Usage (root): vm_25_account_status.sh <email>
set -uo pipefail
EMAIL="$1"
[[ "$EMAIL" =~ ^[^@[:space:]\']+@[^@[:space:]\']+$ ]] || { echo "invalid email"; exit 2; }
for d in traced_preview traced; do
  echo "== $d"
  docker exec traced-postgres psql -U postgres -d "$d" -At -F ' | ' -c "
    select left(u.id::text,8)||'…', coalesce(string_agg(ur.role_key, ',' order by ur.role_key),'(no roles)'), u.status,
           'email_verified='||(u.email_verified_at is not null), 'password_set='||(u.password_hash is not null),
           'mfa='||(u.mfa_enabled_at is not null), 'locked='||(coalesce(u.locked_until > now(), false)),
           'last_login='||coalesce(to_char(u.last_login_at at time zone 'Asia/Riyadh','YYYY-MM-DD HH24:MI'),'never'),
           'unused_setup_links='||(select count(*) from auth_tokens t where t.user_id=u.id and t.purpose='account_setup' and t.used_at is null and t.expires_at>now())
      from users u left join user_roles ur on ur.user_id=u.id where u.email=lower('$EMAIL') group by u.id" | sed 's/^$/(no account)/'
  [ -z "$(docker exec traced-postgres psql -U postgres -d "$d" -At -c "select 1 from users where email=lower('$EMAIL')")" ] && echo "(no account)"
done
