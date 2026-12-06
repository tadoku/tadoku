#!/usr/bin/env bash
# Test for scripts/dev/install-dev-cli.sh. go and pgrep are stand-ins in testdata/install-dev-cli/bin.
set -euo pipefail

root=$(git rev-parse --show-toplevel)
tool=$root/scripts/dev/install-dev-cli.sh
STUB=$(mktemp -d)
trap 'rm -rf "$STUB"' EXIT
stubs=$root/scripts/dev/testdata/install-dev-cli/bin
export STUB PATH="$STUB/gobin:$stubs:$PATH"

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
reset() { rm -rf "$STUB"/* && touch "$STUB/calls"; }
installs() { grep -c '^go install' "$STUB/calls" || true; }

reset
check "--help names the loop rule" bash -c "'$tool' --help | grep -q 'dev up'"
echo "4242 dev up --owner alice" >"$STUB/loops"
check "a running dev up loop of yours refuses, listing it" says '4242 dev up --owner alice' "$tool"
check "the refusal installed nothing" test "$(installs)" = 0
check "only your own processes are searched" grep -q "pgrep .*-u $(id -u)" "$STUB/calls"
reset
check "install over HTTPS" "$tool"
check "HTTPS needs one install without a rewrite" bash -c "test \"\$(grep -c '^go install' '$STUB/calls')\" = 1 && grep -q 'rewrite==$' '$STUB/calls'"
reset
touch "$STUB/https-fails"
check "an HTTPS auth failure retries over SSH" "$tool"
check "the retry used the SSH insteadOf rewrite" grep -q 'rewrite=url.git@github.com:.insteadOf=https://github.com/' "$STUB/calls"
reset
mkdir -p "$STUB/old" && printf '#!/bin/sh\necho old\n' >"$STUB/old/dev" && chmod +x "$STUB/old/dev"
check "an older dev earlier on PATH fails with the PATH fix" says "put $STUB/gobin first on PATH" env PATH="$STUB/old:$PATH" "$tool"

[[ $failures -eq 0 ]] && echo "install-dev-cli: all cases pass"
exit "$failures"
