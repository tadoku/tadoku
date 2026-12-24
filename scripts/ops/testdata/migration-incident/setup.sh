# Shared setup for the scripts/ops/migration-incident E2E tests, which source this file. The database is real
# PostgreSQL from tools/test-services.sh (or TADOKU_TEST_POSTGRES_URL), and recovery Jobs run the production
# migrations image and the psql image with docker. Kubernetes, Argo CD and PlanetScale are stand-ins in bin/.
root=$(git rev-parse --show-toplevel)
tool=$root/scripts/ops/migration-incident
psql_image=postgres:18.7@sha256:64c8b0d31e4ab6ea665e8426ea406a94bf52de3c05b3a4a8bf713704eefa9328
failed_image=ghcr.io/tadoku/tadoku/tadoku-api-migrations@sha256:1f69f93e682ee0f949122093839ca3041e19c04fb7a1f84e1b4065e218ef53b3
owned=false
if [[ -z ${TADOKU_TEST_POSTGRES_URL:-} ]]; then
  eval "$("$root/tools/test-services.sh" up)"
  owned=true
fi
port=$(sed -E 's#.*:([0-9]+)/.*#\1#' <<<"$TADOKU_TEST_POSTGRES_URL")
suffix=$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')
database=migration_incident_$suffix
sql() { docker run --rm -i --network host "$psql_image" psql -X -At -v ON_ERROR_STOP=1 "postgresql://postgres:postgres@127.0.0.1:$port/${2:-$database}" -c "$1"; }

failures=0
# A failed case prints the end of its output; TEST_LOG keeps the full output of every case.
check() {
  local name=$1 output=$STUB/check.log
  shift
  if ! "$@" >"$output" 2>&1; then
    echo "FAIL: $name"
    tail -n 40 "$output" | cut -c1-500 | sed 's/^/  /'
    failures=$((failures + 1))
  fi
  cat "$output" >>"${TEST_LOG:-/dev/null}"
}
refuses() { ! "$@"; }
# says <text> <command...>: the command fails and its output names the reason.
says() {
  local out
  if out=$("${@:2}" 2>&1); then echo "unexpected success: $out"; return 1; fi
  [[ $out == *"$1"* ]] || { echo "unexpected failure: $out"; return 1; }
}

STUB=$(mktemp -d)
export STUB PATH="$root/scripts/ops/testdata/migration-incident/bin:$PATH"
route=r$suffix created=()
cleanup() {
  rm -rf "$STUB"
  for db in "${created[@]}"; do sql "drop database \"$db\"" postgres >/dev/null 2>&1 || true; done
  if $owned; then "$root/tools/test-services.sh" down; fi
}
trap cleanup EXIT
mkdir -p "$STUB/cluster/jobs" "$STUB/cluster/logs"
touch "$STUB/calls"
sql "create database $database" postgres >/dev/null
created+=("$database")
# MIGRATION_SCHEMA=data lays the database out as production does: every object, schema_migrations included, in a
# schema the connection's default search_path names.
schema=${MIGRATION_SCHEMA:-public}
if [[ $schema != public ]]; then
  sql "create schema $schema" >/dev/null
  sql "alter database $database set search_path = $schema" >/dev/null
fi
# The database is physically at 77 from the failed image's migrations, and migration 78 failed before changing it.
id=$(docker create --platform linux/amd64 "$failed_image" /migrate) && mkdir "$STUB/migrations" &&
  docker cp -q "$id:/migrations/." "$STUB/migrations/" && docker rm "$id" >/dev/null
files=() && for f in "$STUB"/migrations/00[0-6]*.up.sql "$STUB"/migrations/007[0-7]_*.up.sql; do files+=("/m/${f##*/}"); done
docker run --rm --network host -v "$STUB/migrations:/m:ro" -e PGOPTIONS='-c client_min_messages=warning' "$psql_image" sh -ec \
  'for f; do psql -X -q -v ON_ERROR_STOP=1 -f "$f" "$0" >/dev/null; done' "postgresql://postgres:postgres@127.0.0.1:$port/$database" "${files[@]}"
sql "create table schema_migrations (version bigint primary key, dirty boolean not null); insert into schema_migrations values (78, true);" >/dev/null

# shellcheck source=scripts/ops/testdata/migration-incident/fixtures.sh
source "$root/scripts/ops/testdata/migration-incident/fixtures.sh"

incident=$STUB/incident
echo 'do $$ begin create table repaired (id int); end $$;' >"$STUB/good.sql"
prod() { "$tool" --app tadoku-api --incident "$incident" "$@"; }
version() { sql 'select version, dirty from schema_migrations'; }
latest() { find "$1" -name "*-$2.log" | sort | tail -n1 | xargs cat; }
logged() { latest "$1" "$2" | grep -qx "$3"; }
# hold_migration_lock: the failed image's own /migrate takes the migration lock as production's Job does, by running
# a migration 78 that sleeps from 77, which leaves the database at 78 dirty, as the incident found it.
# release_migration_lock ends it.
hold_migration_lock() {
  mkdir -p "$STUB/sleep" && : >"$STUB/sleep/0077_before.up.sql" && echo 'select pg_sleep(600);' >"$STUB/sleep/0078_sleep.up.sql"
  sql 'update schema_migrations set version = 77, dirty = false' >/dev/null
  holder=$(docker run -d --rm --network host -v "$STUB/sleep:/m:ro" -e POSTGRES_HOST=127.0.0.1 -e POSTGRES_PORT="$port" \
    -e POSTGRES_DATABASE="$database" -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres -e POSTGRES_SSLMODE=disable \
    --entrypoint /migrate "$failed_image" -source file:///m up)
  for _ in $(seq 60); do
    [[ $(sql "select count(*) from pg_locks join pg_stat_activity using (pid) where locktype = 'advisory' and application_name = 'migrate-runner'")$(version) == '178|t' ]] && return 0
    sleep 1
  done
  echo "the migrator did not take the lock: $(docker logs "$holder" 2>&1)"
  return 1
}
release_migration_lock() {
  sql "select pg_terminate_backend(pid) from pg_stat_activity where application_name = 'migrate-runner'" >/dev/null
  docker rm -f "$holder" >/dev/null 2>&1 || true
}
changes() { grep -cE 'terminate-op|app set|windows add|create -f|backup create' "$STUB/calls" || true; }
own_windows() { jq --arg d "migration-incident $(cat "$incident/id")" '[.spec.syncWindows[] | select(.description == $d)]' "$STUB/project.json"; }
with_app() {
  local saved
  saved=$(cat "$STUB/application.json")
  jq "$1" <<<"$saved" >"$STUB/application.json"
  "${@:2}"
  local status=$?
  printf '%s\n' "$saved" >"$STUB/application.json"
  return "$status"
}

