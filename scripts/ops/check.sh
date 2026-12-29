#!/usr/bin/env bash
# Usage: scripts/ops/check.sh <base|--all>
# The Webv3 gate has a standalone TLS and shell test. No migration or
# recovery test uses it. Keep the full suite unless the diff proves isolation.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
base=${1:?pass a base revision or --all}
gate=scripts/ops/webv3-release-gate_test.sh
other=(. ':(exclude)scripts/webv3-release-gate*.sh' ':(exclude)frontend/apps/webv3/e2e/release-gate-*' \
  ':(exclude)scripts/ops/webv3-release-gate*_test.sh')

if [[ ! -x $gate ]]; then
  echo "Missing executable gate test: $gate" >&2
  exit 1
fi
if [[ $base != --all ]] && commit=$(git rev-parse -q --verify --end-of-options "$base^{commit}") &&
  git diff --quiet --no-renames "$commit" -- "${other[@]}" &&
  untracked=$(git ls-files --others --exclude-standard -- "${other[@]}") && [[ -z $untracked ]]; then
  "$gate"
  scripts/ops/webv3-release-gate-lanes_test.sh
  exec scripts/ops/webv3-release-gate-shards_test.sh
fi
for test in scripts/ops/*_test.sh; do
  "$test"
done
