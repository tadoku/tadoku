#!/usr/bin/env bash
# Usage: tools/ci/check_api_compat.sh <base>
# Fails when services/tadoku-api/spec/openapi.yaml or the public API v1 document breaks a documented operation compared
# with <base>: removed or renamed operations, parameters and fields, response fields that became optional or nullable,
# narrowed types or enums, new required inputs and the other oasdiff breaking-change errors. In v1 it also fails when a
# token the base admits to an operation is refused (tools/ci/v1scopes; oasdiff ignores security). Every operation must keep
# its documented inputs and outputs; behaviour the contract does not describe (ordering, empty results) is for review.
# A deliberate break of the canonical contract, coordinated with every client, takes the api-breaking label
# (API_BREAKING=true locally). v1 allows only additions; the api-v1-breaking label (API_V1_BREAKING=true) is for a
# security fix or for v1 before its launch.
set -euo pipefail

base=$1
tools=$(cd "$(dirname "$0")/../.." && pwd) # this script's repository, which builds tools/ci/v1scopes
cd "$(git rev-parse --show-toplevel)"
oasdiff=github.com/oasdiff/oasdiff@v1.11.7
failed=0

# check <spec> <override> <message> [<package in this script's repository run with the base and head documents>]
check() {
  local spec=$1 override=$2 message=$3 extra=${4:-} before
  [[ $override != true ]] || return 0
  ! git diff --quiet "$base" -- "$spec" || return 0 # unchanged: skip building oasdiff
  before=$(mktemp)
  if ! git show "$base:$spec" >"$before" 2>/dev/null; then # a new contract breaks nothing
    rm -f "$before"
    return 0
  fi
  if [[ ! -f $spec ]]; then
    echo "::error file=$spec::$spec was deleted; every operation must stay documented."
    failed=1
  elif ! go run "$oasdiff" breaking "$before" "$spec" --fail-on ERR; then
    echo "::error file=$spec::$spec breaks a documented operation (above). $message"
    failed=1
  fi
  if [[ -f $spec && -n $extra ]] && ! go -C "$tools" run "$extra" "$before" "$PWD/$spec"; then
    echo "::error file=$spec::$spec refuses a token it admitted (above). $message"
    failed=1
  fi
  rm -f "$before"
}

check services/tadoku-api/spec/openapi.yaml "${API_BREAKING:-}" \
  "Keep inputs and outputs compatible, or add the api-breaking label for a break every client is ready for."
check services/tadoku-api/spec/v1/openapi.yaml "${API_V1_BREAKING:-}" \
  "Within v1 only additions are allowed; a break needs /api/v2." ./tools/ci/v1scopes
exit "$failed"
