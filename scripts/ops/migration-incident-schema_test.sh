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
nothing_elsewhere() { [[ $(sql "select to_regclass('elsewhere.schema_migrations') is null") == t ]]; }
# A search_path whose first schema lacks schema_migrations: golang-migrate uses current_schema(), so the migrator
# would read elsewhere.schema_migrations instead of the dirty data.schema_migrations, and its inspect would create it.
sql 'create schema elsewhere' >/dev/null
sql "alter database $database set search_path = elsewhere, data" >/dev/null
check "collect refuses when the migrator's schema lacks schema_migrations" says "cannot establish the migrator's schema" prod collect --execute
check "the refused collect created no schema_migrations" nothing_elsewhere
check "the refused collect recorded no schema" test ! -e "$incident/migration-schema"
sql "alter database $database set search_path = data" >/dev/null
sql 'drop schema elsewhere cascade' >/dev/null

check "collect in schema data" prod collect --execute
check "collect recorded the migrator's schema" test "$(cat "$incident/migration-schema" 2>/dev/null)" = data
prod backup --database tadoku --pscale-branch main --org tadoku --execute >/dev/null 2>&1
force() { prod force --expected-version 78 --target-version "$1" --confirm-target-version "$1" --backup-id b1 "${@:2}"; }
state() { grep -q "state=$1 targets=$2 " "$incident/assessment"; }
assessed() { prod assess --execute && state "$@"; }

check "assess builds the migrations in schema data and finds them rolled back to 77" assessed rolled-back 77

check "the failed image's migrator holds the migration lock in schema data" hold_migration_lock
check "repair refuses while a migration holds the lock in schema data" says 'holds the migration lock' \
  prod repair --sql "$STUB/good.sql" --backup-id b1 --reviewed-by ops --execute
check "force refuses while a migration holds the lock in schema data" says 'holds the migration lock' force 77 --reviewed-by ops --execute
release_migration_lock
check "the refused commands changed nothing" test "$(version)$(sql "select to_regclass('repaired') is null")" = '78|tt'

sql 'create table stray (id int)' >/dev/null
check "a stray table in schema data is uncertain" assessed uncertain ''
check "force refuses the uncertain database" says 'restore from backup or PITR' force 77 --reviewed-by ops --execute
sql 'drop table stray' >/dev/null
check "assess again in schema data" assessed rolled-back 77

# The same search_path after collect established data: every command refuses before touching the database.
sql 'create schema elsewhere' >/dev/null
sql "alter database $database set search_path = elsewhere, data" >/dev/null
check "inspect refuses when schema_migrations is not in the migrator's schema" says "cannot establish the migrator's schema" prod inspect --execute
check "repair refuses when the lock check's schema is not the migrator's" says "not in the migrator's schema data" \
  prod repair --sql "$STUB/good.sql" --backup-id b1 --reviewed-by ops --execute
check "force refuses when the lock check's schema is not the migrator's" says "not in the migrator's schema data" force 77 --reviewed-by ops --execute
check "assess refuses when schema_migrations is not in the migrator's schema" says "cannot establish the migrator's schema" prod assess --execute
check "the refusals changed nothing" test "$(sql 'select version, dirty from data.schema_migrations')$(sql "select to_regclass('data.repaired') is null and to_regclass('elsewhere.repaired') is null")" = '78|tt'
check "the refusals created no schema_migrations" nothing_elsewhere
sql "alter database $database set search_path = data" >/dev/null
sql 'drop schema elsewhere' >/dev/null
check "assess again once the search_path is back" assessed rolled-back 77

# An incident collected before the tool recorded the migrator's schema: repair and force refuse before any Job.
mv "$incident/migration-schema" "$STUB/migration-schema"
jobs=$(changes)
check "repair refuses without a recorded schema" says 'no cross-check has recorded it' \
  prod repair --sql "$STUB/good.sql" --backup-id b1 --reviewed-by ops --execute
check "force refuses without a recorded schema" says 'no cross-check has recorded it' force 77 --reviewed-by ops --execute
check "the refusals without a recorded schema ran no Job" test "$(changes)" = "$jobs"
mv "$STUB/migration-schema" "$incident/migration-schema"

# No schema on the search_path exists: golang-migrate cannot pick a schema, so inspect fails.
sql "alter database $database set search_path = nowhere" >/dev/null
check "inspect refuses when the search_path names no schema" refuses prod inspect --execute
[[ $failures -eq 0 ]] && echo "migration-incident schema: all cases pass"
exit "$failures"
