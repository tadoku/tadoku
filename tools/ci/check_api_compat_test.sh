#!/usr/bin/env bash
# Tests tools/ci/check_api_compat.sh on throwaway Git repositories with the real oasdiff.
set -euo pipefail

script=$(git rev-parse --show-toplevel)/tools/ci/check_api_compat.sh
spec=services/tadoku-api/spec/openapi.yaml
failures=0
unset API_BREAKING

# expect <pass|fail> <name> <env|-> <response properties of the head revision>
expect() {
  local want=$1 name=$2 env=$3 properties=$4 dir got=pass
  dir=$(mktemp -d)
  (
    cd "$dir"
    git init -q && git config user.email t@example.test && git config user.name t
    document() {
      mkdir -p "${spec%/*}"
      printf 'openapi: 3.0.3\ninfo: {title: t, version: "1"}\npaths:\n  /emails:\n    get:\n      responses:\n        "200":\n          description: ok\n          content:\n            application/json:\n              schema:\n                type: object\n                required: [subject]\n                properties:\n%s' "$1" >"$spec"
    }
    document $'                  subject: {type: string}\n'
    git add -A && git commit -qm base
    document "$properties"
    if [[ $env == - ]]; then "$script" HEAD; else env "$env" "$script" HEAD; fi
  ) >"$dir.out" 2>&1 || got=fail
  if [[ $got != "$want" ]]; then
    echo "FAIL: $name: got $got, want $want"
    sed 's/^/  /' "$dir.out"
    failures=$((failures + 1))
  fi
  rm -rf "$dir" "$dir.out"
}

expect pass "unchanged contract" - $'                  subject: {type: string}\n'
expect pass "added response property" - $'                  subject: {type: string}\n                  body: {type: string}\n'
expect fail "removed response property" - $'                  body: {type: string}\n'
expect pass "removed response property under the api-breaking label" API_BREAKING=true $'                  body: {type: string}\n'
((failures == 0)) && echo "check_api_compat: all cases pass"
exit "$failures"
