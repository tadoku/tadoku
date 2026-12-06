#!/usr/bin/env bash
# Tests tools/bazel's refusals, which run before it needs Bazelisk: test-service URLs must be local and Bazel flags
# must not carry secret values. tools/ci/check_bazel_wrapper.py covers the rest with real Bazel.
set -euo pipefail

root=$(git rev-parse --show-toplevel)
failures=0
# expect <pass|fail> <name> <text the output contains> <env...> -- <bazel args...>
expect() {
  local want=$1 name=$2 text=$3 env=() out status=0
  shift 3
  while [[ $1 != -- ]]; do env+=("$1"); shift; done
  shift
  out=$(env -u BAZEL_REAL -u TADOKU_TEST_POSTGRES_URL -u TADOKU_TEST_PGBOUNCER_URL -u TADOKU_TEST_VALKEY_URL "${env[@]}" \
    python3 "$root/tools/bazel" "$@" 2>&1) || status=$?
  # Without BAZEL_REAL, a command that passes the refusals stops at the Bazelisk check.
  local got=fail
  [[ $out == *"Invoke bazel through Bazelisk"* ]] && got=pass
  if [[ $got != "$want" || $out != *"$text"* ]]; then
    echo "FAIL: $name: got $got (status $status), want $want with \"$text\": $out"
    failures=$((failures + 1))
  fi
}

local_url=postgres://postgres:postgres@127.0.0.1:5432/postgres
expect pass "local test-service URLs" Bazelisk TADOKU_TEST_POSTGRES_URL=$local_url TADOKU_TEST_VALKEY_URL=redis://localhost:6379 -- test //x
expect fail "remote PostgreSQL test URL" "TADOKU_TEST_POSTGRES_URL" TADOKU_TEST_POSTGRES_URL=postgres://u:p@db.example.com:5432/x -- test //x
expect fail "remote Valkey test URL" "TADOKU_TEST_VALKEY_URL" TADOKU_TEST_VALKEY_URL=redis://cache.internal:6379 -- test //x
expect pass "environment variable passed by name" Bazelisk -- test --test_env=API_TOKEN //x
expect fail "secret value in --test_env" "--test_env=API_TOKEN" -- test --test_env=API_TOKEN=abc //x
expect fail "secret value in --action_env" "--action_env=DB_PASSWORD" -- build --action_env=DB_PASSWORD=abc //x
expect pass "ordinary value in --action_env" Bazelisk -- build --action_env=CC=clang //x
expect fail "credential header" "--remote_header" -- build --remote_header=x-buildbuddy-api-key=abc //x
((failures == 0)) && echo "bazel: all cases pass"
exit "$failures"
