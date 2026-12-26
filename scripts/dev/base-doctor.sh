#!/usr/bin/env bash
# Usage: scripts/dev/base-doctor.sh [secrets] [credentials] [routes] [worker]
#
# DEVELOPMENT ONLY (context homelab-talos-prod, Tadoku's tdk-dev-* namespaces of the shared homelab cluster). Read-only checks of the Argo CD development base in k8s/dev/base;
# with no arguments it runs every check. Each failing check prints what it found and the recovery action, and the
# command exits non-zero if any check failed:
#
#   secrets      The runtime Secrets exist. Symptom: the initial sync waits at the Oathkeeper wave.
#                Action: once the namespaces and operator Secrets exist, run
#                bash scripts/dev/bootstrap-gitops-secrets.sh --approved-by <name> --execute.
#   credentials  The copies of the operator database credentials and the Oathkeeper token match their sources.
#                Symptom: consumers fail after operator credentials rotated.
#                Action: see docs/docs/operations/development-credentials.md.
#   routes       No Ingress or HTTPRoute competes with the base on a canonical host (see k8s/dev/base/routing).
#                Routes to the development gateway and same-host HTTPS redirects are expected.
#                Symptom: resources are healthy but a host serves another workload.
#                Branch ListenerSets, and HTTPRoutes labelled dev-cli.io/managed-by=dev-cli in tdk-dev-routing
#                whose every rule needs a header match, are expected. Action: remove or re-host the competing route, with approval from its owner.
#   worker       The tadoku-worker Deployment is available. Symptom: leaderboards are stale.
#                Leaderboard reads do not depend on the worker; see
#                docs/docs/tadoku-api/jobs-operations.md#leaderboard-freshness-and-worker-health.
#
# Do not restart shared services or delete databases as a troubleshooting shortcut, and do not delete old
# resources or data without explicit approval.
set -euo pipefail
set +x

root=$(cd "$(dirname "$0")/../.." && pwd)
die() { echo "$*" >&2; exit 1; }
kube() { kubectl --context homelab-talos-prod "$@"; }
db=tadoku-dev-db.credentials.postgresql.acid.zalan.do

checks=()
for arg in "$@"; do
  case $arg in
    -h | --help) sed -n '2,/^set /{/^#/s/^# \{0,1\}//p}' "$0"; exit 0 ;;
    secrets | credentials | routes | worker) checks+=("$arg") ;;
    *) die "unknown check $arg; see --help" ;;
  esac
done
((${#checks[@]})) || checks=(secrets credentials routes worker)

data() { kube -n "$1" get secret "$2" --ignore-not-found -o json | jq -c '.data // empty'; }

check_secrets() {
  local ok=0 ns name found
  while read -r ns name; do
    found=$(data "$ns" "$name") || { echo "cannot read $ns/$name"; ok=1; continue; }
    [[ -n $found ]] || { echo "missing Secret $ns/$name"; ok=1; }
  done <<EOF
tdk-dev-tadoku-api tadoku.$db
tdk-dev-tadoku-api tadoku-owner.$db
tdk-dev-oathkeeper dev-oathkeeper-jwks
tdk-dev-oathkeeper dev-oathkeeper-authz
tdk-dev-tadoku-api dev-oathkeeper-authz
EOF
  ((ok == 0)) || echo "Action: once the namespaces and operator Secrets exist, run bash scripts/dev/bootstrap-gitops-secrets.sh --approved-by <name> --execute."
  return "$ok"
}

check_credentials() {
  local ok=0 from to name source copy
  while read -r from to name; do
    source=$(data "$from" "$name") && copy=$(data "$to" "$name") || { echo "cannot read $name"; ok=1; continue; }
    if [[ -z $source || -z $copy ]]; then
      [[ -n $source ]] || echo "missing $from/$name"
      [[ -n $copy ]] || echo "missing $to/$name"
      ok=1
    elif [[ $source != "$copy" ]]; then
      echo "$to/$name differs from $from/$name"
      ok=1
    fi
  done <<EOF
tdk-dev-data tdk-dev-tadoku-api tadoku.$db
tdk-dev-data tdk-dev-tadoku-api tadoku-owner.$db
tdk-dev-oathkeeper tdk-dev-tadoku-api dev-oathkeeper-authz
EOF
  ((ok == 0)) || echo "Action: see docs/docs/operations/development-credentials.md."
  return "$ok"
}

# The base's own routes as "HTTPRoute tdk-dev-routing/<name>" lines and its canonical (*.lab) hosts.
base_routes() { awk '/^kind:/ { kind = $2 } /^  name:/ && kind == "HTTPRoute" { print "HTTPRoute tdk-dev-routing/" $2 }' "$root/k8s/dev/base/routing/resources.yaml"; }
canonical_hosts() { awk '/^  hostnames:/ { h = 1; next } h && /^    - / { print $2; next } { h = 0 }' "$root/k8s/dev/base/routing/resources.yaml" | grep '\.lab$' | sort -u; }

check_routes() {
  local competing
  competing=$(kube get ingress,httproute -A -o json | jq -r \
    --argjson hosts "$(canonical_hosts | jq -R . | jq -s .)" --argjson own "$(base_routes | jq -R . | jq -s .)" '
    # The edge routes live outside this repository. Check every destination, including filters that can mirror traffic.
    def headers_only: all(.filters[]?; .type == "RequestHeaderModifier" or .type == "ResponseHeaderModifier");
    def gateway($ns):
      (.backendRefs | length) > 0 and headers_only and all(.backendRefs[];
        (.group // "") == "" and (.kind // "Service") == "Service" and (.namespace // $ns) == "envoy-gateway-system"
        and .name == "dev-cli-playground-gateway" and .port == 80 and headers_only);
    def https_redirect($names):
      (.backendRefs | length) == 0 and (.filters | length) == 1 and (.filters[0] |
        .type == "RequestRedirect" and (.requestRedirect |
          .scheme == "https" and (.port // 443) == 443 and (.hostname == null or [.hostname] == $names)));
    .items[]
    | "\(.kind) \(.metadata.namespace)/\(.metadata.name)" as $id
    | select(($own | index($id)) | not)
    | .metadata.namespace as $ns | .spec.hostnames as $names
    | select(.kind == "HTTPRoute" and (.spec.rules | length) > 0
        and all(.spec.rules[]; gateway($ns) or https_redirect($names)) | not)
    # A branch route shares a canonical host only when every rule needs a header match, as dev-cli selects a branch.
    | select(.metadata.namespace == "tdk-dev-routing" and .metadata.labels["dev-cli.io/managed-by"] == "dev-cli"
        and all(.spec.rules[]?; (.matches // []) as $m | ($m | length) > 0 and all($m[]; (.headers // []) | length > 0))
        and (.spec.rules | length) > 0 | not)
    | [.spec.hostnames[]?, .spec.rules[]?.host?, .spec.tls[]?.hosts[]?] | map(select(. != null)) as $h
    | select(any($h[]; . as $x | any($hosts[]; . == $x or ($x | startswith("*.")) and endswith($x[1:]))))
    | "\($id) serves \($h | unique | join(","))"') || { echo "cannot list Ingresses and HTTPRoutes"; return 1; }
  [[ -z $competing ]] && return
  echo "$competing"
  echo "Action: remove or re-host the competing route, with approval from its owner."
  return 1
}

check_worker() {
  kube -n tdk-dev-tadoku-api get deployment tadoku-worker -o json |
    jq -e '(.status.availableReplicas // 0) >= ([.spec.replicas // 1, 1] | max)' >/dev/null && return
  echo "tdk-dev-tadoku-api/tadoku-worker is not available"
  echo "Action: leaderboard reads do not depend on the worker; see docs/docs/tadoku-api/jobs-operations.md#leaderboard-freshness-and-worker-health."
  return 1
}

failed=0
for check in "${checks[@]}"; do
  if "check_$check"; then echo "ok: $check"; else echo "FAILED: $check"; failed=1; fi
done
exit "$failed"
