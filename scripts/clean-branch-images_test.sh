#!/usr/bin/env bash
# Test for scripts/clean-branch-images.sh. gh and curl are stand-ins in testdata/clean-branch-images/bin.
set -euo pipefail

root=$(git rev-parse --show-toplevel)
tool=$root/scripts/clean-branch-images.sh
STUB=$(mktemp -d)
trap 'rm -rf "$STUB"' EXIT
export STUB PATH="$root/scripts/testdata/clean-branch-images/bin:$PATH" GH_TOKEN=token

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
reset() { rm -f "$STUB"/*; touch "$STUB/calls"; }
deletes() { grep -c 'DELETE' "$STUB/calls" || true; }

reset
check "--help documents retention and --execute" bash -c "'$tool' --help | grep -q RETENTION_DAYS && '$tool' --help | grep -q -- --execute"
check "a dry run with public packages passes" "$tool"
check "the dry run deleted nothing" test "$(deletes)" = 0
check "an exported DRY_RUN=false without --execute still deletes nothing" env DRY_RUN=false "$tool"
check "the environment did not turn the dry run into deletions" test "$(deletes)" = 0
check "a real run deletes the old untagged version" "$tool" --execute
check "the real run deleted one version per package" test "$(deletes)" = 6
reset
echo tenant >"$STUB/private"
check "a private branch package fails, naming it" says 'tadoku/branches/tenant is private' "$tool"
check "the other packages were still cleaned" grep -q 'frontend-webv3%2Fversions\|frontend-webv3/versions' "$STUB/calls"
reset
touch "$STUB/forbid"
forbidden() {
  local out
  out=$("$tool" --execute 2>&1) && return 1
  [[ $out == *'Admin role'* && $out == *'Manage Actions access'* && $out == *'packages/container/tadoku%2Fbranches%2Ftadoku-api/settings'* ]]
}
check "a 403 on delete names the settings fix" forbidden
unread_manifest() {
  reset
  echo tadoku-api >"$STUB/manifest-$1"
  says "tadoku-api: cannot read the manifest" "$tool" --execute &&
    ! grep -q 'tadoku-api/versions/' "$STUB/calls" && test "$(deletes)" = 5
}
check "a failed manifest fetch deletes nothing of that package, cleans the others and fails" unread_manifest fail
check "an unparsable manifest deletes nothing of that package, cleans the others and fails" unread_manifest garbage

[[ $failures -eq 0 ]] && echo "clean-branch-images: all cases pass"
exit "$failures"
