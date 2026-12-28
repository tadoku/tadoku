#!/usr/bin/env bash
# Test for scripts/dev/base-doctor.sh. kubectl is a stand-in in testdata/base-doctor/bin.
set -euo pipefail

root=$(git rev-parse --show-toplevel)
doctor=$root/scripts/dev/base-doctor.sh
STUB=$(mktemp -d)
trap 'rm -rf "$STUB"' EXIT
export STUB PATH="$root/scripts/dev/testdata/base-doctor/bin:$PATH"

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
secret() { # secret <namespace> <name> <key=value>...
  mkdir -p "$STUB/secrets/$1"
  local data='{}' pair
  for pair in "${@:3}"; do data=$(jq --arg k "${pair%%=*}" --arg v "${pair#*=}" '.[$k] = ($v | @base64)' <<<"$data"); done
  jq -n --arg ns "$1" --arg name "$2" --argjson data "$data" \
    '{apiVersion: "v1", kind: "Secret", type: "Opaque", metadata: {name: $name, namespace: $ns}, data: $data}' >"$STUB/secrets/$1/$2.json"
}
route() { # route <kind> <namespace> <name> <host> [labels-json] [httproute-rules-json]
  jq -n --arg kind "$1" --arg ns "$2" --arg name "$3" --arg host "$4" --argjson labels "${5:-{\}}" \
    --argjson rules "${6:-[]}" '{kind: $kind, metadata: {namespace: $ns, name: $name, labels: $labels},
    spec: (if $kind == "Ingress" then {rules: [{host: $host}]} else {hostnames: [$host], rules: $rules} end)}'
}
dev_cli='{"dev-cli.io/managed-by": "dev-cli"}'
scoped='[{"matches": [{"headers": [{"name": "x-dev-route", "value": "alice-1a2b3c4d"}]}]}]'
gateway='{"backendRefs":[{"group":"","kind":"Service","name":"dev-cli-playground-gateway","namespace":"envoy-gateway-system","port":80}]}'
redirect='{"filters":[{"type":"RequestRedirect","requestRedirect":{"scheme":"https","statusCode":308}}]}'

routes() { jq -s '{items: .}' >"$STUB/routes.json"; }
reset() {
  rm -rf "$STUB"/*
  touch "$STUB/calls"
  local db=credentials.postgresql.acid.zalan.do
  secret tdk-dev-data "tadoku.tadoku-dev-db.$db" username=u password=p
  secret tdk-dev-tadoku-api "tadoku.tadoku-dev-db.$db" username=u password=p
  secret tdk-dev-data "tadoku-owner.tadoku-dev-db.$db" username=u password=p
  secret tdk-dev-oathkeeper dev-oathkeeper-jwks jwks.json=k
  secret tdk-dev-oathkeeper dev-oathkeeper-authz token=t
  secret tdk-dev-tadoku-api dev-oathkeeper-authz token=t
  { route HTTPRoute tdk-dev-routing tadoku-cli-proxy-base account.tadoku.lab
    route HTTPRoute tdk-dev-frontend-auth auth-edge account.tadoku.lab '{}' "[$gateway]"
    route HTTPRoute tdk-dev-routing web-redirect tadoku.lab '{}' "[$redirect]"
    route HTTPRoute tdk-dev-routing alice-1a2b3c4d next.tadoku.lab "$dev_cli" "$scoped"
    route HTTPRoute tdk-dev-routing bob-5e6f7a8b bob-5e6f7a8b.branches.lab "$dev_cli"
    route Ingress other unrelated other.lab; } | routes
  echo '{"spec": {"replicas": 1}, "status": {"availableReplicas": 1}}' >"$STUB/worker.json"
}

reset
check "--help prints the recovery table" bash -c "'$doctor' --help | grep -q 'Oathkeeper wave'"
check "a healthy base passes every check" "$doctor"
check "it only reads" bash -c "! grep -qE ' (apply|create|patch|delete|annotate|label|rollout) ' '$STUB/calls'"
check "every kubectl call names the development context" bash -c "! grep -v -- '--context homelab-talos-prod' '$STUB/calls' | grep -q '^kubectl'"
check "an unknown check refuses" says 'unknown check' "$doctor" nope

rm "$STUB/secrets/tdk-dev-oathkeeper/dev-oathkeeper-jwks.json"
check "a missing runtime Secret fails with the bootstrap action" says 'bootstrap-gitops-secrets.sh --approved-by' "$doctor" secrets
reset
check "present runtime Secrets pass" "$doctor" secrets
rm "$STUB/secrets/tdk-dev-data/tadoku-owner.tadoku-dev-db.credentials.postgresql.acid.zalan.do.json"
check "a missing schema owner Secret fails" says 'missing Secret tdk-dev-data/tadoku-owner' "$doctor" secrets
reset

secret tdk-dev-data tadoku.tadoku-dev-db.credentials.postgresql.acid.zalan.do username=u password=rotated
check "a rotated credential fails with the credentials action" says 'development-credentials.md' "$doctor" credentials
reset
rm "$STUB/secrets/tdk-dev-data/tadoku.tadoku-dev-db.credentials.postgresql.acid.zalan.do.json"
check "a missing operator source Secret fails even with its copy present" says 'missing tdk-dev-data/tadoku.' \
  "$doctor" credentials
reset
check "matching credentials pass" "$doctor" credentials

{ route HTTPRoute tdk-dev-routing tadoku-cli-proxy-base account.tadoku.lab
  route Ingress legacy tadoku account.tadoku.lab; } | routes
check "a competing Ingress fails and names it" says 'Ingress legacy/tadoku' "$doctor" routes
route HTTPRoute tdk-dev-other alice-1a2b3c4d next.tadoku.lab '{"dev-cli.io/managed-by": "dev-cli"}' | routes
check "a dev-cli route outside tdk-dev-routing competes" says 'tdk-dev-other/alice-1a2b3c4d' "$doctor" routes
route HTTPRoute tdk-dev-routing mallory-0a0b0c0d tadoku.lab "$dev_cli" | routes
check "a dev-cli route catching all of a canonical host competes" says 'tdk-dev-routing/mallory-0a0b0c0d' "$doctor" routes
route HTTPRoute tdk-dev-routing mallory-0a0b0c0d tadoku.lab "$dev_cli" "$(jq -c '. + [{}]' <<<"$scoped")" | routes
check "a dev-cli route with one unscoped rule on a canonical host competes" says 'mallory-0a0b0c0d' "$doctor" routes
route HTTPRoute other wildcard '*.lab' | routes
check "a wildcard route over a canonical host competes" says 'other/wildcard' "$doctor" routes
route HTTPRoute tdk-dev-routing edge tadoku.lab '{}' "[$gateway,$redirect]" | routes
check "every rule forwards to the gateway or upgrades to HTTPS" "$doctor" routes
competes() {
  route HTTPRoute tdk-dev-routing edge tadoku.lab '{}' "[$gateway,$redirect]" | jq "$1" | routes
  says 'tdk-dev-routing/edge' "$doctor" routes
}
check "one rule with another backend competes" competes '.spec.rules += [{"backendRefs":[{"name":"other","port":80}]}]'
check "a second backend competes" competes '.spec.rules[0].backendRefs += [{"name":"other","port":80}]'
check "a namesake in the local namespace competes" competes 'del(.spec.rules[0].backendRefs[0].namespace)'
check "a different gateway port competes" competes '.spec.rules[0].backendRefs[0].port = 8080'
check "a mirror alongside the gateway competes" competes \
  '.spec.rules[0].filters = [{"type":"RequestMirror","requestMirror":{"backendRef":{"name":"other","port":80}}}]'
check "a redirect with another backend competes" competes '.spec.rules[1].backendRefs = [{"name":"other","port":80}]'
check "an HTTPS redirect to another host competes" competes '.spec.rules[1].filters[0].requestRedirect.hostname = "other.lab"'
check "an HTTPS redirect to another port competes" competes '.spec.rules[1].filters[0].requestRedirect.port = 8443'
check "an HTTP redirect competes" competes '.spec.rules[1].filters[0].requestRedirect.scheme = "http"'
check "an empty rule competes" competes '.spec.rules += [{}]'
reset
check "base, gateway, HTTPS redirect and dev-cli routes do not compete" "$doctor" routes

echo '{"spec": {"replicas": 1}, "status": {}}' >"$STUB/worker.json"
check "an unavailable worker fails with the leaderboard action" says 'leaderboard-freshness' "$doctor" worker
reset
check "an available worker passes" "$doctor" worker

[[ $failures -eq 0 ]] && echo "base-doctor: all cases pass"
exit "$failures"
