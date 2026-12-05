#!/usr/bin/env bash
# Usage: tools/ci/check_standalone_migrations.sh <base> [head]  (default head: the working tree)
# Rejects migrations bundled with other changes unless MIGRATION_MOVE=true (the migration-move label), which
# check_migration_edits.sh limits to unchanged moves of migrations.
set -euo pipefail

changed=$({ git diff -z --name-only "$@"; (($# > 1)) || git ls-files -z --others --exclude-standard; } | tr '\0' '\n')
migrations=$(grep -E '^services/tadoku-api/migrations/[^/]+\.sql$' <<<"$changed" || true)
others=$(grep -v '^services/tadoku-api/migrations/' <<<"$changed" || true)
[[ -z $migrations || -z $others ]] && exit 0
if [[ ${MIGRATION_MOVE:-} == true ]]; then
  echo "migration-move label set; check_migration_edits.sh allows only unchanged moves of migrations."
  exit 0
fi
echo "::error::Migrations must ship in a standalone PR. Move these files to a separate PR:"
echo "$others"
exit 1
