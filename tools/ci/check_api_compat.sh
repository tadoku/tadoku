#!/usr/bin/env bash
# Usage: tools/ci/check_api_compat.sh <base>
# Fails when services/tadoku-api/spec/openapi.yaml breaks a documented operation compared with <base>: removed or
# renamed operations, parameters and fields, response fields that became optional or nullable, narrowed types or
# enums, new required inputs and the other oasdiff breaking-change errors. Every operation must keep its documented
# inputs and outputs; behaviour the contract does not describe (ordering, empty results) is for review.
# A deliberate break, coordinated with every client, takes the api-breaking label (API_BREAKING=true locally).
set -euo pipefail

base=$1
cd "$(git rev-parse --show-toplevel)"
spec=services/tadoku-api/spec/openapi.yaml
oasdiff=github.com/oasdiff/oasdiff@v1.11.7
[[ ${API_BREAKING:-} != true ]] || exit 0
! git diff --quiet "$base" -- "$spec" || exit 0 # unchanged: skip building oasdiff
before=$(mktemp)
trap 'rm -f "$before"' EXIT
git show "$base:$spec" >"$before" 2>/dev/null || exit 0 # a new contract breaks nothing
[[ -f $spec ]] || { echo "::error file=$spec::$spec was deleted; every operation must stay documented."; exit 1; }
if ! go run "$oasdiff" breaking "$before" "$spec" --fail-on ERR; then
  echo "::error file=$spec::$spec breaks a documented operation (above). Keep inputs and outputs compatible, or add the api-breaking label for a break every client is ready for."
  exit 1
fi
