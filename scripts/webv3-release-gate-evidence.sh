# shellcheck shell=bash
# Pod evidence collected by webv3-release-gate.sh before teardown.

api_snapshot() {
  local route=$1 file=$2
  if ! timeout 5 kubectl --context "$context" -n tdk-dev-tadoku-api get pods \
    -l "dev-cli.io/route=$route,dev-cli.io/service=tadoku-api" -o json 2>/dev/null |
    jq -e '[.items[] | {uid: .metadata.uid,
      ready: any(.status.conditions[]?; .type == "Ready" and .status == "True"),
      restarts: [.status.containerStatuses[]? | select(.name == "tadoku-api") | .restartCount][0]}]' \
      >"$file" 2>/dev/null; then
    echo "::warning::Branch API pod snapshot unavailable."
    echo null >"$file" || echo "::warning::Could not write the snapshot file."
  fi
}

# The evidence is public. Stream directly into the filter and keep both commands' diagnostics out of Actions.
request_timings() {
  local evidence=$1 source=$2 ns=$3 selector=$4 container=$5 file="$1/$2-timings.json"
  if ! timeout 3 kubectl --context "$context" -n "$ns" logs -l "$selector" -c "$container" \
    --since-time="$(<"$evidence/suite-start")" --tail=-1 2>/dev/null |
    jq -Rnc --arg source "$source" '[
      inputs | fromjson? | objects
      | select(.time | strings | test("^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,9})?Z\\z"))
      | select(.latency | numbers | isfinite and . >= 0 and . == floor)
      | if $source == "api" then
          select(.msg == "request completed") | {time, latency_ns: .latency}
        else
          select(.event == "slow_request" or .event == "slow_upstream") | {time, event, latency_ns: .latency}
        end
    ]' >"$file" 2>/dev/null; then
    echo "::warning::Could not collect $source request timings."
    echo null >"$file" || echo "::warning::Could not write $source timings."
  fi
}

# A failed suite skips verification. Record the deployment without producing a tested digest.
failure_base() {
  local evidence=$1 file="$1/base-at-failure.json"
  if ! timeout 3 kubectl --context "$context" -n "$namespace" get deployment frontend-webv3 -o json 2>/dev/null |
    jq -e --slurpfile before "$evidence/base-before.json" '
      {generation: (.metadata.generation | numbers),
       digest: (.spec.template.spec.containers[] | select(.name == "frontend-webv3")
         | .image | capture("@(?<d>sha256:[0-9a-f]{64})$").d)}
      | .changed = (.generation != $before[0].generation or .digest != $before[0].digest)
    ' >"$file" 2>/dev/null; then
    echo "::warning::Webv3 deployment snapshot unavailable."
    echo null >"$file" || echo "::warning::Could not write the snapshot file."
  fi
}

failure_evidence() {
  local route=$1 evidence=$2
  if [[ -s $evidence/suite-start ]] && ! jq -e '.passed == true' "$evidence/suite.json" >/dev/null 2>&1; then
    failure_base "$evidence"
    request_timings "$evidence" api tdk-dev-tadoku-api "dev-cli.io/route=$route,dev-cli.io/service=tadoku-api" tadoku-api
    request_timings "$evidence" webv3 "$namespace" 'app=frontend-webv3,!dev-cli.io/route' frontend-webv3
  fi
}
