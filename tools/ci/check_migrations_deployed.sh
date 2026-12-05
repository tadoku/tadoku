#!/usr/bin/env bash
# Usage: tools/ci/check_migrations_deployed.sh <base> [head]  (default head: the working tree)
# When the change touches code that reads the Tadoku API schema (sql/ queries, generated sqlc, sqlc.yaml), fails
# unless every migration version on base is in the production migrations image. Merge and deploy a migration
# before the runtime change that needs it, then rebase that change onto main.
set -euo pipefail

image=ghcr.io/tadoku/tadoku/tadoku-api-migrations:prod
dir=services/tadoku-api/migrations
changed=$(git diff --name-only "$@")
(($# > 1)) || changed+=$'\n'$(git ls-files --others --exclude-standard)
readers=$(grep -E '^services/tadoku-api/(sql/|generated/sqlc/|sqlc\.yaml$)' <<<"$changed" || true)
[[ -n $readers ]] || exit 0

versions() { grep -oE '(^|/)[0-9]{4}_' | tr -dc '0-9\n' | sort -u; }
merged=$(git ls-tree --name-only "$1" -- "$dir/" | versions)
deployed=$("$(dirname "$0")/image_migrations.sh" "$image" | versions)
missing=$(comm -23 <(echo "$merged") <(echo "$deployed"))
[[ -z $missing ]] && exit 0
echo "::error::This change touches queries or sqlc output, and $image lacks these migrations merged on the base branch:"
echo "$missing"
echo "Wait until main publishes the migrations image with them, then update this branch. Rerunning this job sooner fails again."
exit 1
