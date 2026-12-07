#!/bin/bash
# TRACED VM: marks a database with its environment (migration 0036), once and permanently. Allowed pairs only:
#   traced              -> production   (only as part of the owner-approved production initialisation)
#   traced_preview      -> pilot
#   traced_preview_r_*  -> pilot        (isolated restored copies of the pilot)
# A production server then refuses to start on any database not marked 'production'; pilot/development servers,
# development seeding and the synthetic-account tools refuse the database marked 'production'.
# An existing marker is only reported, never changed (the table refuses UPDATE, DELETE and TRUNCATE).
# Usage (root): vm_70_mark_db_environment.sh <database> <pilot|production> [yes]   (without "yes": dry run)
set -euo pipefail
DB="${1:-}"; ENVN="${2:-}"; GO="${3:-}"
case "$DB:$ENVN" in
  traced:production|traced_preview:pilot) ;;
  traced_preview_r_*:pilot) [[ "$DB" =~ ^traced_preview_r_[a-z0-9_]{1,40}$ ]] || { echo "refusing: bad restored database name"; exit 2; } ;;
  *) echo "refusing: allowed only traced=production, traced_preview=pilot, traced_preview_r_*=pilot"; exit 2 ;;
esac
[ "$(docker exec traced-postgres psql -U postgres -Atc "select count(*) from pg_database where datname = '$DB'")" = 1 ] || { echo "refusing: $DB does not exist"; exit 2; }
q() { docker exec traced-postgres psql -U postgres -d "$DB" -v ON_ERROR_STOP=1 -At -c "$1"; }
[ "$(q "select to_regclass('public.deployment_environment') is not null")" = t ] || { echo "refusing: migration 0036 is not applied to $DB"; exit 1; }
cur=$(q "select environment || ' (marked ' || to_char(marked_at, 'YYYY-MM-DD HH24:MI') || ' UTC by ' || marked_by || ')' from deployment_environment")
if [ -n "$cur" ]; then echo "$DB is already marked: $cur. The marker is permanent; nothing changed."; exit 0; fi
if [ "$GO" != yes ]; then echo "DRY RUN: would mark $DB as '$ENVN' (permanent). Re-run with 'yes' to apply."; exit 0; fi
q "insert into deployment_environment (environment, marked_by) values ('$ENVN', 'vm_70 $(date -u +%Y-%m-%dT%H:%MZ)')" >/dev/null
echo "marked: $DB = $(q "select environment || ' at ' || to_char(marked_at, 'YYYY-MM-DD HH24:MI') || ' UTC' from deployment_environment")"
