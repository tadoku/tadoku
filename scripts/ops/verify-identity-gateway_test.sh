#!/usr/bin/env bash
# Test for scripts/ops/verify-identity-gateway against the stand-in host in testdata/identity-http/bin/curl.
set -euo pipefail

root=$(git rev-parse --show-toplevel)
tool=$root/scripts/ops/verify-identity-gateway
STUB=$(mktemp -d)
trap 'rm -rf "$STUB"' EXIT
export STUB PATH="$root/scripts/ops/testdata/identity-http/bin:$PATH"
echo 'tadoku_session=good-session' >"$STUB/session"
echo 'tadoku_session=banned-session' >"$STUB/banned"
echo 'stub-bearer-secret' >"$STUB/bearer"

failures=0
check() {
  local name=$1
  shift
  if ! "$@" >>"${TEST_LOG:-/dev/null}" 2>&1; then
    echo "FAIL: $name"
    failures=$((failures + 1))
  fi
}
guest() { rm -f "$STUB/revoked"; "$tool" --host https://tadoku.test "$@"; }
full() {
  guest --session "$STUB/session" --banned-session "$STUB/banned" --private-url http://private.test/api/internal/identity/session \
    --callback-url http://api.test/identity/internal/v1/session --bearer-file "$STUB/bearer" ${DRY:---execute} "$@"
}
dry_run() {
  rm -f "$STUB/calls"
  local o
  o=$(DRY=' ' full) && [[ $(grep -c '^UNVERIFIED.*--execute' <<<"$o") == 2 ]] && ! grep -q -- '-X POST' "$STUB/calls"
}
out() { "$@" 2>&1 || true; }
broken() { echo "$1" >"$STUB/broken"; local output status=0; output=$(full 2>&1) || status=$?; rm -f "$STUB/broken"; ((status != 0)) && grep -q "^FAIL.*$2" <<<"$output"; }

guest_passes() { local o; o=$(guest) && grep -q '^PASS.*guest' <<<"$o" && ! grep -q '^FAIL' <<<"$o"; }
guest_unverified() { [[ $(out guest | grep -c '^UNVERIFIED') -ge 6 ]] && ! out guest | grep -E '^(PASS|FAIL).*(authenticated|banned|callback|mutation|tenant)'; }
full_passes() { local o; o=$(full) && ! grep -qE '^(FAIL|UNVERIFIED)' <<<"$o" && [[ $(grep -c '^PASS' <<<"$o") -ge 12 ]]; }
no_secrets_out() { ! out full | grep -qE 'stub-bearer-secret|good-session|banned-session|secret@'; }
no_secrets_in_args() { full >/dev/null && ! grep -qE 'stub-bearer-secret|good-session|banned-session' "$STUB/calls"; }
mutation_last() { full >/dev/null && tail -n1 "$STUB/calls" | grep -q 'identity/session' && grep -q 'identity/logout' "$STUB/calls"; }

check "--help lists the checks" bash -c '"$0" --help | grep -q "trusted tenant"' "$tool"
check "guest checks pass without a session" guest_passes
check "authenticated checks are UNVERIFIED without a session" guest_unverified
check "every check passes against a healthy gateway" full_passes
check "a callback open without its bearer fails" broken callback-open 'callback'
check "a gateway trusting a client tenant header fails" broken trust-branch 'tenant'
check "identity routes answering 5xx fail" broken session-5xx 'guest'
check "an unreadable authenticated session fails" broken unreadable-session 'authenticated session, public route'
unreadable_not_same() {
  local o
  echo "$1" >"$STUB/broken"
  o=$(full 2>&1) || true
  rm -f "$STUB/broken"
  ! grep -qE '^PASS.*(authenticated|trusted tenant)' <<<"$o"
}
check "unreadable authenticated sessions never pass as the same account" unreadable_not_same unreadable-session
check "empty authenticated responses never pass as the same account" unreadable_not_same empty-session
check "an empty authenticated response fails" broken empty-session 'authenticated session, public route'
check "a guest session answering an error object fails" broken guest-error 'guest session, public route'
check "a sign-out leaving a session that reads as {} fails" broken guest-empty 'mutation: a cookie-bearing sign-out ends the session'
check "a missing --host refuses" bash -c '! "$0"' "$tool"
check "the bearer and cookies never reach the output" no_secrets_out
check "the bearer and cookies never reach curl's arguments" no_secrets_in_args
check "the mutation runs last and ends the session" mutation_last
check "without --execute no sign-out is sent and both sign-out checks are UNVERIFIED" dry_run
[[ $failures -eq 0 ]] && echo "verify-identity-gateway: all cases pass"
exit "$failures"
