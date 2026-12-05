#!/usr/bin/env bash
# Runs tools/ci/check_generated.sh against throwaway repositories with fake generators.
set -euo pipefail

script="$(cd "$(dirname "$0")" && pwd)/check_generated.sh"
failures=0

expect() {
  local want=$1 name=$2 setup=$3 generator=$4
  local repo got=pass
  repo=$(mktemp -d)
  git -C "$repo" init -q
  mkdir -p "$repo/gen" "$repo/src"
  echo old >"$repo/gen/out.txt"
  echo x >"$repo/src/in.txt"
  git -C "$repo" add -A
  git -C "$repo" -c user.name=t -c user.email=t@example.invalid commit -qm base
  (cd "$repo" && eval "$setup")
  (cd "$repo" && "$script" "$generator" gen >/dev/null 2>&1) || got=fail
  if [[ $got != "$want" ]]; then
    echo "FAIL: $name: got $got, want $want"
    failures=$((failures + 1))
  fi
  rm -rf "$repo"
}

expect pass "generator reproduces the checkout" : "true"
expect fail "generator rewrites a tracked file" : "echo new > gen/out.txt"
expect fail "generator adds an untracked file" : "echo new > gen/extra.txt"
expect pass "already regenerated, not yet committed" "echo new > gen/out.txt; echo n > gen/extra.txt" \
  "echo new > gen/out.txt; echo n > gen/extra.txt"
expect pass "changes outside the generated paths" : "echo y > src/in.txt"
expect fail "generator fails" : "exit 3"

[[ $failures -eq 0 ]] && echo "check_generated: all cases pass"
exit "$failures"
