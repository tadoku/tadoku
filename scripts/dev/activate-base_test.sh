#!/usr/bin/env bash
# Test for scripts/dev/activate-base.sh. argocd and make are stand-ins in testdata/activate-base/bin, kubectl in
# testdata/base-doctor/bin; the real bootstrap script runs against the stand-in kubectl.
set -euo pipefail

root=$(git rev-parse --show-toplevel)
activate=$root/scripts/dev/activate-base.sh
STUB=$(mktemp -d)
trap 'rm -rf "$STUB"' EXIT
export STUB PATH="$root/scripts/dev/testdata/activate-base/bin:$root/scripts/dev/testdata/base-doctor/bin:$PATH"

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
  if out=$("${@:2}" 2>&1); then return 1; fi
  [[ $out == *"$1"* ]] || { echo "unexpected failure: $out"; return 1; }
}
app() { jq -n --arg rev "${1:-main}" --arg phase "${2:-Succeeded}" --arg server "${3:-https://omni.lab:8100}" \
  '{metadata: {uid: "u-1"}, spec: {source: {repoURL: ($ENV.REPO // "https://github.com/tadoku/tadoku.git"), path: "k8s/dev/base",
    targetRevision: $rev}, destination: {server: $server}},
    status: {operationState: {phase: $phase}}}' >"$STUB/app.json"; }
reset() {
  rm -rf "$STUB"/*
  touch "$STUB/calls"
  app
  mkdir -p "$STUB/secrets/tdk-dev-data"
  for user in tadoku tadoku-owner; do
    jq -n --arg name "$user.tadoku-dev-db.credentials.postgresql.acid.zalan.do" '{apiVersion: "v1", kind: "Secret", type: "Opaque",
      metadata: {name: $name, namespace: "tdk-dev-data"}, data: {username: ("u" | @base64), password: ("p" | @base64)}}' \
      >"$STUB/secrets/tdk-dev-data/$user.tadoku-dev-db.credentials.postgresql.acid.zalan.do.json"
  done
  echo '{"items": [{"kind": "HTTPRoute", "metadata": {"namespace": "tdk-dev-routing", "name": "tadoku-cli-web-base"},
    "spec": {"hostnames": ["tadoku.dev.lab"]}}]}' >"$STUB/routes.json"
}
changed() { grep -qE '^(argocd app sync|make|kubectl .* (apply|create))' "$STUB/calls"; }
# in_order <pattern>...: each pattern first appears in $STUB/calls after the previous one.
in_order() {
  local last=0 n
  for pattern in "$@"; do
    n=$(grep -nE -- "$pattern" "$STUB/calls" | head -1 | cut -d: -f1)
    [[ -n $n && $n -gt $last ]] || { echo "out of order: $pattern"; cat "$STUB/calls"; return 1; }
    last=$n
  done
}

reset
check "--help prints the runbook" bash -c "'$activate' --help | grep -q 'Oathkeeper wave'"
check "without --approved-by it refuses" says 'needs --approved-by' "$activate"
check "an empty --approved-by refuses" says 'needs --approved-by' "$activate" --approved-by '' --execute
check "a refused activation changes nothing" bash -c "! grep -q . '$STUB/calls'"

REPO=https://github.com/someone/fork.git app
check "an Application syncing k8s/dev/base from another repository refuses" says 'tadoku/tadoku' "$activate" --approved-by alice
check "the other repository's Application is not synced, even as a preview" bash -c "! grep -q 'would run: argocd app sync' <(\"$activate\" --approved-by alice 2>&1)"
app
app feature-branch
check "an Application not syncing k8s/dev/base from main refuses" says 'main' "$activate" --approved-by alice
reset
echo https://prod.example:6443 >"$STUB/server"
app main Succeeded https://prod.example:6443
check "a mislabeled context whose server the Application also targets refuses" says 'https://omni.lab:8100' \
  "$activate" --approved-by alice
check "the mislabeled context synced nothing" bash -c "! grep -q 'app sync' '$STUB/calls'"
rm "$STUB/server"
check "an Application deploying to another cluster refuses" says 'destination' "$activate" --approved-by alice
app main Succeeded https://kubernetes.default.svc
echo '{"items": [{"metadata": {"uid": "u-other"}}]}' >"$STUB/applications.json"
check "an in-cluster Application of an Argo CD outside the development cluster refuses" says 'destination' \
  "$activate" --approved-by alice
echo '{"items": [{"metadata": {"uid": "u-1"}}]}' >"$STUB/applications.json"
check "an in-cluster Application of the development cluster's Argo CD runs" "$activate" --approved-by alice
reset
echo '{"items": [{"kind": "Ingress", "metadata": {"namespace": "legacy", "name": "tadoku"},
  "spec": {"rules": [{"host": "tadoku.dev.lab"}]}}]}' >"$STUB/routes.json"
check "a competing route refuses" says 'Ingress legacy/tadoku' "$activate" --approved-by alice --execute
check "a refused activation does not sync" bash -c "! grep -q 'app sync' '$STUB/calls'"

reset
dry_run() {
  local out
  out=$("$activate" --approved-by alice) || return 1
  [[ $out == *"dry run, would run: argocd app sync tadoku-dev"* && $out == *"dry run, would run: make dev-seed EXECUTE=1"* ]] || return 1
  [[ $out == *"Failure modes and gates"* ]] || return 1
  ! changed
}
check "without --execute it only prints the changes and the acceptance gates" dry_run

reset
check "an approved activation runs" "$activate" --approved-by alice --execute
check "it syncs fully, waits for the Secrets, bootstraps, waits for Healthy, then seeds" in_order \
  '^argocd app sync tadoku-dev --async --info approved-by=alice$' 'wait --for=create.*secret/' \
  'apply --server-side' '^argocd app wait tadoku-dev .*--health' '^make dev-seed EXECUTE=1$'
check "the sync is full" bash -c "! grep -qE 'app sync.*--(resource|apply-out-of-sync-only)' '$STUB/calls'"
check "the bootstrap records the approval" jq -e '.metadata.annotations["tadoku.app/bootstrap-approved-by"] == "alice"' \
  "$STUB/secrets/tdk-dev-oathkeeper/dev-oathkeeper-authz.json"

reset
app main Running
check "a sync already running is waited for" "$activate" --approved-by alice --execute
check "a sync already running is not started again" bash -c "! grep -q 'app sync' '$STUB/calls'"

[[ $failures -eq 0 ]] && echo "activate-base: all cases pass"
exit "$failures"
