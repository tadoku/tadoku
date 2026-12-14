#!/usr/bin/env bash
# Tests tools/ci/check_api_compat.sh on throwaway Git repositories with the real oasdiff.
set -euo pipefail

script=$(git rev-parse --show-toplevel)/tools/ci/check_api_compat.sh
internal=services/tadoku-api/spec/openapi.yaml
v1=services/tadoku-api/spec/v1/openapi.yaml
failures=0
unset API_BREAKING API_V1_BREAKING

# expect <pass|fail> <name> <env|-> <spec> <response properties of the head revision> [<head security> [<base security>]]
expect() {
  local want=$1 name=$2 env=$3 spec=$4 properties=$5 security=${6:-$read_or_write} base=${7:-$read_or_write} dir got=pass
  dir=$(mktemp -d)
  (
    cd "$dir"
    git init -q && git config user.email t@example.test && git config user.name t
    document() {
      mkdir -p "${spec%/*}"
      printf 'openapi: 3.0.3\ninfo: {title: t, version: "1"}\npaths:\n  /emails:\n    get:\n      security: %s\n      responses:\n        "200":\n          description: ok\n          content:\n            application/json:\n              schema:\n                type: object\n                required: [subject]\n                properties:\n%s' "$2" "$1" >"$spec"
      printf 'components:\n  securitySchemes:\n    tadokuOAuth:\n      type: oauth2\n      flows:\n        authorizationCode:\n          authorizationUrl: https://t.test/a\n          tokenUrl: https://t.test/t\n          scopes: {logs:read: r, logs:write: w, profile:read: p}\n' >>"$spec"
    }
    document $'                  subject: {type: string}\n' "$base"
    git add -A && git commit -qm base
    document "$properties" "$security"
    if [[ $env == - ]]; then "$script" HEAD; else env "$env" "$script" HEAD; fi
  ) >"$dir.out" 2>&1 || got=fail
  if [[ $got != "$want" ]]; then
    echo "FAIL: $name: got $got, want $want"
    sed 's/^/  /' "$dir.out"
    failures=$((failures + 1))
  fi
  rm -rf "$dir" "$dir.out"
}

read_or_write='[{tadokuOAuth: [logs:read]}, {tadokuOAuth: [logs:write]}]'
kept=$'                  subject: {type: string}\n'
added=$'                  subject: {type: string}\n                  body: {type: string}\n'
removed=$'                  body: {type: string}\n'
expect pass "unchanged contract" - "$internal" "$kept"
expect pass "added response property" - "$internal" "$added"
expect fail "removed response property" - "$internal" "$removed"
expect pass "removed response property under the api-breaking label" API_BREAKING=true "$internal" "$removed"
expect pass "v1: added response property" - "$v1" "$added"
expect fail "v1: removed response property" - "$v1" "$removed"
expect fail "v1: removed response property under the api-breaking label" API_BREAKING=true "$v1" "$removed"
expect pass "v1: removed response property under the api-v1-breaking label" API_V1_BREAKING=true "$v1" "$removed"
expect pass "v1: another scope admits the operation" - "$v1" "$kept" \
  '[{tadokuOAuth: [logs:read]}, {tadokuOAuth: [logs:write]}, {tadokuOAuth: [profile:read]}]'
expect pass "v1: any token admits the operation" - "$v1" "$kept" '[{tadokuOAuth: []}]'
expect fail "v1: a scope no longer admits the operation" - "$v1" "$kept" '[{tadokuOAuth: [logs:write]}]'
expect fail "v1: an alternative needs another scope" - "$v1" "$kept" \
  '[{tadokuOAuth: [logs:read, profile:read]}, {tadokuOAuth: [logs:write]}]'
expect fail "v1: an open operation now needs a token" - "$v1" "$kept" '[{tadokuOAuth: [logs:read]}]' '[]'
expect pass "v1: an operation no longer needs a token" - "$v1" "$kept" '[]'
expect pass "v1: an open operation stays open" - "$v1" "$kept" '[{}]' '[]'
expect pass "v1: a scope no longer admits the operation under the api-v1-breaking label" API_V1_BREAKING=true "$v1" \
  "$kept" '[{tadokuOAuth: [logs:write]}]'
expect pass "internal: a scope no longer admits the operation" - "$internal" "$kept" '[{tadokuOAuth: [logs:write]}]'
((failures == 0)) && echo "check_api_compat: all cases pass"
exit "$failures"
