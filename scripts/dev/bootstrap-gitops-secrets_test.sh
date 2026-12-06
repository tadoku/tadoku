#!/usr/bin/env bash
# Test for scripts/dev/bootstrap-gitops-secrets.sh. kubectl is a stand-in in testdata/bootstrap-gitops-secrets/bin.
set -euo pipefail

root=$(git rev-parse --show-toplevel)
bootstrap() { bash "$root/scripts/dev/bootstrap-gitops-secrets.sh" "$@"; }
STUB=$(mktemp -d)
trap 'rm -rf "$STUB"' EXIT
export STUB PATH="$root/scripts/dev/testdata/bootstrap-gitops-secrets/bin:$PATH"

failures=0
check() {
  local name=$1
  shift
  if ! "$@" >>"${TEST_LOG:-/dev/null}" 2>&1; then
    echo "FAIL: $name"
    failures=$((failures + 1))
  fi
}
says() {
  local out
  if out=$("${@:2}" 2>&1); then return 1; fi
  [[ $out == *"$1"* ]] || { echo "unexpected failure: $out"; return 1; }
}
source_secret() {
  mkdir -p "$STUB/secrets/tdk-dev-data"
  jq -n --arg name "$1" '{apiVersion: "v1", kind: "Secret", type: "Opaque", metadata: {name: $name, namespace: "tdk-dev-data"},
    data: {username: ("u" | @base64), password: ("p" | @base64)}}' >"$STUB/secrets/tdk-dev-data/$1.json"
}
source_secret tadoku.tadoku-dev-db.credentials.postgresql.acid.zalan.do
source_secret tadoku-owner.tadoku-dev-db.credentials.postgresql.acid.zalan.do
touch "$STUB/calls"
writes() { grep -cE 'apply|create' "$STUB/calls" || true; }

help_names_approval() { bootstrap --help | grep -q -- '--approved-by'; }
check "--help names the approval" help_names_approval
check "without --approved-by it refuses" says 'needs --approved-by' bootstrap
check "an empty --approved-by refuses" says 'needs --approved-by' bootstrap --approved-by ''
check "a refused bootstrap writes nothing" test "$(writes)" = 0
preview() { local out; out=$(bootstrap --approved-by alice) && [[ $out == *"Dry run"* ]] && test "$(writes)" = 0; }
check "with approval but without --execute it lists the writes and makes none" preview
check "bootstrap with approval and --execute" bootstrap --approved-by alice --execute
annotated() {
  local n=0 file
  for file in "$STUB"/secrets/tdk-dev-tadoku-api/*.json "$STUB"/secrets/tdk-dev-oathkeeper/*.json; do
    jq -e '.metadata.annotations["tadoku.app/bootstrap-approved-by"] == "alice"' "$file" >/dev/null || return 1
    n=$((n + 1))
  done
  ((n == 5))
}
check "every Secret it wrote records the approval" annotated
check "the source Secrets are untouched" bash -c "! grep -q annotations '$STUB'/secrets/tdk-dev-data/*.json"

[[ $failures -eq 0 ]] && echo "bootstrap-gitops-secrets: all cases pass"
exit "$failures"
