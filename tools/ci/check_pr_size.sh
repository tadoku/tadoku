#!/usr/bin/env bash
# Fails when a pull request changes more than 20 files.
# Usage: tools/ci/check_pr_size.sh <base> <head>; LARGE_OK=true lets a large one pass.

set -euo pipefail

limit=20
cd "$(git rev-parse --show-toplevel)"

# Deleted files, pure renames, lock files and generated files don't count.
files="$(
  git -c core.quotePath=false diff --name-status --find-renames -l0 --diff-filter=d "$1" "$2" -- . \
    ':(exclude,glob)**/generated/**' \
    ':(exclude,glob)**/gen/**' \
    ':(exclude,glob)**/*.gen.*' \
    ':(exclude,glob)services/tadoku-api/infra/postgres/internal/pgxcompat/*.go' \
    ':(exclude)services/tadoku-api/internal/featureflags/registry.go' \
    ':(exclude)services/tadoku-api/spec/openapi.yaml' \
    ':(exclude)services/tadoku-api/spec/v1/openapi.yaml' \
    ':(exclude)frontend/apps/webv3/src/lib/iso639-3.ts' \
    ':(exclude,glob)docs/docs/api/*/**' \
    ':(exclude,glob)**/*.lock' \
    ':(exclude,glob)**/pnpm-lock.yaml' \
    ':(exclude,glob)**/go.sum' |
    sed '/^R100\t/d'
)"
count="$(grep -c . <<<"$files" || true)"

echo "$count files count towards the limit of $limit."
if ((count <= limit)); then
  exit 0
fi

echo "$files"
if [[ "${LARGE_OK:-}" == true ]]; then
  echo "Allowed by the label large-ok."
  exit 0
fi
echo "::error::This pull request changes $count files; the limit is $limit. Split it, or get Anton's yes and then set the label large-ok."
exit 1
