#!/usr/bin/env bash
# #2783: only the original and corrected blobs of 0001, with no other migration changes.
set -euo pipefail
(( $# == 1 || $# == 2 ))
cd "$(git rev-parse --show-toplevel)"
dir=services/tadoku-api/migrations
[[ $(git diff --no-renames --name-only "$@" -- "$dir/*.sql") == "$dir/0001_init.up.sql" ]]
if (($# == 1)); then
  [[ -z $(git ls-files --others --exclude-standard -- "$dir/*.sql") ]]
fi
git diff --no-color --no-ext-diff --no-renames --full-index "$@" -- "$dir/0001_init.up.sql" |
  grep -Fx 'index a90953b44a86290858495525bfab56cc4e510ffb..879b4ec9eda911d5f5ee4acd4f4dada2e2849d38 100644' >/dev/null
echo 'Only migration change: correct the Ukrainian seed name (#2783).'
