#!/bin/sh
set -eu

if [ "${PGHOST:-}" != tadoku-dev-db.tdk-dev-data ]; then
  echo 'refusing tenant provisioning outside the development Postgres service' >&2
  exit 1
fi
if [ "${DEV_TENANT:-}" != "tadoku/${DEV_ROUTE:?route is required}" ]; then
  echo 'refusing a tenant that differs from the development route' >&2
  exit 1
fi

mode=${1:-provision}
fixture_ids=$(psql -X -q -At --dbname=tadoku --set=ON_ERROR_STOP=1 <<'SQL'
begin;
select set_config('tadoku.tenant', 'tadoku/prod', true) as tenant \gset
select count(*) = 1 as admin_found, min(id::text) as admin_user_id
from users
where tenant = 'tadoku/prod' and display_name = 'Dev Admin'
\gset
select count(*) = 1 as reader_found, min(id::text) as reader_user_id
from users
where tenant = 'tadoku/prod' and display_name = 'Dev Reader'
\gset
\if :admin_found
\else
  do $$ begin raise exception 'expected one base Dev Admin fixture; ask the operator to run make dev-seed EXECUTE=1 for an approved repair first (changes shared identities and base data)'; end $$;
\endif
\if :reader_found
\else
  do $$ begin raise exception 'expected one base Dev Reader fixture; ask the operator to run make dev-seed EXECUTE=1 for an approved repair first (changes shared identities and base data)'; end $$;
\endif
\echo :admin_user_id :reader_user_id
commit;
SQL
)
set -- $fixture_ids
if [ "$#" -ne 2 ]; then
  echo 'expected base development fixture IDs; ask the operator to run make dev-seed EXECUTE=1 for an approved repair first (changes shared identities and base data)' >&2
  exit 1
fi

case "$mode" in
  provision) /tadoku-tenant provision --tenant "$DEV_TENANT" --flipt-features /flipt/features.yaml ;;
  seed-gate)
    # The reset command already holds the provision lock and created the namespace.
    case "$DEV_ROUTE" in
      webv3-gate-0000000[1-6]) ;;
      *) echo 'gate seed requires a gate route' >&2; exit 1 ;;
    esac
    ;;
  *) echo 'unknown tenant setup mode' >&2; exit 1 ;;
esac
# Concurrent branches can change Flipt's head between reading and updating
# a segment. Only the account grant is safe to repeat after that conflict.
for attempt in 1 2 3 4; do
  if error=$(TENANT_PRODUCTION=false /tadoku-tenant development-accounts --tenant "$DEV_TENANT" \
    --admin-id "$1" --reader-id "$2" 2>&1); then
    break
  else
    status=$?
  fi
  printf '%s\n' "$error" >&2
  case "$error" in
    "grant oauth-apps to development account "*" in $DEV_TENANT: feature access unavailable: update conflicted"|\
    "grant contest-moderation to development account $1 in $DEV_TENANT: feature access unavailable: update conflicted") ;;
    *) exit "$status" ;;
  esac
  [ "$attempt" -lt 4 ] || exit "$status"
  # Jitter each delay within 100–199, 200–399, then 400–799 ms.
  base=$((100 << (attempt - 1)))
  random=$(od -An -N2 -tu2 /dev/urandom)
  sleep "0.$((base + random % base))"
done
exec psql -X --set=ON_ERROR_STOP=1 \
  --set=tenant="$DEV_TENANT" --set=admin_user_id="$1" --set=reader_user_id="$2" \
  --file=/seed.sql
