#!/usr/bin/env bash
# Runs tools/ci/check_race_tags.sh against throwaway source trees.
set -euo pipefail

script="$(cd "$(dirname "$0")" && pwd)/check_race_tags.sh"
failures=0

# expect <pass|fail> <name> <library source> <go_test tags> [tags of a second go_test]
expect() {
  local want=$1 name=$2 source=$3 tags=$4 second=${5-none}
  local root got=pass
  root=$(mktemp -d)
  mkdir -p "$root/services/tadoku-api/pkg"
  printf 'package pkg\n\n%s\n' "$source" >"$root/services/tadoku-api/pkg/pkg.go"
  printf 'package pkg\n\nfunc helper() { go func() {}() }\n' >"$root/services/tadoku-api/pkg/pkg_test.go"
  printf 'go_library(name = "pkg")\n\ngo_test(\n    name = "pkg_test",\n    tags = [%s],\n)\n' "$tags" \
    >"$root/services/tadoku-api/pkg/BUILD.bazel"
  [[ $second == none ]] ||
    printf '\ngo_test(\n    name = "other_test",\n    tags = [%s],\n)\n' "$second" >>"$root/services/tadoku-api/pkg/BUILD.bazel"
  "$script" "$root" >/dev/null 2>&1 || got=fail
  if [[ $got != "$want" ]]; then
    echo "FAIL: $name: got $got, want $want"
    failures=$((failures + 1))
  fi
  rm -rf "$root"
}

expect pass "no concurrency" 'func Run() {}' ''
expect pass "goroutines only in tests" 'func Run() {}' ''
expect fail "goroutine without race tag" 'func Run() { go work() }' ''
expect fail "sync import without race tag" 'import "sync"' '"local"'
expect fail "atomic import without race tag" 'import "sync/atomic"' ''
expect pass "goroutine with race tag" 'func Run() { go work() }' '"race"'
expect pass "sync import with race tag among others" 'import (
	"context"
	"sync"
)' '"local", "race"'
expect fail "second go_test without race tag" 'func Run() { go work() }' '"race"' ''
expect pass "both go_tests tagged" 'func Run() { go work() }' '"race"' '"race"'
expect fail "a commented-out race tag" 'func Run() { go work() }' '"local"],
    # tags = ["race"'
expect fail "a trailing comment that mentions race" 'func Run() { go work() }' '"local"],  # add "race" later
    size = "small"'
expect pass "a comment that mentions go" '// go to the next step' ''

[[ $failures -eq 0 ]] && echo "check_race_tags: all cases pass"
exit "$failures"
