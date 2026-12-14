#!/usr/bin/env bash
# Test for scripts/dev/branch-db. kubectl and psql are stand-ins in testdata/branch-db/bin.
set -euo pipefail

root=$(git rev-parse --show-toplevel)
tool=$root/scripts/dev/branch-db
STUB=$(mktemp -d)
trap 'rm -rf "$STUB"' EXIT
export STUB PATH="$root/scripts/dev/testdata/branch-db/bin:$PATH" TADOKU_BRANCH_DB_EVIDENCE="$STUB/evidence.log"
route=alice-1a2b3c4d db=tadoku-$route

failures=0
check() {
  local name=$1
  shift
  if ! "$@" >>"${TEST_LOG:-/dev/null}" 2>&1; then
    echo "FAIL: $name"
    failures=$((failures + 1))
  fi
}
# says <text> <command...>: the command fails and its output names the reason.
says() {
  local out
  if out=$("${@:2}" </dev/null 2>&1); then return 1; fi
  [[ $out == *"$1"* ]] || { echo "unexpected failure: $out"; return 1; }
}
reset() {
  echo "4242|tadoku_owner|dev-cli branch database route=$route|0" >"$STUB/database.txt"
  echo '{"items": [{"metadata": {"name": "other", "labels": {"dev-cli.io/route": "bob-00000000"}}}]}' >"$STUB/configmaps.json"
  echo '{"items": [{"metadata": {"namespace": "tdk-dev-tadoku-api", "name": "api"}, "spec": {"template": {"spec": {"containers": [
    {"name": "api", "env": [{"name": "API_POSTGRES_DATABASE", "value": "tadoku"}]}]}}}}]}' >"$STUB/deployments.json"
  rm -f "$STUB/dropped" "$STUB/calls" "$STUB/evidence.log"
  touch "$STUB/calls"
}
db_is() { echo "$1" >"$STUB/database.txt"; }
delete() { "$tool" delete "$route" "$@"; }
not_dropped() { [[ ! -e $STUB/dropped ]]; }

reset
check "--help prints the runbook" bash -c "'$tool' --help | grep -q 'WITH (FORCE)'"
check "an invalid route refuses" says 'invalid route' "$tool" inventory 'Alice;drop'
echo https://prod.example:6443 >"$STUB/server"
check "a context pointing at another cluster refuses" says 'https://omni.lab:8100' "$tool" inventory "$route"
check "the refusal ran no SQL" bash -c "! grep -q -- ' exec ' '$STUB/calls'"
rm "$STUB/server"
check "a clean branch database passes inventory" bash -c "'$tool' inventory $route | grep -q 'oid=4242'"
check "every kubectl call names the development context" bash -c "! grep -v -- '--context homelab-talos-prod' '$STUB/calls' | grep -q '^kubectl'"
db_is ''
check "a missing database refuses" says "$db does not exist" "$tool" inventory "$route"
db_is "4242|tadoku_owner|dev-cli branch database route=bob-00000000|0"
check "a wrong marker refuses" says 'marker' "$tool" inventory "$route"
db_is "4242|postgres|dev-cli branch database route=$route|0"
check "a wrong owner refuses" says 'owner postgres' "$tool" inventory "$route"
db_is "4242|tadoku|dev-cli branch database route=$route|0"
check "owner tadoku passes" "$tool" inventory "$route"
db_is "4242|tadoku_owner|dev-cli branch database route=$route|2"
check "active sessions refuse" says '2 active session' "$tool" inventory "$route"
db_is "4242|postgres||3"
every_mismatch() { local out; out=$("$tool" inventory "$route" 2>&1) && return 1; [[ $out == *owner* && $out == *marker* && $out == *session* ]]; }
check "inventory reports every mismatch" every_mismatch
reset
echo "{\"items\": [{\"metadata\": {\"name\": \"m\", \"labels\": {\"dev-cli.io/route\": \"$route\"}}}]}" >"$STUB/configmaps.json"
check "a live lifecycle marker refuses" says 'lifecycle marker' "$tool" inventory "$route"
reset
sed -i "s/\"value\": \"tadoku\"/\"value\": \"$db\"/" "$STUB/deployments.json"
check "a Deployment using the database refuses" says 'tdk-dev-tadoku-api/api' "$tool" inventory "$route"

reset
check "delete without --approved-by refuses" says 'needs --approved-by' delete --oid 4242 --execute
check "delete without --oid refuses" says 'needs --oid' delete --approved-by alice --execute
check "delete with an earlier database's OID refuses" says 'now has OID 4242' delete --oid 4000 --approved-by alice --execute
check "the replayed approval dropped nothing" not_dropped
check "a dry-run delete" bash -c "'$tool' delete $route --oid 4242 --approved-by alice 2>&1 | grep -q 'dry run, would run: drop database'"
check "the dry run dropped nothing" not_dropped
check "a wrong typed confirmation refuses" says 'confirmation' bash -c "echo tadoku | '$tool' delete $route --oid 4242 --approved-by alice --execute"
check "the refused confirmation dropped nothing" not_dropped
db_is "4242|tadoku_owner|dev-cli branch database route=$route|1"
check "delete refuses a failing inventory" says 'active session' bash -c "echo $db | '$tool' delete $route --oid 4242 --approved-by alice --execute"
check "the failing inventory dropped nothing" not_dropped
reset
check "delete" bash -c "echo $db | '$tool' delete $route --oid 4242 --approved-by alice --execute"
check "delete dropped the database" grep -q "drop database" "$STUB/dropped"
check "delete never forces" bash -c "! grep -qi force '$STUB/dropped'"
rechecks_oid() { grep -qF "d.oid = :'oid'" "$STUB/dropped" && tail -n1 "$STUB/calls" | grep -q 'oid=4242'; }
check "the drop rechecks the approved OID in the same session" rechecks_oid
check "delete recorded the approval" grep -q "approved-by=alice database=$db oid=4242" "$STUB/evidence.log"

[[ $failures -eq 0 ]] && echo "branch-db: all cases pass"
exit "$failures"
