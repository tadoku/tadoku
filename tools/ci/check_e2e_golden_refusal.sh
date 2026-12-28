#!/usr/bin/env bash
# Usage: tools/ci/check_e2e_golden_refusal.sh
#
# Runs the Tadoku API E2E target with CI set and -update-goldens, selecting no tests, against unreachable test
# services. Passes only when the suite fails with its refusal alone, before any fixture needs a service.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
status=0
CI=true TADOKU_LOCAL_TEST_SERVICES= TADOKU_TEST_EMAIL_GATEWAY_RENDER= \
  TADOKU_TEST_POSTGRES_URL=postgres://127.0.0.1:1/unreachable TADOKU_TEST_VALKEY_URL=redis://127.0.0.1:1 \
  bazel test --lockfile_mode=error //services/tadoku-api/e2e:e2e_test \
  --test_arg=-update-goldens --test_filter='^$' --test_sharding_strategy=disabled --nocache_test_results \
  --test_output=errors || status=$?
log=$(bazel info bazel-testlogs)/services/tadoku-api/e2e/e2e_test/test.log
want='-update-goldens is disabled in CI'
# Bazel exits 3 when the build succeeded and a test failed; Bazel's test setup starts the log with a three-line header.
if [[ $status != 3 ]] || [[ $(tail -n +4 "$log") != "$want" ]]; then
  echo "want bazel exit 3 and only \"$want\" in $log; got exit $status" >&2
  exit 1
fi
echo "E2E suite refused -update-goldens in CI"
