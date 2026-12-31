#!/usr/bin/env bash
# Push the same local image on retry. Rebuilding changes its provenance and digest.
set -euo pipefail

image=$1
for tag in "$GITHUB_SHA" latest; do
  if ! docker push "$image:$tag" 2>&1 | tee "$RUNNER_TEMP/push.log"; then
    grep -Fq 'blob unknown to registry' "$RUNNER_TEMP/push.log" || exit 1
    docker push "$image:$tag"
  fi
done
