#!/usr/bin/env bash
# Keep the credentialed suite outside the kubeconfig and GitHub token steps.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
mode=${1:?}
[[ $mode == test || $mode == prepare ]] || exit 1
if [[ $mode == prepare ]]; then
  scripts/dev/webv3-gate/images.sh "${RUNNER_TEMP:?}/shadow" &
  push=$!
fi
(
  cd frontend
  pnpm install --frozen-lockfile --filter frontend --filter webv3...
  pnpm --filter paper-ui build
  if [[ $mode == test ]]; then
    pnpm --filter webv3 exec playwright install chromium webkit
  fi
)
if [[ $mode == prepare ]]; then wait "$push"; fi
