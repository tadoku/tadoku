#!/usr/bin/env bash
# GitHub can keep an older pending run. Before moving the release tags,
# check the same shallow checkout that is about to build the image.
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
workflow=$1
git fetch --no-tags --depth=1 origin refs/heads/main
if git diff --quiet "$GITHUB_SHA" FETCH_HEAD -- frontend ".github/workflows/$workflow" scripts/current-frontend.sh; then
  echo 'publish=true' >>"$GITHUB_OUTPUT"
else
  status=$?
  [[ $status == 1 ]] || exit "$status"
  gh api --method POST "repos/$GITHUB_REPOSITORY/actions/workflows/$workflow/dispatches" -f ref=main
  echo 'Release inputs changed on main. Queued a new build and left the tags unchanged.' >>"$GITHUB_STEP_SUMMARY"
fi
