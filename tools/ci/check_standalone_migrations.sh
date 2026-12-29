#!/usr/bin/env bash
# Usage: tools/ci/check_standalone_migrations.sh <base> [head]  (default head: the working tree)
# Rejects migrations bundled with other changes.
set -euo pipefail

script_dir=$(cd "$(dirname "$0")" && pwd)
cd "$(git rev-parse --show-toplevel)"

changed=$({ git diff -z --no-renames --name-only "$@"; (($# > 1)) || git ls-files -z --others --exclude-standard; } | tr '\0' '\n')
migrations=$(grep -E '^services/tadoku-api/migrations/[^/]+\.sql$' <<<"$changed" || true)
others=$(grep -v '^services/tadoku-api/migrations/' <<<"$changed" || true)
[[ -z $migrations || -z $others ]] && exit 0
"$script_dir/is_ukrainian_seed_fix.sh" "$@" && exit 0
echo "::error::Migrations must ship in a standalone PR. Move these files to a separate PR:"
echo "$others"
exit 1
