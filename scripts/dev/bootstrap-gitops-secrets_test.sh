#!/usr/bin/env bash
# Test for scripts/dev/bootstrap-gitops-secrets.sh. kubectl is a stand-in in testdata/bootstrap-gitops-secrets/bin.
set -euo pipefail

root=$(git rev-parse --show-toplevel)
bootstrap() { bash "$root/scripts/dev/bootstrap-gitops-secrets.sh" "$@"; }
STUB=$(mktemp -d)
trap 'chmod -R u+w "$STUB"; rm -rf "$STUB"' EXIT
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
# The bootstrap writes no file and prints no key: generated keys go only into Secrets (the stand-in's $STUB).
# isolated ro|rw <args> runs a copy of the script from a fixture laid out like a checkout, with an existing
# .dev/local/x.key, and its working directory, HOME and TMPDIR inside the fixture. ro makes the whole fixture
# read-only, so any write there fails the run, even one deleted later; rw keeps it writable, so a write the script
# tolerates stays behind. Either way the fixture's paths and file hashes must not change. Output goes to $STUB/output.
snapshot() { find "$1" | sort; find "$1" -type f -exec sha256sum {} + | sort; }
isolated() {
  local dir before after
  dir=$(mktemp -d -p "$STUB")
  mkdir -p "$dir/work" "$dir/home" "$dir/tmp" "$dir/repo/scripts/dev" "$dir/repo/.dev/local"
  cp "$root/scripts/dev/bootstrap-gitops-secrets.sh" "$dir/repo/scripts/dev/"
  echo existing >"$dir/repo/.dev/local/x.key"
  git init -q "$dir/repo"
  [[ $1 == rw ]] || chmod -R a-w "$dir"
  before=$(snapshot "$dir")
  if ! (cd "$dir/work" && HOME=$dir/home TMPDIR=$dir/tmp bash "$dir/repo/scripts/dev/bootstrap-gitops-secrets.sh" \
    "${@:2}") >"$STUB/output" 2>&1; then
    cat "$STUB/output"
    return 1
  fi
  cat "$STUB/output"
  after=$(snapshot "$dir")
  [[ $before == "$after" ]] || { echo "the bootstrap wrote files:"; diff <(echo "$before") <(echo "$after"); return 1; }
}
preview() { local out; out=$(isolated "$1" --approved-by alice) && [[ $out == *"Dry run"* ]] && test "$(writes)" = 0; }
check "with approval but without --execute it lists the writes and makes none, read-only" preview ro
check "with approval but without --execute it writes no file" preview rw
check "bootstrap with approval and --execute writes no file" isolated rw --approved-by alice --execute
rm -rf "$STUB/secrets/tdk-dev-tadoku-api" "$STUB/secrets/tdk-dev-oathkeeper"
check "bootstrap with approval and --execute, read-only" isolated ro --approved-by alice --execute
# Every generated value as stored (base64) and decoded, and each private part of the JWK: 2 + 2 + 6 strings.
prints_no_key() {
  local key n=0
  while IFS= read -r key; do
    [[ ${#key} -ge 32 ]] && ! grep -qF -- "$key" "$STUB/output" || return 1
    n=$((n + 1))
  done < <(jq -r '.data[] | ., @base64d, (@base64d | fromjson? | .keys[]? | .d, .p, .q, .dp, .dq, .qi)' \
    "$STUB"/secrets/tdk-dev-oathkeeper/*.json)
  ((n == 10))
}
check "its output holds none of the keys it generated" prints_no_key
annotated() {
  local n=0 file
  for file in "$STUB"/secrets/tdk-dev-tadoku-api/*.json "$STUB"/secrets/tdk-dev-oathkeeper/*.json; do
    jq -e '.metadata.annotations["tadoku.app/bootstrap-approved-by"] == "alice"' "$file" >/dev/null || return 1
    n=$((n + 1))
  done
  ((n == 4))
}
check "every Secret it wrote records the approval" annotated
check "the schema owner's credential stays out of tdk-dev-tadoku-api" test ! -e "$STUB/secrets/tdk-dev-tadoku-api/tadoku-owner.tadoku-dev-db.credentials.postgresql.acid.zalan.do.json"
check "the source Secrets are untouched" bash -c "! grep -q annotations '$STUB'/secrets/tdk-dev-data/*.json"

[[ $failures -eq 0 ]] && echo "bootstrap-gitops-secrets: all cases pass"
exit "$failures"
