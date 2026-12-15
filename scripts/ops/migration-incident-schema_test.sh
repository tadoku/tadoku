#!/usr/bin/env bash
# E2E test for scripts/ops/migration-incident on a database laid out as production is: every object, schema_migrations
# included, in schema data, which the migrator's connection reaches through its default search_path. golang-migrate
# keys its table and advisory lock on current_schema(), so assess and the lock check must use that schema too, and
# refuse when the migrator's schema cannot be established.
set -euo pipefail

export MIGRATION_SCHEMA=data
# shellcheck source=scripts/ops/testdata/migration-incident/setup.sh
source "$(git rev-parse --show-toplevel)/scripts/ops/testdata/migration-incident/setup.sh"

prod contain --execute >/dev/null 2>&1
check "collect in schema data" prod collect --execute
check "collect recorded the migrator's schema" test "$(cat "$incident/migration-schema" 2>/dev/null)" = data
prod backup --database tadoku --pscale-branch main --org tadoku --execute >/dev/null 2>&1
force() { prod force --expected-version 78 --target-version "$1" --confirm-target-version "$1" --backup-id b1 "${@:2}"; }
state() { grep -q "state=$1 targets=$2 " "$incident/assessment"; }
assessed() { prod assess --execute && state "$@"; }

check "assess builds the migrations in schema data and finds them rolled back to 77" assessed rolled-back 77

key() { python3 -c 'import sys, zlib; print(zlib.crc32(b"\0".join(a.encode() for a in sys.argv[1:])) * 1486364155 % 2**32)' "$1" schema_migrations "$database"; }
holder=$(docker run -d --rm --network host "$psql_image" psql -X "postgresql://postgres:postgres@127.0.0.1:$port/$database" \
  -c "select pg_advisory_lock($(key data))" -c 'select pg_sleep(600)')
for _ in $(seq 30); do [[ $(sql "select count(*) from pg_locks where locktype = 'advisory' and objid = $(key data)") == 1 ]] && break; sleep 1; done
check "repair refuses while a migration holds the lock in schema data" says 'holds the migration lock' \
  prod repair --sql "$STUB/good.sql" --backup-id b1 --reviewed-by ops --execute
check "force refuses while a migration holds the lock in schema data" says 'holds the migration lock' force 77 --reviewed-by ops --execute
sql "select pg_terminate_backend(pid) from pg_locks where locktype = 'advisory' and objid = $(key data)" >/dev/null
docker rm -f "$holder" >/dev/null 2>&1 || true
check "the refused commands changed nothing" test "$(version)$(sql "select to_regclass('repaired') is null")" = '78|tt'

sql 'create table stray (id int)' >/dev/null
check "a stray table in schema data is uncertain" assessed uncertain ''
check "force refuses the uncertain database" says 'restore from backup or PITR' force 77 --reviewed-by ops --execute
sql 'drop table stray' >/dev/null
check "assess again in schema data" assessed rolled-back 77

# A search_path whose first schema lacks schema_migrations: golang-migrate uses current_schema(), so the migrator now
# reads (and its inspect creates) elsewhere.schema_migrations instead of the dirty data.schema_migrations. The
# established schema no longer holds, so every command refuses before touching the database.
sql 'create schema elsewhere' >/dev/null
sql "alter database $database set search_path = elsewhere, data" >/dev/null
check "inspect refuses when the migrator's schema changes" says "migrator's schema changed from data to elsewhere" prod inspect --execute
check "repair refuses when the lock check's schema is not the migrator's" says "not in the migrator's schema data" \
  prod repair --sql "$STUB/good.sql" --backup-id b1 --reviewed-by ops --execute
check "force refuses when the lock check's schema is not the migrator's" says "not in the migrator's schema data" force 77 --reviewed-by ops --execute
check "assess refuses when the migrator's schema changes" says "migrator's schema changed from data to elsewhere" prod assess --execute
check "the refusals changed nothing" test "$(sql 'select version, dirty from data.schema_migrations')$(sql "select to_regclass('data.repaired') is null and to_regclass('elsewhere.repaired') is null")" = '78|tt'

# No schema on the search_path exists: golang-migrate cannot pick a schema, so inspect fails.
sql "alter database $database set search_path = nowhere" >/dev/null
check "inspect refuses when the search_path names no schema" refuses prod inspect --execute
[[ $failures -eq 0 ]] && echo "migration-incident schema: all cases pass"
exit "$failures"
