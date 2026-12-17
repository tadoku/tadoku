#!/usr/bin/env bash
# Usage: scripts/update-e2e-goldens.sh [bazel test flags, such as --test_filter=TestCreateContest]
#
# Rewrites Tadoku API E2E goldens (services/tadoku-api/e2e/testdata/**/golden.http and journey verify.json)
# from actual results, uncached, and records a missing one for a case or journey step its table declares. Only
# goldens whose case expects the returned status are written. Start the test services first, as for any Tadoku
# API test: eval "$(tools/test-services.sh up)".
set -euo pipefail

if [[ ${1:-} == -h || ${1:-} == --help ]]; then
  sed -n '2,/^set /p' "$0" | sed '$d; s/^# \{0,1\}//'
  exit 0
fi
cd "$(git rev-parse --show-toplevel)"
testdata="$PWD/services/tadoku-api/e2e/testdata"
# By value: tools/bazel passes Bazel only an allowlisted environment.
bazel test //services/tadoku-api/e2e:e2e_test \
  --test_env=TADOKU_GOLDEN_SOURCE_ROOT="$testdata" \
  --test_arg=-update-goldens \
  --sandbox_writable_path="$testdata" \
  --cache_test_results=no \
  --test_output=errors \
  "$@"
git status --short -- "$testdata"
