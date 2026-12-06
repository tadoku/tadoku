#!/usr/bin/env bash
# E2E test for scripts/ops/webv3-cutover. HTTP checks run real curl against stand-in hosts from
# testdata/webv3-cutover/server.py; kubectl and gh are stand-ins in testdata/webv3-cutover/bin, and its curl wraps the
# real one to add a proxy's CONNECT answer.
set -euo pipefail

root=$(git rev-parse --show-toplevel)
data=$root/scripts/ops/testdata/webv3-cutover
STUB=$(mktemp -d)
export STUB PATH="$data/bin:$PATH"
server=''
cleanup() {
  [[ -z $server ]] || kill "$server" 2>/dev/null || true
  rm -rf "$STUB"
}
trap cleanup EXIT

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
# prints <text> <command...>: the command succeeds and its output contains the text.
prints() {
  local out
  out=$("${@:2}" 2>&1) || { echo "failed: $out"; return 1; }
  [[ $out == *"$1"* ]] || { echo "missing '$1' in: $out"; return 1; }
}

csp='"Content-Security-Policy-Report-Only": "default-src '"'self'"'"'
cat >"$STUB/sites.json" <<EOF
{
  "webv3": {
    "/": {"status": 200, "headers": {$csp, "X-Content-Type-Options": "nosniff"},
      "body": "<link rel=\"canonical\" href=\"{origin}/\" nonce=\"n\"/>"},
    "/robots.txt": {"status": 200, "body": "User-agent: ExampleBot\nDisallow: /\n\nUser-agent: *\nAllow: /\n"},
    "/healthz": {"status": 200},
    "/api/internal/immersion/contests/configuration-options": {"status": 200}
  },
  "noindex": {
    "/": {"status": 200, "headers": {$csp, "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex"},
      "body": "<link rel=\"canonical\" href=\"{origin}/\" nonce=\"n\"/>"},
    "/robots.txt": {"status": 200, "body": "User-agent: *\r\nDisallow:  /*  # prelaunch\r\nAllow: /\r\n"},
    "/healthz": {"status": 200},
    "/api/internal/immersion/contests/configuration-options": {"status": 200}
  },
  "next": {
    "/": {"status": 200, "headers": {$csp, "X-Robots-Tag": "noindex, nofollow"}},
    "/robots.txt": {"status": 200, "body": "User-agent: ExampleBot\r\nUser-agent: *\r\nDisallow: /\r\n"}
  },
  "missing": {"/robots.txt": {"status": 404, "body": "User-agent: *\nDisallow: /\n"}},
  "subtree": {"/robots.txt": {"status": 200, "body": "User-agent: *\nDisallow: /\nAllow: /pages/\n"}},
  "reopened": {"/robots.txt": {"status": 200, "body": "User-agent: *\nDisallow: /\nAllow: /\n"}},
  "botonly": {"/robots.txt": {"status": 200, "body": "User-agent: ExampleBot\nDisallow: /\n\nUser-agent: *\nAllow: /\n"}},
  "enforced": {
    "/": {"status": 200,
      "headers": {"Content-Security-Policy": "default-src 'self'", "X-Content-Type-Options": "nosniff"},
      "body": "<link rel=\"canonical\" href=\"{origin}/\" nonce=\"n\"/>"},
    "/robots.txt": {"status": 200, "body": "User-agent: *\nAllow: /\n"},
    "/healthz": {"status": 200},
    "/api/internal/immersion/contests/configuration-options": {"status": 200}
  },
  "webv2": {"/": {"status": 200, "body": "<html>Webv2</html>"}},
  "account": {"/login": {"status": 200}},
  "outage": {"/": {"status": 503}},
  "recovering": {"/": [{"status": 503}, {"status": 200, "headers": {$csp}}]}
}
EOF
coproc SERVER { exec python3 "$data/server.py" "$STUB/sites.json"; }
server=$SERVER_PID
declare -A site
for _ in $(seq "$(jq length "$STUB/sites.json")"); do
  IFS='=' read -r name origin <&"${SERVER[0]}"
  site[$name]=$origin
done
export WEBV3_CUTOVER_APEX=${site[webv3]} WEBV3_CUTOVER_NEXT=${site[next]} WEBV3_CUTOVER_ACCOUNT=${site[account]}

# status reads the canary's host from main's workflow through gh ($STUB/main-workflow); the workflow beside the
# script is a decoy that must not count.
tree() {
  local dir=$STUB/tree-$1
  mkdir -p "$dir/scripts/ops" "$dir/.github/workflows"
  cp "$root/scripts/ops/webv3-cutover" "$dir/scripts/ops/"
  printf 'env:\n  WEBV3_BASE_URL: %s\n' "$2" >"$dir/.github/workflows/webv3-production-canary.yaml"
  echo "$dir/scripts/ops/webv3-cutover"
}
with_apex() {
  local apex=$1
  shift
  WEBV3_CUTOVER_APEX=$apex "$@"
}
tool=$root/scripts/ops/webv3-cutover
: >"$STUB/calls"

check "--help prints the host switch and the rollback" prints 'check-admission webv2' "$tool" --help
check "--help names the canary's gate between rollback PRs" prints 'canary-idle' "$tool" --help
# The D31 rollback recreated frontend-webv2, so the route created first is no longer Webv2's.
check "--help says the older admitted route wins" \
  prints 'the older admitted route on https-apex wins; check creationTimestamp' "$tool" --help
check "an unknown command prints usage and fails" says 'Usage:' "$tool" switch

check "serves-webv3 accepts Webv3" prints 'is served by Webv3' "$tool" serves-webv3 "${site[next]}/"
check "serves-webv3 accepts Webv3's enforcing Content-Security-Policy" prints 'is served by Webv3' \
  "$tool" serves-webv3 "${site[enforced]}"
check "serves-webv3 refuses a host that answers 404" says 'not served by Webv3' "$tool" serves-webv3 "${site[account]}"
check "serves-webv3 refuses Webv2" says 'not served by Webv3' "$tool" serves-webv3 "${site[webv2]}"
# An outage carries no header either; it must reach the journey so the alert gauges see it.
check "serves-webv3 lets a 503 through to the journey" prints 'does not answer' "$tool" serves-webv3 "${site[outage]}"
check "serves-webv3 lets a refused connection through to the journey" prints 'does not answer' \
  "$tool" serves-webv3 http://127.0.0.1:1
check "serves-webv3 judges one answer, not a 503 then a 200" prints 'does not answer' \
  "$tool" serves-webv3 "${site[recovering]}"
check "serves-webv3 needs a URL" says 'takes a URL' "$tool" serves-webv3

check "verify passes once the apex serves Webv3" prints 'ok    an /api/internal read answers 200' "$tool" verify
check "verify passes an apex with Webv3's enforcing Content-Security-Policy" \
  prints "ok    ${site[enforced]}/ sends Webv3's Content-Security-Policy" with_apex "${site[enforced]}" "$tool" verify
check "verify ignores a robots.txt that answers 404" says "FAIL  ${site[missing]}/robots.txt disallows /" \
  env WEBV3_CUTOVER_NEXT="${site[missing]}" "$tool" verify
# Through an HTTPS proxy curl prints the proxy's CONNECT answer first; only the origin's response counts.
touch "$STUB/proxy"
check "verify reads the origin's response through a proxy" prints 'ok    an /api/internal read answers 200' "$tool" verify
check "a 404 /healthz behind a proxy is not 200" says "FAIL  ${site[outage]}/healthz answers 200" \
  with_apex "${site[outage]}" "$tool" verify
check "serves-webv3 accepts Webv3 behind a proxy" prints 'is served by Webv3' "$tool" serves-webv3 "${site[next]}"
rm "$STUB/proxy"
check "verify fails while the apex serves Webv2" says "FAIL  ${site[webv2]}/ sends Webv3's Content-Security" \
  with_apex "${site[webv2]}" "$tool" verify
check "verify fails on a noindex apex" says "FAIL  ${site[noindex]}/ sends no X-Robots-Tag" \
  with_apex "${site[noindex]}" "$tool" verify
check "verify reads Disallow: /* over Allow: / (longest match), with a comment and CRLF, as blocking" says "FAIL  ${site[noindex]}/robots.txt allows crawlers" \
  with_apex "${site[noindex]}" "$tool" verify
check "verify reads only the User-agent: * group of next's robots.txt" says "FAIL  ${site[botonly]}/robots.txt disallows /" \
  env WEBV3_CUTOVER_NEXT="${site[botonly]}" "$tool" verify
check "verify reads Allow of a subtree as crawlable" says "FAIL  ${site[subtree]}/robots.txt disallows /" \
  env WEBV3_CUTOVER_NEXT="${site[subtree]}" "$tool" verify
check "verify reads Allow: / in the * group as crawlable" says "FAIL  ${site[reopened]}/robots.txt disallows /" \
  env WEBV3_CUTOVER_NEXT="${site[reopened]}" "$tool" verify
check "verify fails when next is indexable" says 'robots.txt disallows /' \
  env WEBV3_CUTOVER_NEXT="${site[webv3]}" "$tool" verify

# route <route> <generation> <gateway> <observed generation> <ResolvedRefs status> [sectionName, https-apex]
# A same-named Gateway in another namespace admits every route; only tdk-prod-gateway's counts.
route() {
  jq -n --argjson g "$2" --arg gw "$3" --argjson o "$4" --arg r "$5" --arg s "${6:-https-apex}" \
    '{metadata: {generation: $g}, status: {parents: [
    {parentRef: {name: "tadoku", namespace: "elsewhere", sectionName: "https-apex"},
      conditions: [{type: "Accepted", status: "True", observedGeneration: $g},
      {type: "ResolvedRefs", status: "True", observedGeneration: $g}]},
    {parentRef: {name: $gw, namespace: "tdk-prod-gateway", sectionName: $s},
      conditions: [{type: "Accepted", status: "True", observedGeneration: $o}]},
    {parentRef: {name: $gw, namespace: "tdk-prod-gateway", sectionName: $s},
      conditions: [{type: "ResolvedRefs", status: $r, observedGeneration: $o}]}]}}' >"$STUB/httproute-$1"
}
# one_parent <route>: both conditions on one status parent.
one_parent() {
  jq '.status.parents[1].conditions += .status.parents[2].conditions | del(.status.parents[2])' \
    "$STUB/httproute-$1" >"$STUB/route" && mv "$STUB/route" "$STUB/httproute-$1"
}
route frontend-webv3 2 tadoku 2 True
check "check-admission needs both conditions on one parent" says 'not admitted' "$tool" check-admission webv3
one_parent frontend-webv3
check "check-admission passes an admitted route" prints 'ResolvedRefs=True' "$tool" check-admission webv3
route www-redirect 1 tadoku 1 True https-www
one_parent www-redirect
check "check-admission takes <namespace>/<route> <sectionName>" prints 'ResolvedRefs=True' \
  "$tool" check-admission tdk-prod-gateway/www-redirect https-www
check "check-admission reads the route in the named namespace" \
  grep -qx 'kubectl -n tdk-prod-gateway get httproute www-redirect -o json' "$STUB/calls"
check "check-admission reads only the named listener" says 'www-redirect is not admitted on https-apex' \
  "$tool" check-admission tdk-prod-gateway/www-redirect https-apex
check "check-admission needs a sectionName with a route" says 'takes webv3, webv2 or' \
  "$tool" check-admission tdk-prod-gateway/www-redirect
route frontend-webv2 2 tadoku 2 False
check "check-admission refuses unresolved refs" says 'not admitted on https-apex' "$tool" check-admission webv2
route frontend-webv2 3 tadoku 2 True
check "check-admission refuses conditions from an earlier generation" says 'not admitted' "$tool" check-admission webv2
route frontend-webv2 2 other-gateway 2 True
check "check-admission reads only Gateway tadoku's listener" says 'not admitted' "$tool" check-admission webv2
rm "$STUB/httproute-frontend-webv2"
check "check-admission refuses a missing route" says 'NotFound' "$tool" check-admission webv2
check "check-admission takes only webv3, webv2 or a route" says 'takes webv3, webv2 or' "$tool" check-admission webv1

echo new >"$STUB/main-sha"
echo '[{"databaseId": 1, "event": "schedule", "status": "completed", "headSha": "old"},
  {"databaseId": 2, "event": "schedule", "status": "in_progress", "headSha": "old"}]' >"$STUB/runs.json"
check "canary-idle waits for a run from an earlier commit" says '"databaseId":2' "$tool" canary-idle
echo '[{"databaseId": 1, "event": "schedule", "status": "completed", "headSha": "old"},
  {"databaseId": 2, "event": "schedule", "status": "queued", "headSha": "new"}]' >"$STUB/runs.json"
check "canary-idle passes when only main's head runs" prints 'No canary run' "$tool" canary-idle
jq -n '[{databaseId: 1, event: "schedule", status: "in_progress", headSha: "old"}] +
  [range(2; 62) | {databaseId: ., event: "schedule", status: "completed", headSha: "new"}]' >"$STUB/runs.json"
check "canary-idle finds an active run older than the newest 50" says '"databaseId":1' "$tool" canary-idle
touch "$STUB/fail-in_progress"
check "canary-idle fails when GitHub cannot list a status" says 'cannot list' "$tool" canary-idle
rm "$STUB/fail-in_progress"
# A run moves one lifecycle stage forward per query; it must still be seen by a later query.
echo '[{"databaseId": 9, "event": "schedule", "moving": true, "headSha": "old"}]' >"$STUB/runs.json"
rm -f "$STUB/queries"
check "canary-idle sees a run that moves forward between queries" says '"databaseId":9' "$tool" canary-idle

main_canary() { printf 'env:\n  WEBV3_BASE_URL: %s\n' "$1" >"$STUB/main-workflow"; }
main_canary "${site[next]}"
dispatched() { grep -c '^gh workflow run' "$STUB/calls" || true; }
journey() { jq -n --arg c "$1" '{jobs: [{name: "Sign in and walk Webv3 production", conclusion: $c}]}' >"$STUB/jobs.json"; }
journey success
check "canary without --execute dispatches nothing" prints 'dry run' "$tool" canary
check "the dry run made no gh call" test "$(dispatched)" = 0
echo 0 >"$STUB/watch-status"
check "canary --execute watches the run its dispatch created" prints 'Canary run 3 passed' "$tool" canary --execute
check "canary --execute checks main's canary host, not the dispatch default" \
  grep -qx "gh workflow run webv3-production-canary.yaml -R tadoku/tadoku --ref main -f host=${site[next]}" "$STUB/calls"
# The real workflow: its WEBV3_BASE_URL must parse, and equal the host input's default.
cp "$root/.github/workflows/webv3-production-canary.yaml" "$STUB/main-workflow"
default=$(sed -nE 's|^ +default: (https://\S+)$|\1|p' "$STUB/main-workflow")
check "canary --execute dispatches the workflow's WEBV3_BASE_URL, its host input's default" prints 'passed' \
  "$tool" canary --execute
check "the dispatched host is the default" grep -qx \
  "gh workflow run webv3-production-canary.yaml -R tadoku/tadoku --ref main -f host=${default:-none}" "$STUB/calls"
main_canary "${site[next]}"
echo 1 >"$STUB/watch-status"
check "canary --execute fails with a red run" says 'Canary run 5 failed' "$tool" canary --execute
echo 0 >"$STUB/watch-status"
journey skipped
check "canary --execute fails when the journey did not run" says 'journey did not pass' "$tool" canary --execute
touch "$STUB/no-run-url"
check "canary --execute refuses to guess the run when gh returns no URL" says 'no run URL' "$tool" canary --execute
check "each --execute dispatched once" test "$(dispatched)" = 5

check "status refuses a kube context that is not production" says 'kube context staging is not production' "$(tree context "${site[webv2]}")" status
touch "$STUB/namespace-tdk-prod-frontend-webv3"
touch "$STUB/deployment-frontend-webv2"
main_canary() { printf 'env:\n  WEBV3_BASE_URL: %s\n' "$1" >"$STUB/main-workflow"; }
main_canary "${site[next]}"
before=$(tree before "${site[webv2]}")
check "status before the switch: Webv2 serves the apex" prints 'not Webv3, so Webv2' with_apex "${site[webv2]}" "$before" status
check "status keeps Webv2 while it is deployed" prints 'do not retire it' "$before" status
check "status after the switch asks to move the canary" prints 'point the canary at' "$before" status
wrong=$(tree wrong "${site[next]}")
main_canary "${site[webv2]}"
check "status fails when main's canary points at Webv2, whatever this checkout says" says 'NOT served by Webv3' \
  "$wrong" status
printf '    env:\n      WEBV3_BASE_URL: ${{ inputs.host || env.WEBV3_BASE_URL }}\n' >"$STUB/main-workflow"
printf 'env:\n  WEBV3_BASE_URL: %s\n' "${site[next]}" >>"$STUB/main-workflow"
check "status reads the canary's URL, not a dispatch override before it" prints "canary: ${site[next]}, served by Webv3" \
  "$wrong" status
main_canary "${site[next]}"
rm "$STUB/deployment-frontend-webv2"
check "status after retirement" prints 'webv2: not deployed' "$before" status
check "status does not guess while the apex is down" says 'unknown' with_apex http://127.0.0.1:1 "$before" status

check "kubectl was only read" test "$(grep -c '^kubectl' "$STUB/calls")" = \
  "$(grep -cE '^kubectl (-n [a-z0-9-]* get |get namespace |config current-context$)' "$STUB/calls")"

if ((failures)); then
  echo "$failures webv3-cutover checks failed" >&2
  exit 1
fi
echo "webv3-cutover: all checks passed"
