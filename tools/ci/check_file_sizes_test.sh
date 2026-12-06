#!/usr/bin/env bash
# Runs tools/ci/check_file_sizes.sh against throwaway repositories.
set -euo pipefail

script="$(cd "$(dirname "$0")" && pwd)/check_file_sizes.sh"
failures=0

expect() {
  local want=$1 name=$2 setup=$3
  local repo got=pass
  repo=$(mktemp -d)
  git -C "$repo" init -q
  echo small >"$repo/kept.md"
  echo doomed >"$repo/deleted.md"
  git -C "$repo" add -A
  git -C "$repo" -c user.name=t -c user.email=t@example.invalid commit -qm base
  (cd "$repo" && eval "$setup")
  (cd "$repo" && "$script" >/dev/null 2>&1) || got=fail
  if [[ $got != "$want" ]]; then
    echo "FAIL: $name: got $got, want $want"
    failures=$((failures + 1))
  fi
  rm -rf "$repo"
}

expect pass "small files" "true"
expect pass "uncommitted deletion" "rm deleted.md"
expect fail "oversized handwritten file" "head -c 20001 /dev/zero | tr '\\0' a >big.md"
frag=services/tadoku-api/spec/openapi/paths
expect fail "contract fragment over 16 KB" "mkdir -p $frag && head -c 16385 /dev/zero | tr '\\0' a >$frag/logs.yaml"
expect pass "contract fragment at 16 KB" "mkdir -p $frag && head -c 16384 /dev/zero | tr '\\0' a >$frag/logs.yaml"
expect pass "generated contract over 16 KB" "mkdir -p $frag && head -c 18000 /dev/zero | tr '\\0' a >${frag%/*}.yaml"

[[ $failures -eq 0 ]] && echo "check_file_sizes: all cases pass"
exit "$failures"
