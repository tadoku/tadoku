#!/usr/bin/env bash
# Test for scripts/ops/identity-health against the stand-in host in testdata/identity-http/bin/curl.
set -euo pipefail

root=$(git rev-parse --show-toplevel)
tool=$root/scripts/ops/identity-health
STUB=$(mktemp -d)
trap 'rm -rf "$STUB"' EXIT
export STUB PATH="$root/scripts/ops/testdata/identity-http/bin:$PATH"
echo '{"email": "reader@example.test", "password": "right-password"}' >"$STUB/good.json"
echo '{"email": "reader@example.test", "password": "wrong-password"}' >"$STUB/bad.json"

failures=0
check() {
  local name=$1
  shift
  if ! "$@" >>"${TEST_LOG:-/dev/null}" 2>&1; then
    echo "FAIL: $name"
    failures=$((failures + 1))
  fi
}
health() { rm -f "$STUB/revoked"; "$tool" --host https://tadoku.test --credentials "$STUB/${CREDS:-good}.json" ${DRY:---execute}; }
dry_run() {
  rm -f "$STUB/calls"
  local o status=0
  o=$(DRY=' ' health) || status=$?
  ((status != 0)) && grep -q '^UNVERIFIED  sign-in' <<<"$o" && ! grep -q -- '-X POST' "$STUB/calls"
}
broken() { echo "$1" >"$STUB/broken"; ! health; local status=$?; rm -f "$STUB/broken"; return "$status"; }
three_passes() { [[ $(health | grep -c '^PASS') == 3 ]]; }
no_password_in_calls() { health && ! grep -q right-password "$STUB/calls"; }
no_secret_in_output() { ! health 2>&1 | grep -qE 'right-password|good-session|secret@'; }
bad_signin() { ! CREDS=bad health; }
no_wait() { ! grep -qE 'sleep|--retry' "$tool"; }

check "--help names the three gates" bash -c '"$0" --help | grep -q "real sign-in"' "$tool"
check "a healthy host passes every gate" health
check "a healthy host prints three PASS lines" three_passes
check "the site answering 503 fails" broken site-down
check "identity routes answering 5xx fail" broken session-5xx
check "a sign-in that does not work fails" bad_signin
check "a sign-out that does not answer 204 fails" broken logout-ignored
still_live() { echo logout-ignored >"$STUB/broken"; local o; o=$(health) || true; rm -f "$STUB/broken"; grep -q '^FAIL  sign-in: .*may still be live' <<<"$o"; }
check "a failed sign-out says the session may still be live" still_live
check "missing credentials refuse" bash -c '! "$0" --host https://tadoku.test' "$tool"
check "the password never reaches curl's arguments" no_password_in_calls
check "no password, cookie or account data in the output" no_secret_in_output
check "no waiting periods or retries" no_wait
check "without --execute it posts nothing, leaves sign-in UNVERIFIED and fails" dry_run
[[ $failures -eq 0 ]] && echo "identity-health: all cases pass"
exit "$failures"
