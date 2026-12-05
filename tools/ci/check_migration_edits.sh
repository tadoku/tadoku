#!/usr/bin/env bash
# Usage: tools/ci/check_migration_edits.sh <base> [head]  (default head: the working tree)
# Rejects modified, renamed or deleted migrations: an applied migration never changes; add a new one instead.
set -euo pipefail

edited=$(git diff --name-status --diff-filter=MRDT "$1" ${2:+"$2"} -- 'services/tadoku-api/migrations/*.sql')
[[ -z $edited ]] && exit 0
echo "::error::Applied migrations are immutable; add a new migration instead of changing these:"
echo "$edited"
exit 1
