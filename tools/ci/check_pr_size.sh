#!/usr/bin/env bash
# Warns when a pull request changes more than 20 files, without failing: a large one is sometimes right, such as one
# that adds many test files. Usage: tools/ci/check_pr_size.sh <base> <head>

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

echo "$count files count towards the guideline of $limit."
if ((count > limit)); then
  echo "$files"
  echo "::warning::This pull request changes $count files, more than $limit. Split it if its parts can be reviewed on their own."
fi
