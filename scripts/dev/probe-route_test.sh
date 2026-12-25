#!/usr/bin/env bash
# Test for scripts/dev/probe-route. curl is a stand-in in testdata/probe-route/bin.
set -euo pipefail

root=$(git rev-parse --show-toplevel)
tool=$root/scripts/dev/probe-route
STUB=$(mktemp -d)
trap 'rm -rf "$STUB"' EXIT
export STUB PATH="$root/scripts/dev/testdata/probe-route/bin:$PATH"
route=alice-1a2b3c4d url=https://api.example.test/current-user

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
headers() { printf 'HTTP/2 200\r\n'; printf '%s\r\n' "$@"; printf '\r\n'; }
probe() { "$tool" --route "$route" "$@" "$url"; }

check "--help prints the procedure" bash -c "'$tool' --help | grep -q 'X-Dev-Proxy-Backend'"
headers "x-dev-selected: $route" "x-dev-backend: tadoku-api" "x-dev-proxy-backend: oathkeeper" >"$STUB/headers"
prints() {
  local out
  out=$(probe) && [[ $out == *"X-Dev-Selected: $route"* && $out == *'X-Dev-Backend: tadoku-api'* && $out == *'X-Dev-Proxy-Backend: oathkeeper'* ]]
}
check "a frontend-only route on the base API passes and prints the headers" prints
check "an API overlay on the base backend refuses" says 'not the API overlay' probe --api-overlay
headers "X-Dev-Selected: $route" "X-Dev-Backend: tadoku-api-dev-$route.tdk-dev-tadoku-api.svc.cluster.local" >"$STUB/headers"
check "an API overlay backend passes --api-overlay" probe --api-overlay
headers "x-dev-backend: tadoku-api" >"$STUB/headers"
check "a missing X-Dev-Selected refuses" says 'X-Dev-Selected' probe
headers "x-dev-selected: ${route}0" "x-dev-backend: tadoku-api" >"$STUB/headers"
check "another route's selection refuses" says "does not name $route" probe
headers "x-dev-selected: other-$route" "x-dev-backend: tadoku-api" >"$STUB/headers"
check "a selection that only ends with the route refuses" says "does not name $route" probe
headers "x-dev-selected: $route" "x-dev-backend: tadoku-api-dev-other-$route.tdk-dev-tadoku-api.svc.cluster.local" >"$STUB/headers"
check "another route's API overlay refuses --api-overlay" says 'not the API overlay' probe --api-overlay
# The names that dev-cli (internal/naming.Resource) gives these routes.
long=antonve-feature-a-long-branch-name-1a2b3c4d
for case in "$long antonve-feature-a-long-bran-6473f3659d82" \
  "antonve-abcdefghijklmnopqr-tuvwxyz-1a2b3c4d antonve-abcdefghijklmnopqr-4b14378a391e" \
  "$(printf 'a%.0s' {1..41}) $(printf 'a%.0s' {1..27})-1d51af9c2ed4" \
  "$(printf 'a%.0s' {1..40}) $(printf 'a%.0s' {1..40})"; do
  read -r route name <<<"$case"
  headers "x-dev-selected: $route" "x-dev-backend: tadoku-api-dev-$name.tdk-dev-tadoku-api.svc.cluster.local" >"$STUB/headers"
  check "the API overlay of ${#route}-character $route passes --api-overlay" probe --api-overlay
done
route=$long
for name in antonve-feature-a-long-bran-000000000000 antonve-feature-a-long-bran "$long"; do
  headers "x-dev-selected: $route" "x-dev-backend: tadoku-api-dev-$name.tdk-dev-tadoku-api.svc.cluster.local" >"$STUB/headers"
  check "$name, which is not the shortened name of a long route, refuses --api-overlay" says 'not the API overlay' probe --api-overlay
done
route=alice-1a2b3c4d
rm "$STUB/headers"
check "a failed request refuses" says 'request failed' probe
headers "x-dev-selected: $route" >"$STUB/headers"
echo cookie >"$STUB/cookies"
check "the session cookies are sent" bash -c "'$tool' --route $route --cookies '$STUB/cookies' $url && grep -q -- '-b $STUB/cookies' '$STUB/calls'"
check "an invalid route refuses" says 'invalid route' "$tool" --route 'x y' "$url"

[[ $failures -eq 0 ]] && echo "probe-route: all cases pass"
exit "$failures"
