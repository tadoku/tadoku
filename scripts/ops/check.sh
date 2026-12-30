#!/usr/bin/env bash
# Usage: scripts/ops/check.sh <base|--all>
# Run only the Webv3 gate tests when every change belongs to the gate.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
base=${1:?pass a base revision or --all}
gate=scripts/ops/webv3-release-gate
other=(. ':(exclude)scripts/webv3-release-gate*.sh' ':(exclude)frontend/apps/webv3/e2e/release-gate-*' \
  ":(exclude,glob)${gate}*_test.sh")

if [[ ! -x ${gate}_test.sh ]]; then
  echo "Missing executable gate test: ${gate}_test.sh" >&2
  exit 1
fi
if [[ $base != --all ]] && commit=$(git rev-parse -q --verify --end-of-options "$base^{commit}") &&
  git diff --quiet --no-renames "$commit" -- "${other[@]}" &&
  untracked=$(git ls-files --others --exclude-standard -- "${other[@]}") && [[ -z $untracked ]]; then
  tests=("$gate"*_test.sh)
else
  tests=(scripts/ops/*_test.sh)
fi
for test in "${tests[@]}"; do
  "$test"
done
