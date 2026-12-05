#!/usr/bin/env bash
# E2E test for scripts/ops/migration-incident. The database is real PostgreSQL from tools/test-services.sh (or
# TADOKU_TEST_POSTGRES_URL), and recovery Jobs run the production migrations image and the psql image with
# docker. Kubernetes, Argo CD and PlanetScale are stand-ins in testdata/migration-incident/bin.
set -euo pipefail

root=$(git rev-parse --show-toplevel)
tool=$root/scripts/ops/migration-incident
psql_image=postgres:17@sha256:97fb53376be3e4fb1a8a61421daa69dcc3bf2fa39bda3259f5245f9a455af1a9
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
check() {
  local name=$1
  shift
  if ! "$@" >>"${TEST_LOG:-/dev/null}" 2>&1; then
    echo "FAIL: $name"
    failures=$((failures + 1))
  fi
}
refuses() { ! "$@"; }
# says <text> <command...>: the command fails and its output names the reason.
says() {
  local out
  if out=$("${@:2}" 2>&1); then return 1; fi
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
sql "create table schema_migrations (version bigint primary key, dirty boolean not null); insert into schema_migrations values (78, true);" >/dev/null

# shellcheck source=scripts/ops/testdata/migration-incident/fixtures.sh
source "$root/scripts/ops/testdata/migration-incident/fixtures.sh"

incident=$STUB/incident
echo 'do $$ begin create table repaired (id int); end $$;' >"$STUB/good.sql"
prod() { "$tool" --app tadoku-api --incident "$incident" "$@"; }
version() { sql 'select version, dirty from schema_migrations'; }
latest() { find "$1" -name "*-$2.log" | sort | tail -n1 | xargs cat; }
logged() { latest "$1" "$2" | grep -qx "$3"; }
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

help_lists_resume() { "$tool" --help | grep -q 'resume --automated'; }
dry_run() { [[ $(prod contain 2>&1) == *'dry run: nothing changed'* && $(changes) == 0 ]]; }
check "--help prints the procedure" help_lists_resume
check "a dry run changes nothing" dry_run
check "automated sync still on: collect refuses" says 'still syncs automatically' prod collect --execute
check "collect refused before creating a Job" test "$(changes)" = 0
check "an Application deploying elsewhere refuses" says 'does not deploy to' with_app '.spec.destination.namespace = "tdk-other"' "$tool" --app tadoku-api --incident "$STUB/elsewhere" contain --execute
check "a failed sync that applied a Deployment refuses" says 'already applied Deployment' with_app '.status.operationState.syncResult.resources += [{kind: "Deployment", name: "tadoku-api", status: "Synced"}]' \
  "$tool" --app tadoku-api --incident "$STUB/deployed" contain --execute
touch "$STUB/fail-terminate"
check "contain fails when the running sync cannot be terminated" says 'permission denied' "$tool" --app tadoku-api --incident "$STUB/terminate" contain --execute
rm "$STUB/fail-terminate"
jq '.items[0].status.availableReplicas = 1' "$STUB/cluster/deployments.json" >"$STUB/deployments.json"
cp "$STUB/cluster/deployments.json" "$STUB/deployments-ok.json" && mv "$STUB/deployments.json" "$STUB/cluster/deployments.json"
check "contain refuses while a Deployment is unavailable" says 'not fully available' "$tool" --app tadoku-api --incident "$STUB/unavailable" contain --execute
mv "$STUB/deployments-ok.json" "$STUB/cluster/deployments.json"
cp "$STUB/application-fixture.json" "$STUB/application.json"
touch "$STUB/deploy-on-terminate"
check "contain fails when the sync applies a Deployment while it stops" says 'before it stopped' "$tool" --app tadoku-api --incident "$STUB/raced" contain --execute
rm "$STUB/deploy-on-terminate"
check "a failed contain does not unlock collect" says 'contain has not completed' "$tool" --app tadoku-api --incident "$STUB/raced" collect --execute
cp "$STUB/application-fixture.json" "$STUB/application.json"
check "contain" prod contain --execute
check "contain waited for the terminated sync to stop" jq -e '.status.operationState.phase == "Failed"' "$STUB/application.json"
check "contain disabled automated sync" jq -e '.spec.syncPolicy.automated.enabled == false' "$STUB/application.json"
check "contain added its own continuous deny window" jq -e '.[0] | .kind == "deny" and .schedule == "* * * * *" and .applications == ["tadoku-api"]' <(own_windows)
check "contain is idempotent" prod contain --execute
check "contain added only one window of its own" jq -e 'length == 1' <(own_windows)
check "another incident's window does not contain this one" says 'no deny sync window from this incident' "$tool" --app tadoku-api --incident "$STUB/other" collect --execute
check "an incident stays bound to its Application" says 'belongs to app=tadoku-api' "$tool" --app tadoku-web --incident "$incident" collect --execute
check "an incident stays bound to production" says 'belongs to app=tadoku-api' "$tool" --branch "$route" --incident "$incident" collect --execute

prod collect >/dev/null 2>&1
check "a dry-run collect does not unlock inspect" says 'collect has not completed' prod inspect --execute
cp "$STUB/cluster/pods.json" "$STUB/pods-ok.json"
jq '.items += [{metadata: {name: "other", labels: {"job-name": "other-job"}}, status: {phase: "Running"}}]' "$STUB/pods-ok.json" >"$STUB/cluster/pods.json"
check "collect refuses while a Job Pod runs" says 'Job Pods are running' prod collect --execute
cp "$STUB/pods-ok.json" "$STUB/cluster/pods.json"
check "collect" prod collect --execute
mv "$STUB/cluster/jobs/tadoku-api-migrate.json" "$STUB/failed-job.json"
check "collect fails once the failed Job is gone" refuses prod collect --execute
check "a failed collect keeps the earlier evidence" jq -e '.metadata.name == "tadoku-api-migrate"' "$incident/job.json"
check "a failed collect needs a new collect" says 'collect has not completed' prod inspect --execute
mv "$STUB/failed-job.json" "$STUB/cluster/jobs/tadoku-api-migrate.json"
cp "$STUB/cluster/pods.json" "$STUB/pods-ok.json" && echo '{"items": []}' >"$STUB/cluster/pods.json"
check "collect after the Pods are gone keeps the image" prod collect --accept-missing-evidence --execute
check "collect kept the Pods it saw before" jq -e '.items | length == 1' "$incident/pods.json"
cp "$STUB/pods-ok.json" "$STUB/cluster/pods.json"
check "collect again" prod collect --execute
check "a complete collect clears missing evidence" test ! -e "$incident/missing-evidence.txt"
jq '.spec.backoffLimit = 2' "$incident/job.json" >"$STUB/retrying.json" && cp "$incident/job.json" "$STUB/job-ok.json" && mv "$STUB/retrying.json" "$incident/job.json"
check "a retrying failed Job refuses" says 'the failed Job retries' prod inspect --execute
mv "$STUB/job-ok.json" "$incident/job.json"
check "collect kept the failed Job, its logs and the Application" test -s "$incident/job.json" -a -s "$incident/job.log" -a -s "$incident/application.json"
check "collect recorded the failed image digest" grep -qx "$failed_image" "$incident/image.txt"
check "collect listed the image's migrations" grep -qx '0078_sign_ins.up.sql' "$incident/migrations.txt"
check "collect ran inspect on the database" logged "$incident" inspect 'version=78 dirty=true'
owner_and_version() { latest "$incident" metadata | grep -q 'postgres' && latest "$incident" metadata | grep -qE '^ *78 \| t$'; }
check "collect read owner and schema_migrations" owner_and_version
rendered() {
  prod render-job inspect | jq -e --arg image "$failed_image" '(.spec | has("ttlSecondsAfterFinished") | not) and (.spec.template.spec.containers[0]
    | .image == $image and .env[0].valueFrom.secretKeyRef.name == "tadoku-planetscale-admin" and .args == ["-source", "file:///migrations", "inspect"])'
}
check "render-job pins the digest, reuses the Secret and keeps no TTL" rendered
rendered_sql() {
  prod render-job repair --sql "$STUB/good.sql" | jq -e --arg sql "$(sed 's/\$/$$/g' "$STUB/good.sql")" 'any(.spec.template.spec.containers[0].env[]; .name == "INCIDENT_SQL" and .value == $sql)'
}
check "render-job repair carries the escaped SQL" rendered_sql
check "render-job repair without SQL refuses" says 'needs --sql' prod render-job repair
check "render-job refuses a tag" refuses prod render-job inspect --image "${failed_image%@*}:prod"

force() { prod force --expected-version 78 --target-version 77 --confirm-target-version 77 --execute "$@"; }
check "force without a backup refuses" says 'needs --backup-id' force
check "repair without a backup refuses" refuses prod repair --sql "$STUB/good.sql" --execute
dry_backup() { local n; n=$(changes); prod backup --database tadoku --pscale-branch main --org tadoku && [[ $(changes) == "$n" ]]; }
check "a dry-run backup changes nothing" dry_backup
check "a backup of a branch other than production refuses" says 'not the production branch' prod backup --database tadoku --pscale-branch staging --org tadoku --execute
touch "$STUB/fail-backup"
check "a failed backup fails" says 'backup b1 failed' prod backup --database tadoku --pscale-branch main --org tadoku --execute
rm "$STUB/fail-backup"
check "a failed backup unlocks nothing" says 'no incident backup' force --backup-id b0
echo 'other main tadoku b1' >"$incident/backup.pending"
check "a pending backup of another database is not adopted" says 'other/main' prod backup --database tadoku --pscale-branch main --org tadoku --execute
check "the other database's pending backup was not recorded" test ! -e "$incident/backup"
rm "$incident/backup.pending"
check "backup" prod backup --database tadoku --pscale-branch main --org tadoku --execute
before=$(changes)
dry_runs() {
  prod repair --sql "$STUB/good.sql" --backup-id b1 &&
    prod force --expected-version 78 --target-version 77 --confirm-target-version 77 --backup-id b1 &&
    prod resume --manual-sync --image "$failed_image" --smoke-url x --check-sql "$STUB/good.sql" &&
    [[ $(changes) == "$before" && $(version) == '78|t' && $(grep -c 'windows enable-manual-sync' "$STUB/calls") == 0 ]]
}
check "dry runs of repair, force and resume change nothing" dry_runs
check "backup again reuses the incident backup" prod backup --database tadoku --pscale-branch main --org tadoku --execute
check "backup of another database refuses" says 'other/main' prod backup --database other --pscale-branch main --org tadoku --execute
check "backup was created once" test "$(grep -c 'backup create' "$STUB/calls")" = 2
check "force with an unknown backup refuses" says 'is not this incident' force --backup-id b2
check "force with an older backup than the incident's refuses" says 'is not this incident' force --backup-id b0
check "metadata unchanged by refused commands" test "$(version)" = '78|t'

echo 'create table repaired (id int); select 1 / 0;' >"$STUB/bad.sql"
check "failing repair SQL fails" refuses prod repair --sql "$STUB/bad.sql" --backup-id b1 --execute
check "failing repair SQL rolled back" test "$(sql "select to_regclass('repaired') is null")" = t
check "repair SQL is kept with its hash" test -s "$incident/repair-$(sha256sum "$STUB/bad.sql" | cut -d' ' -f1).sql"
check "repair" prod repair --sql "$STUB/good.sql" --backup-id b1 --execute
check "repair applied the SQL" test "$(sql "select to_regclass('repaired') is not null")" = t

check "force" force --backup-id b1
check "force set the target version" test "$(version)" = '77|f'
check "force ran a separate inspect" logged "$incident" inspect 'version=77 dirty=false'

sql 'update schema_migrations set version = 78, dirty = false' >/dev/null
echo 'select count(*) from repaired;' >"$STUB/check.sql"
echo 'insert into repaired values (1);' >"$STUB/write.sql"
resume() { prod resume --manual-sync --image "$failed_image" --smoke-url "file://$STUB/project.json" --check-sql "$1" --execute; }
manual_sync_off() { own_windows | jq -e 'length == 1 and (.[0].manualSync // false) != true'; }
check "resume --automated before the manual sync refuses" refuses prod resume --automated --execute
touch "$STUB/fail-sync"
check "resume with a failing sync fails" refuses resume "$STUB/check.sql"
check "a failed resume keeps the window and manual sync off" manual_sync_off
rm "$STUB/fail-sync"
check "resume runs the data check read-only" says 'check-' resume "$STUB/write.sql"
check "the read-only data check wrote nothing" test "$(sql 'select count(*) from repaired')" = 0
own_index() { jq --arg d "migration-incident $(cat "$incident/id")" '.spec.syncWindows | to_entries[] | select(.value.description == $d) | .key' "$STUB/project.json"; }
argocd proj windows enable-manual-sync tadoku "$(own_index)"
check "a window left open for manual sync is not containment" says 'no deny sync window from this incident' prod inspect --execute
argocd proj windows disable-manual-sync tadoku "$(own_index)"
touch "$STUB/fail-disable"
check "resume fails when manual sync cannot be turned off" says 'could not turn manual sync off' resume "$STUB/check.sql"
rm "$STUB/fail-disable"
check "manual sync left on starts no soak" says 'run resume --manual-sync first' prod resume --automated --execute
argocd proj windows disable-manual-sync tadoku "$(own_index)"
check "resume --manual-sync" resume "$STUB/check.sql"
check "resume keeps the window with manual sync off until automated" manual_sync_off
check "resume reran the migration with no change" logged "$incident" migrate 'no change'
check "resume --automated during the soak refuses" says 'soak runs until' prod resume --automated --execute
echo $(($(date +%s) - 86401)) >"$incident/manual-sync-finished"
touch "$STUB/fail-sync"
check "a later failed resume fails" refuses resume "$STUB/check.sql"
rm "$STUB/fail-sync"
check "a failed resume resets the soak" says 'run resume --manual-sync first' prod resume --automated --execute
check "resume --manual-sync again" resume "$STUB/check.sql"
echo $(($(date +%s) - 86401)) >"$incident/manual-sync-finished"
echo 'select 1;' >"$STUB/noop.sql"
check "repair during the soak" prod repair --sql "$STUB/noop.sql" --backup-id b1 --execute
check "a repair restarts the soak" says 'run resume --manual-sync first' prod resume --automated --execute
check "resume --manual-sync after the repair" resume "$STUB/check.sql"
echo $(($(date +%s) - 86401)) >"$incident/manual-sync-finished"
argocd proj windows enable-manual-sync tadoku "$(own_index)"
check "resume --automated refuses while manual sync is on" says 'manual sync is on' prod resume --automated --execute
check "contain adds no second window while manual sync is on" says 'manual sync is on' with_app '.status.operationState = {phase: "Failed"}' prod contain --execute
touch "$STUB/fail-proj-get"
check "a failed project read stops resume --automated" says 'cannot read Argo CD project' prod resume --automated --execute
touch "$STUB/fail-proj-get"
check "a failed project read stops contain" says 'cannot read Argo CD project' with_app '.status.operationState = {phase: "Failed"}' prod contain --execute
rm -f "$STUB/fail-proj-get"
check "failed project reads restored nothing and added no window" jq -e 'length == 1' <(own_windows)
argocd proj windows disable-manual-sync tadoku "$(own_index)"
check "resume --automated after the soak" prod resume --automated --execute
removed_own_window() { own_windows | jq -e 'length == 0' && jq -e 'any(.spec.syncWindows[]; .description == "nightly maintenance")' "$STUB/project.json"; }
check "resume --automated removed only its own window" removed_own_window
check "resume --automated restored the sync policy" jq -e '.spec.syncPolicy.automated == {"prune": true, "selfHeal": true}' "$STUB/application.json"

branch_db=tadoku-$route
jq --arg db "$branch_db" --arg name "migrate-$route" '.metadata.name = $name | .metadata.namespace = "tdk-dev-data" | .spec.template.spec.initContainers = .spec.template.spec.containers
  | .spec.template.spec.containers = [{name: "grants", image: "postgres"}]
  | .spec.template.spec.initContainers[0].env |= map(if .name == "POSTGRES_DATABASE" then {name, value: $db} else . end)' \
  "$STUB/cluster/jobs/tadoku-api-migrate.json" >"$STUB/cluster/jobs/migrate-$route.json"
sql "create database \"$branch_db\"" postgres >/dev/null
created+=("$branch_db")
sql 'create table schema_migrations (version bigint primary key, dirty boolean not null); insert into schema_migrations values (5, true);' "$branch_db" >/dev/null
branch=$STUB/branch
check "branch collect without the failed Job's logs refuses" says 'missing evidence'  "$tool" --branch "$route" --incident "$branch" collect --execute
check "branch collect accepting missing logs needs no Argo CD" "$tool" --branch "$route" --incident "$branch" collect --accept-missing-evidence --execute
check "branch collect picked the branch's Job" jq -e --arg name "migrate-$route" '.metadata.name == $name' "$branch/job.json"
check "branch collect recorded the missing evidence" grep -q 'logs' "$branch/missing-evidence.txt"
check "branch collect inspected the branch database" logged "$branch" inspect 'version=5 dirty=true'
check "branch contain refuses" refuses "$tool" --branch "$route" --incident "$branch" contain --execute
[[ $failures -eq 0 ]] && echo "migration-incident: all cases pass"
exit "$failures"
