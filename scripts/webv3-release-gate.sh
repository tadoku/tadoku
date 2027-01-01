#!/usr/bin/env bash
# The Webv3 release gate, run by .github/workflows/build-frontend-webv3.yaml and by hand.
#
#   webv3-release-gate.sh deploy <sha256:digest> <evidence-dir>
#   webv3-release-gate.sh test <evidence-dir>
#   webv3-release-gate.sh verify <sha256:digest> <evidence-dir>
#   webv3-release-gate.sh handoff <evidence-dir>  (CI only)
#   webv3-release-gate.sh down <evidence-dir>
#   webv3-release-gate.sh preflight
#   webv3-release-gate.sh serving <image@sha256:digest>  (checks the public production site)
#   webv3-release-gate.sh tagged <image:tag> <sha256:digest>  (reads the registry, never writes)
#
# Run from the repository root, on a local branch (not a detached HEAD) at the candidate's commit, with dev-cli
# installed, the frontend dependencies installed and paper-ui built. Cluster commands use homelab-talos-prod.
# Only CI rechecks monitor the base during test. The suite needs
# E2E_READER_EMAIL, E2E_READER_PASSWORD, E2E_SECOND_EMAIL and E2E_SECOND_PASSWORD. The report records typed values
# and the repository is public, so test refuses any email but the development fixtures' (reader@tadoku.app and
# dev@tadoku.app, or TADOKU_DEV_READER_EMAIL and TADOKU_DEV_ADMIN_EMAIL as scripts/dev/seed-db.sh takes them).
# NODE_EXTRA_CA_CERTS defaults to k8s/dev/base/lab-root-ca.crt. GATE_OWNER selects the dev-cli owner, and
# GATE_SHARD=i/n selects shard i of n spec files balanced by their recorded times. Omit it to run the entire suite.
# GATE_LANES=k (CI only) gives each job k branch tenants that test at once; see the code above the command dispatch.
# GATE_FORCE_FAILURE=true adds a failing spec for a dry run.
#
# preflight checks the runner: Chromium ignores NODE_EXTRA_CA_CERTS, so the Lab CA (k8s/dev/base/lab-root-ca.crt)
# must be in the runner user's NSS database ($HOME/.pki/nssdb) and, for curl, in the system bundle; GATE_BASE_URL
# (https://next.tadoku.lab) is the host it fetches.
#
# In CI, a workflow_dispatch with dry_run (the default) gates the current latest image and reports the decision
# without moving prod; force_failure shows a blocked release.
set -euo pipefail

owner=${GATE_OWNER:-gha}
context=homelab-talos-prod
namespace=tdk-dev-frontend-webv3
base_backend=frontend-webv3.$namespace.svc.cluster.local

# The suite may skip only tests tagged @no-branch-tenant: they need an environment
# no branch tenant has. Any other skip, such as one for missing credentials or
# data, fails the gate.
allowed_skip_tag=no-branch-tenant
root=$(cd "$(dirname "$0")/.." && pwd)
lab_ca=$root/k8s/dev/base/lab-root-ca.crt
export NODE_EXTRA_CA_CERTS=${NODE_EXTRA_CA_CERTS:-$lab_ca}
# shellcheck source=scripts/webv3-release-gate-checks.sh
. "$root/scripts/webv3-release-gate-checks.sh"
# shellcheck source=scripts/webv3-release-gate-evidence.sh
. "$root/scripts/webv3-release-gate-evidence.sh"

fail() {
  echo "::error::$*" >&2
  exit 1
}

require_digest() {
  [[ $1 =~ ^sha256:[0-9a-f]{64}$ ]] || fail "'$1' is not an image digest."
}

use_cluster() {
  if [[ -n ${KUBECONFIG:-} && ! -r $KUBECONFIG ]]; then
    fail "KUBECONFIG names $KUBECONFIG, which is missing or unreadable."
  fi
}

amd64_manifest() (
  local file
  file=$(mktemp) || return 1
  trap 'rm -f "$file"' EXIT
  webv3_index "$1" >"$file" || return 1
  printf '%s  %s\n' "${1#sha256:}" "$file" | sha256sum -c --status || return 1
  jq -er '
    select(.schemaVersion == 2 and .mediaType == "application/vnd.oci.image.index.v1+json")
    | [.manifests[] | select(.platform != {os:"unknown",architecture:"unknown"}
        or .annotations["vnd.docker.reference.type"] != "attestation-manifest")]
    | select(length == 1) | .[0]
    | select(.platform == {os:"linux",architecture:"amd64"} and .mediaType == "application/vnd.oci.image.manifest.v1+json")
    | .digest | select(test("^sha256:[0-9a-f]{64}$"))' "$file"
)

base_state() {
  local deployment pods state others digest expected actual
  deployment="$(kubectl --context "$context" -n "$namespace" get deployment frontend-webv3 -o json)" || return 1
  pods="$(kubectl --context "$context" -n "$namespace" get pods -l app=frontend-webv3 -o json)" || return 1
  state=$(jq -n --arg candidate "$1" --argjson deployment "$deployment" --argjson pods "$pods" '
    def digest: (capture("@(?<d>sha256:[0-9a-f]{64})$").d) // null;
    $deployment as $d | $d.spec.replicas as $replicas
    | ($d.spec.template.spec.containers[] | select(.name == "frontend-webv3") | .image | digest) as $digest
    | [$pods.items[] | select(.status.phase != "Succeeded" and .status.phase != "Failed")
      | {uid: .metadata.uid, terminating: (.metadata.deletionTimestamp != null),
        requested: ([.spec.containers[]? | select(.name == "frontend-webv3") | .image | digest][0]),
        digest: ([.status.containerStatuses[]? | select(.name == "frontend-webv3") | .imageID | digest][0])}]
      | sort_by(.uid) as $live
    | {generation: $d.metadata.generation, digest: $digest, pods: $live,
      settled: ($d.metadata.generation == $d.status.observedGeneration and $replicas > 0
        and ([$d.status.updatedReplicas, $d.status.readyReplicas, $d.status.availableReplicas, $d.status.replicas]
          | all(. == $replicas))
        and ($live | length) == $replicas and ($live | all(.terminating | not))
        and $digest == $candidate and ($live | all(.digest != null and .requested == $digest)))}') || return 1
  others=$(jq -r 'select(.settled) | .digest as $c | [.pods[].digest] | unique[] | select(. != $c)' <<<"$state") || return 1
  if [[ -n $others ]]; then
    expected=$(amd64_manifest "$1") || return 1
    while read -r digest; do
      actual=$(amd64_manifest "$digest") || return 1
      if [[ $actual != "$expected" ]]; then
        jq '.settled = false' <<<"$state"
        return
      fi
    done <<<"$others"
  fi
  echo "$state"
}

# Keep arbitrary Job fields out of the public log.
tenant_status() {
  local url route
  url=$(dev url --owner "$owner" --host next.tadoku.lab / | tail -n 1) || return 1
  [[ $url =~ ^https://([a-z0-9-]+)\.next\.tadoku\.lab/$ ]] || return 1
  route=${BASH_REMATCH[1]}
  kubectl --context "$context" -n tdk-dev-data get jobs --request-timeout=10s \
    -l "dev-cli.io/route=$route,dev-cli.io/service=tenant" -o json |
    jq -ce '.items | max_by(.metadata.creationTimestamp) | select(.) | .status |
      {active: (.active // 0), ready: (.ready // 0), succeeded: (.succeeded // 0), failed: (.failed // 0),
       conditions: [.conditions[]? | select(.status == "True") |
         select(.type == "Failed" or .type == "FailureTarget" or .type == "Complete") |
         {type, reason: (if (.reason | IN("DeadlineExceeded", "BackoffLimitExceeded", "PodFailurePolicy",
                                           "CompletionsReached", "FailedCreate")) then .reason else "Other" end)}]}'
}

# The branch runs the candidate API and worker. Webv3 comes from the base
# because the gate cannot use kubectl exec to copy a frontend overlay.
deploy() {
  local candidate=$1 evidence=$2 deadline webv3 app headers route state attempt code
  require_digest "$candidate"
  use_cluster
  deadline=$((SECONDS + ${GATE_BASE_WAIT_SECONDS:-1200}))
  local tag_wait=${GATE_TAG_WAIT_SECONDS:-120}
  local check_latest=$((SECONDS + tag_wait)) replacement='' previous
  # dev up can resume after an unreachable admission webhook.
  for attempt in 1 2 3; do
    code=0
    dev up --owner "$owner" --base HEAD --no-watch --service tadoku-api 2>&1 | tee "$evidence/dev-up.log" || code=$?
    ((code)) || break
    if grep -q 'dev: task tenant ' "$evidence/dev-up.log"; then
      state=$(tenant_status 2>/dev/null) || state=unavailable
      echo "Tenant job $state" | tee -a "$evidence/dev-up.log"
    fi
    if ! grep -q 'failed calling webhook' "$evidence/dev-up.log"; then
      return "$code"
    elif ((attempt == 3)); then
      echo "::error::Gave up: the admission webhook was unreachable on all $attempt attempts." >&2
      return "$code"
    fi
    mv "$evidence/dev-up.log" "$evidence/dev-up-failed-$attempt.log"
    echo "::warning::dev up could not reach an admission webhook (attempt $attempt of 3); retrying in 30 seconds."
    sleep 30
  done
  until state="$(base_state "$candidate")" && jq -e --arg c "$candidate" '.settled and .digest == $c' <<<"$state" >/dev/null; do
    if ((SECONDS >= deadline)); then
      fail "The development base never settled on $candidate: ${state:-unreadable}"
    fi
    # Confirm a possible replacement on the next base poll. A single latest read can be stale.
    if ((${GITHUB_RUN_ATTEMPT:-1} > 1 && SECONDS >= check_latest)); then
      previous=$replacement
      replacement=$(superseding_digest "$candidate" "$state")
      if [[ -z $replacement ]]; then
        check_latest=$((SECONDS + tag_wait))
      elif [[ $replacement == "$previous" ]]; then
        fail "Candidate $candidate was superseded. The development base and latest both name $replacement."
      fi
    fi
    echo "Waiting for the development base to run $candidate: $(jq -c '{digest, settled}' <<<"${state:-null}")"
    if [[ -n $state ]]; then
      sleep 5
    else
      sleep 20
    fi
  done
  echo "The development base runs $candidate."

  webv3="$(dev url --owner "$owner" --host next.tadoku.lab / | tail -n 1)"
  app="$(dev url --owner "$owner" / | tail -n 1)"
  [[ $webv3 =~ ^https://([a-z0-9-]+)\.next\.tadoku\.lab/$ ]] || fail "dev url printed '$webv3'."
  route=${BASH_REMATCH[1]}
  [[ $app == "https://$route.tadoku.lab/" ]] || fail "dev url printed '$app' for route $route."

  deadline=$((SECONDS + 120))
  until headers="$(curl --silent --show-error --max-time 15 --output /dev/null --dump-header - "$webv3")" &&
    grep -qixF "x-dev-backend: $base_backend"$'\r' <<<"$headers" &&
    grep -qixF "x-dev-selected: $route"$'\r' <<<"$headers"; do
    if ((SECONDS >= deadline)); then
      fail "$webv3 is not served by the development base for route $route."
    fi
    sleep 5
  done
  printf 'ROUTE=%s\nWEBV3_BASE_URL=%s\nTADOKU_API_URL=%sapi/internal\n' "$route" "${webv3%/}" "$app" >"$evidence/route.env"
  cat "$evidence/route.env"

  kubectl --context "$context" -n tdk-dev-frontend-auth rollout status deployment/frontend-authv2 --timeout=120s

  # verify requires these exact pods after the suite, so no rollout can come and go unseen.
  state="$(base_state "$candidate")"
  jq -e --arg c "$candidate" '.settled and .digest == $c' <<<"$state" >/dev/null ||
    fail "The development base moved off $candidate while the route was checked: $state"
  jq . <<<"$state" | tee "$evidence/base-before.json"
  api_snapshot "$route" "$evidence/api-before.json"
}

# Use Playwright's discovery so a new project or a different testMatch is
# included. Compare the exact multiset of cases, including browser projects.
cases() {
  jq -e '[.suites | .. | objects | .specs[]? | . as $spec | .tests[] | [$spec.file, $spec.id, .projectName]]
    | if all(.[][]; type == "string" and length > 0) then sort else error("Incomplete Playwright test identity") end'
}

# A dry run's failing spec. Lanes share the checkout, so a job with lanes writes it once for all of them.
force_failure() {
  [[ ${GATE_FORCE_FAILURE:-false} == true ]] || return 0
  forced=$root/frontend/apps/webv3/e2e/release-gate-forced-failure.spec.ts
  printf '%s\n' "import { expect, test } from '@playwright/test'" "" \
    "test('the release gate dry run fails on purpose', () => {" \
    "  expect('a forced failure').toBe('a passing suite')" "})" >"$forced"
  trap 'rm -f "$forced"' EXIT
}

test_suite() {
  local evidence e2e=$root/frontend/apps/webv3/e2e code=0 summary
  local -a args=()
  local config=${KUBECONFIG:-}
  unset KUBECONFIG
  evidence=$(realpath "$1")
  if [[ -v GATE_SHARD ]]; then
    if ! [[ $GATE_SHARD =~ ^([1-9][0-9]*)/([1-9][0-9]*)$ ]] || ((BASH_REMATCH[1] > BASH_REMATCH[2])); then
      fail "Invalid GATE_SHARD: expected i/n with 1 <= i <= n."
    fi
  fi
  for name in E2E_READER_EMAIL E2E_READER_PASSWORD E2E_SECOND_EMAIL E2E_SECOND_PASSWORD; do
    [[ -n ${!name:-} ]] || fail "Set $name; without it the credentialed specs skip."
  done
  [[ $E2E_READER_EMAIL == "${TADOKU_DEV_READER_EMAIL:-reader@tadoku.app}" ]] ||
    fail "E2E_READER_EMAIL is not a development fixture identity; the public report would record it."
  [[ $E2E_SECOND_EMAIL == "${TADOKU_DEV_ADMIN_EMAIL:-dev@tadoku.app}" ]] ||
    fail "E2E_SECOND_EMAIL is not a development fixture identity; the public report would record it."
  # The branch tenant provisions this regular member with the reader fixture password.
  export E2E_ORGANIZER_EMAIL=organizer@example.test E2E_ORGANIZER_PASSWORD="$E2E_READER_PASSWORD"
  set -a
  # shellcheck source=/dev/null
  . "$evidence/route.env"
  set +a

  force_failure
  if [[ -v GATE_SHARD ]]; then
    (cd "$root/frontend" && timeout 120 pnpm --silent --filter webv3 test:e2e --list --reporter=json) |
      cases >"$evidence/discovered.json" || fail "Playwright could not list the suite for shard $GATE_SHARD."
    jq --argjson index "${GATE_SHARD%/*}" --argjson count "${GATE_SHARD#*/}" \
      -f "$e2e/release-gate-shards.jq" --slurpfile weights "$e2e/release-gate-weights.json" \
      "$evidence/discovered.json" >"$evidence/expected.json"
    jq -er 'map(.[0]) | unique[]' "$evidence/expected.json" >"$evidence/files.txt" ||
      fail "No test files for shard $GATE_SHARD."
    args=("--test-list=$evidence/files.txt")
  fi
  date -u +%Y-%m-%dT%H:%M:%SZ >"$evidence/suite-start"
  run_browser_tests "$config" "$evidence" "${args[@]}" || code=$?

  [[ -s $evidence/playwright/results.json ]] || fail "The suite exited $code and wrote no results."
  if [[ -v GATE_SHARD ]] && ((code == 0)); then
    cases <"$evidence/playwright/results.json" >"$evidence/ran.json"
    cmp -s "$evidence/expected.json" "$evidence/ran.json" ||
      fail "The suite did not match the cases assigned to shard $GATE_SHARD."
  fi
  summary="$(jq --argjson code "$code" --arg allowed "$allowed_skip_tag" \
    --arg route "${ROUTE:?route.env names no route}" --arg revision "$(git rev-parse HEAD)" '
    [.. | objects | select(has("specs")) | .specs[]
      | {name: "\(.file) › \(.title)", status: [.tests[].status],
        allowed: ((.tags // []) | map(ltrimstr("@")) | index($allowed) != null)}] as $tests
    | [$tests[] | select(.status | index("skipped"))] as $skipped
    | [$skipped[] | select(.allowed | not) | .name] as $disallowed
    | {route: $route, revision: $revision, exitCode: $code, stats: .stats, skipped: [$skipped[].name],
      disallowedSkips: $disallowed,
      passed: ($code == 0 and ($tests | length) > 0 and ($disallowed | length) == 0)}' \
    "$evidence/playwright/results.json")"
  tee "$evidence/suite.json" <<<"$summary"
  ((code == 0)) || fail "The suite exited $code."
  jq -e '.disallowedSkips == []' <<<"$summary" >/dev/null || fail "The suite skipped tests the gate requires."
  jq -e '.passed' <<<"$summary" >/dev/null || fail "The suite ran no tests."
}

verify() {
  local candidate=$1 evidence=$2 after
  require_digest "$candidate"
  use_cluster
  after="$(base_state "$candidate")"
  jq . <<<"$after" >"$evidence/base-after.json"
  jq -n --arg candidate "$candidate" --slurpfile before "$evidence/base-before.json" --argjson after "$after" '
    {candidate: $candidate, before: $before[0], after: $after,
      unchanged: ($before[0].pods == $after.pods and $before[0].generation == $after.generation
        and $after.settled and $after.digest == $candidate)}' | tee "$evidence/base.json"
  jq -e '.unchanged' "$evidence/base.json" >/dev/null ||
    fail "The development base changed during the suite; see base.json."
  # tested_digest promotes the candidate, so it needs the suite's own verdict too.
  jq -e '.passed == true' "$evidence/suite.json" >/dev/null 2>&1 || fail "The suite did not pass; see suite.json."
  if [[ -n ${GITHUB_OUTPUT:-} ]]; then
    echo "tested_digest=$candidate" >>"$GITHUB_OUTPUT"
  fi
}

# A separate request survives dev-cli replacing its marker during cleanup.
# Kubernetes removes the request when the marker disappears.
handoff() {
  local evidence=$1 route branch
  local -a kube=(kubectl --context "$context" -n tdk-dev-routing)
  use_cluster
  route=$(sed -n 's/^ROUTE=//p' "$evidence/route.env")
  branch="webv3-gate-${GATE_SHARD%/*}-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
  [[ $owner == gha && $(git branch --show-current) == "$branch" &&
    $route =~ ^gha-webv3-gate-[0-9]+-[0-9]+-[a-f0-9]{8}$ ]] || fail "Expected this shard's gate branch."

  api_snapshot "$route" "$evidence/api-after.json"
  failure_evidence "$route" "$evidence"
  "${kube[@]}" get configmap "lifecycle-dev-$route" -o json |
    jq -e --arg route "$route" --arg branch "$branch" --arg sha "$GITHUB_SHA" '
      .metadata as $m | $m.annotations as $a |
      select($m.labels["dev-cli.io/lifecycle-marker"] == "true" and
             $m.labels["dev-cli.io/route"] == $route and
             $a["dev-cli.io/owner-original"] == "gha" and
             $a["dev-cli.io/branch-original"] == $branch and
             $a["dev-cli.io/source-revision"] == $sha and
             ($m.uid | length) > 0) |
      {apiVersion:"v1",kind:"ConfigMap",metadata:{
        namespace:"tdk-dev-routing",name:("teardown-"+$route),
        labels:{"devboard.io/gate-teardown":"true"},
        ownerReferences:[{apiVersion:"v1",kind:"ConfigMap",name:$m.name,uid:$m.uid}]}}' |
    "${kube[@]}" create -f - | tee "$evidence/teardown-request.log"
}

# GATE_LANES=k runs k branch tenants in each job: job i of n tests shards (i-1)k+1 to ik of nk, each lane on the branch
# webv3-gate-<shard>-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT with evidence in <evidence-dir>/<shard>. test runs the lanes at
# once; verify writes tested_digest only after every lane passed.
lanes=${GATE_LANES:-1}
[[ $lanes =~ ^[1-9]$ ]] || fail "Invalid GATE_LANES: expected 1 to 9."
if ((lanes > 1)) && [[ ${1:-} =~ ^(deploy|test|verify|handoff|down)$ ]]; then
  [[ ${GATE_SHARD:-} =~ ^([1-9][0-9]*)/([1-9][0-9]*)$ ]] && ((BASH_REMATCH[1] <= BASH_REMATCH[2])) ||
    fail "Invalid GATE_SHARD: expected i/n with 1 <= i <= n."
  shards=()
  for ((lane = 1; lane <= lanes; lane++)); do
    shards+=("$(((BASH_REMATCH[1] - 1) * lanes + lane))/$((BASH_REMATCH[2] * lanes))")
  done
  [[ -n ${GITHUB_RUN_ID:-} && -n ${GITHUB_RUN_ATTEMPT:-} ]] ||
    fail "GATE_LANES names each lane's branch after GITHUB_RUN_ID and GITHUB_RUN_ATTEMPT; set both."
  self=$root/scripts/webv3-release-gate.sh dir=${!#} status=0
  # On retries the first deployment can detect a superseded image and spare the other tenants.
  case $1:$GITHUB_RUN_ATTEMPT in
    test:* | deploy:1)
      # shellcheck source=scripts/webv3-release-gate-lanes.sh
      . "$root/scripts/webv3-release-gate-lanes.sh"
      ;;
    verify:*)
      for shard in "${shards[@]}"; do
        GATE_LANES=1 GATE_SHARD=$shard GITHUB_OUTPUT='' "$self" verify "$2" "$dir/${shard%/*}" || exit 1
      done
      [[ -z ${GITHUB_OUTPUT:-} ]] || echo "tested_digest=$2" >>"$GITHUB_OUTPUT"
      ;;
    *)
      # A retry stops at the first failed lane; handoff and down still clean up the others.
      for shard in "${shards[@]}"; do
        git switch -q -C "webv3-gate-${shard%/*}-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
        mkdir -p "$dir/${shard%/*}"
        GATE_LANES=1 GATE_SHARD=$shard "$self" "${@:1:$#-1}" "$dir/${shard%/*}" || status=$?
        [[ $1 != deploy ]] || ((status == 0)) || exit "$status"
      done
      ;;
  esac
  exit "$status"
fi

case ${1:-} in
  -h | --help) sed -n '2,/^set /{/^#/s/^# \{0,1\}//p}' "$0" ;;
  preflight) preflight ;;
  deploy) deploy "$2" "$3" ;;
  test) test_suite "$2" ;;
  verify) verify "$2" "$3" ;;
  handoff) handoff "$2" ;;
  serving) serving "$2" ;;
  tagged) tagged "$2" "$3" ;;
  down)
    use_cluster
    dev down --owner "$owner" 2>&1 | tee "$2/dev-down.log"
    ;;
  *) fail "Usage: webv3-release-gate.sh deploy|verify <sha256:digest> <evidence-dir>, test|handoff|down <evidence-dir>, tagged <image:tag> <sha256:digest>, serving <image@digest>, or preflight; see --help" ;;
esac
