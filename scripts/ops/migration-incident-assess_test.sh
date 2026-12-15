#!/usr/bin/env bash
# E2E test for scripts/ops/migration-incident assess and the checks force and repair run before changing the
# database: the physical-schema assessment, --reviewed-by, the migration lock and the inspect cross-check.
set -euo pipefail

# shellcheck source=scripts/ops/testdata/migration-incident/setup.sh
source "$(git rev-parse --show-toplevel)/scripts/ops/testdata/migration-incident/setup.sh"

prod contain --execute >/dev/null 2>&1
prod collect --execute >/dev/null 2>&1
prod backup --database tadoku --pscale-branch main --org tadoku --execute >/dev/null 2>&1
check "setup collected the incident" test -f "$incident/collected"
check "collect recorded the migrator's default schema" test "$(cat "$incident/migration-schema" 2>/dev/null)" = public
force() { prod force --expected-version 78 --target-version "$1" --confirm-target-version "$1" --backup-id b1 "${@:2}"; }
state() { grep -q "state=$1 targets=$2 " "$incident/assessment"; }

check "assess needs a scratch server on this machine" says 'must be on this machine' prod assess --scratch-url postgresql://postgres@db.example.com/postgres --execute
dry_assess() { local n; n=$(changes); prod assess 2>&1 | grep -q 'dry run' && [[ $(changes) == "$n" ]]; }
check "a dry-run assess creates no Job" dry_assess
check "force needs an assessment" says 'needs an assessment' force 77 --reviewed-by ops --execute
check "assess" prod assess --execute
check "assess finds the schema rolled back to 77" state rolled-back 77
check "assess kept the schema diffs" test -e "$incident/assess-78/vs-77.diff"
check "the scratch server's password is not in the evidence" bash -c "! grep -q ':postgres@' '$incident/commands.log'"
check "a scratch URL without a database refuses" says 'must name a database' prod assess \
  --scratch-url 'postgresql://postgres@localhost:5440' --execute
check "a scratch URL whose options redirect the connection refuses" says 'only sslmode' prod assess \
  --scratch-url 'postgresql://postgres@127.0.0.1/postgres?host=db.example.com' --execute
check "force to a version the schema does not match refuses" says 'allows target 77, not 78' force 78 --reviewed-by ops --execute
check "a glob target version refuses" says 'allows target 77, not *' force '*' --reviewed-by ops --execute
check "force needs a reviewer" says 'needs --reviewed-by' force 77 --execute
sql 'create table drift (id int)' >/dev/null
check "force refuses when the schema changed after the assessment" says 'schema changed since' force 77 --reviewed-by ops --execute
check "the refused force changed nothing" test "$(version)" = '78|t'
sql 'drop table drift' >/dev/null
# Migration 0050 revokes execute on copy_production_platform_scoring from PUBLIC; losing that is schema drift.
sql 'grant execute on function copy_production_platform_scoring(text) to public' >/dev/null
check "force refuses when a migration's revoke was lost after the assessment" says 'schema changed since' force 77 --reviewed-by ops --execute
assessed() { prod assess --execute && state "$@"; }
check "assess finds a schema missing a migration's revoke uncertain" assessed uncertain ''
sql 'revoke execute on function copy_production_platform_scoring(text) from public' >/dev/null
# Infrastructure grants roles of its own, such as tadoku_tenant_lifecycle; those are not migration drift.
sql "do \$\$ begin create role tadoku_tenant_lifecycle; exception when duplicate_object then null; end \$\$" >/dev/null
sql 'grant execute on function copy_production_platform_scoring(text) to tadoku_tenant_lifecycle' >/dev/null
check "assess ignores an environment's grants to its own roles" assessed rolled-back 77
# Production's grants hook publishes every keyed table to tadoku_replica for the homelab copy; that is not migration
# drift. Any other publication, publish option, row filter or column list still is.
sql 'create publication tadoku_replica' >/dev/null
sql 'alter publication tadoku_replica set table users, contests' >/dev/null
check "assess ignores the grants hook's replica publication" assessed rolled-back 77
sql 'alter publication tadoku_replica set table users where (id is not null), contests' >/dev/null
check "assess finds a row-filtered replica publication uncertain" assessed uncertain ''
sql 'alter publication tadoku_replica set table users (id), contests' >/dev/null
check "assess finds a replica publication with a column list uncertain" assessed uncertain ''
sql 'alter publication tadoku_replica set table users, contests' >/dev/null
sql "alter publication tadoku_replica set (publish = 'insert')" >/dev/null
check "assess finds a replica publication with other options uncertain" assessed uncertain ''
sql 'drop publication tadoku_replica' >/dev/null
sql 'create publication stray for table users' >/dev/null
check "assess finds another publication uncertain" assessed uncertain ''
sql 'drop publication stray' >/dev/null
check "assess after the publications are gone" assessed rolled-back 77

key=$(python3 -c 'import sys, zlib; print(zlib.crc32(b"public\0schema_migrations\0" + sys.argv[1].encode()) * 1486364155 % 2**32)' "$database")
check "the lock key matches golang-migrate's" test "$(python3 -c 'import zlib; print(zlib.crc32(b"public\0schema_migrations\0tadoku") * 1486364155 % 2**32)')" = 894755172
holder=$(docker run -d --rm --network host "$psql_image" psql -X "postgresql://postgres:postgres@127.0.0.1:$port/$database" \
  -c "select pg_advisory_lock($key)" -c 'select pg_sleep(600)')
for _ in $(seq 30); do [[ $(sql "select count(*) from pg_locks where locktype = 'advisory' and objid = $key") == 1 ]] && break; sleep 1; done
check "force refuses while a migration holds the lock" says 'holds the migration lock' force 77 --reviewed-by ops --execute
check "repair refuses while a migration holds the lock" says 'holds the migration lock' prod repair --sql "$STUB/good.sql" --backup-id b1 --reviewed-by ops --execute
sql "select pg_terminate_backend(pid) from pg_locks where locktype = 'advisory' and objid = $key" >/dev/null
docker rm -f "$holder" >/dev/null 2>&1 || true
check "the refused commands changed nothing" test "$(version)$(sql "select to_regclass('repaired') is null")" = '78|tt'

sql 'create table stray (id int)' >/dev/null
check "assess again" prod assess --execute
check "a schema matching neither version is uncertain" state uncertain ''
check "force refuses an uncertain database" says 'restore from backup or PITR' force 77 --reviewed-by ops --execute
sql 'drop table stray' >/dev/null
docker run --rm --network host -v "$STUB/migrations:/m:ro" "$psql_image" psql -X -q -v ON_ERROR_STOP=1 \
  -f /m/0078_sign_ins.up.sql "postgresql://postgres:postgres@127.0.0.1:$port/$database" >/dev/null
check "assess after migration 78 completed" prod assess --execute
check "assess finds the schema completed" state completed 78
check "force back to 77 refuses a completed migration" says 'allows target 78, not 77' force 77 --reviewed-by ops --execute
check "force to the completed version" force 78 --reviewed-by ops --execute
check "force set version 78" test "$(version)" = '78|f'
check "force recorded its reviewer and assessment" grep -q 'reviewed-by=ops command=force .*state=completed' "$incident/reviews.log"
check "repair records its reviewer and SQL hash" prod repair --sql "$STUB/good.sql" --backup-id b1 --reviewed-by ops --execute
check "the repair's review names the SQL" grep -q "reviewed-by=ops command=repair .*$(sha256sum "$STUB/good.sql" | cut -d' ' -f1)" "$incident/reviews.log"
check "a repair discards the assessment" test ! -e "$incident/assessment"

# A stray PGDATABASE reaches the metadata Job's psql but not migrate-recovery's URL: they read different databases.
sql "create database ${database}_other" postgres >/dev/null
created+=("${database}_other")
sql 'create table schema_migrations (version bigint primary key, dirty boolean not null); insert into schema_migrations values (5, false)' "${database}_other" >/dev/null
jq --arg db "${database}_other" '.spec.template.spec.containers[0].env += [{name: "PGDATABASE", value: $db}]' "$STUB/cluster/jobs/tadoku-api-migrate.json" >"$STUB/job.json"
cp "$STUB/cluster/jobs/tadoku-api-migrate.json" "$STUB/job-ok.json" && mv "$STUB/job.json" "$STUB/cluster/jobs/tadoku-api-migrate.json"
check "collect refuses when inspect and schema_migrations disagree" says 'check the database URL' prod collect --execute
check "a disagreeing collect does not unlock later commands" says 'collect has not completed' prod inspect --execute
mv "$STUB/job-ok.json" "$STUB/cluster/jobs/tadoku-api-migrate.json"
check "collect when they agree" prod collect --execute
check "collect discards the assessment" test ! -e "$incident/assessment"
# normalized on pg_dump 18 output: inline not-null names go, so a 17 and an 18 build compare equal; every other
# not-null form, publication variant and schema keeps its text, so it still differs.
# shellcheck source=scripts/ops/migration-incident-assess.sh
source "$root/scripts/ops/migration-incident-assess.sh"
normalizes() { [[ $(normalized <(printf '%s\n' "$1")) == "$2" ]]; }
keeps() { normalizes "$1" "$1"; }
check "normalized drops a column's not-null name" normalizes $'CREATE TABLE data.jobs (\n    id bigint CONSTRAINT async_outbox_id_not_null NOT NULL,\n    state text DEFAULT \'pending\'::text CONSTRAINT async_outbox_state_not_null NOT NULL\n);' \
  $'CREATE TABLE data.jobs (\n    id bigint NOT NULL,\n    state text DEFAULT \'pending\'::text NOT NULL\n);'
check "normalized keeps a no-inherit column not-null" keeps $'CREATE TABLE data.t (\n    id bigint CONSTRAINT t_id_not_null NOT NULL NO INHERIT\n);'
check "normalized keeps a table constraint" keeps $'CREATE TABLE data.t (\n    id bigint,\n    CONSTRAINT t_check NOT NULL id\n);'
check "normalized keeps a not-valid not-null added later" keeps $'ALTER TABLE data.t\n    ADD CONSTRAINT t_id_nn NOT NULL id NOT VALID;'
check "normalized keeps not-null text in a function body" keeps $'CREATE FUNCTION data.f() RETURNS text\n    AS $$ select \'x CONSTRAINT y NOT NULL\' $$;'
check "normalized drops the grants hook's publication" normalizes $'CREATE PUBLICATION tadoku_replica WITH (publish = \'insert, update, delete, truncate\');\nALTER PUBLICATION tadoku_replica ADD TABLE ONLY data.logs;' ''
for line in "CREATE PUBLICATION tadoku_replica FOR ALL TABLES WITH (publish = 'insert, update, delete, truncate');" \
  "CREATE PUBLICATION tadoku_replica WITH (publish = 'insert, update, delete, truncate', publish_via_partition_root = true);" \
  "CREATE PUBLICATION tadoku_replica WITH (publish = 'insert, update, delete, truncate', publish_generated_columns = stored);" \
  "ALTER PUBLICATION tadoku_replica ADD TABLES IN SCHEMA data;" \
  "ALTER PUBLICATION tadoku_replica ADD TABLE ONLY data.logs WHERE ((id IS NOT NULL));" \
  "ALTER PUBLICATION tadoku_replica ADD TABLE ONLY data.logs (id);" \
  "ALTER PUBLICATION tadoku_replica ADD TABLE ONLY other.logs;" \
  "ALTER PUBLICATION tadoku_replica ADD TABLE ONLY data.\"user\";" \
  "CREATE PUBLICATION stray WITH (publish = 'insert, update, delete, truncate');"; do
  check "normalized keeps: $line" keeps "$line"
done

[[ $failures -eq 0 ]] && echo "migration-incident assess: all cases pass"
exit "$failures"
