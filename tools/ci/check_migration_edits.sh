#!/usr/bin/env bash
# Usage: tools/ci/check_migration_edits.sh <base> [head]  (default head: the working tree)
# Checks services/tadoku-api/migrations against base:
# - every file is a NNNN_<lower_snake_description>.up.sql and .down.sql pair, one description per number;
# - new pairs take the next free numbers after base's highest;
# - applied migrations never change: add a new migration instead.
set -euo pipefail

script_dir=$(cd "$(dirname "$0")" && pwd)
cd "$(git rev-parse --show-toplevel)"

dir=services/tadoku-api/migrations
migration="^$dir/[^/]+\.sql$"
fail() {
  echo "::error::$1"
  shift
  printf '%s\n' "$@"
  exit 1
}

edited=$(git diff --name-status --diff-filter=MRDT "$1" ${2:+"$2"} -- "$dir/*.sql")
[[ -z $edited ]] || "$script_dir/is_ukrainian_seed_fix.sh" "$@" ||
  fail "Applied migrations are immutable; add a new migration instead of changing these:" "$edited"

if [[ -n ${2:-} ]]; then
  head=$(git ls-tree --name-only "$2" -- "$dir/" | grep -E "$migration" || true)
else
  head=$(find "$dir" -maxdepth 1 -name '*.sql' | sort)
fi
head=$(sed 's#.*/##' <<<"$head")
bad=$(grep -vE '^[0-9]{4}_[a-z0-9_]+\.(up|down)\.sql$' <<<"$head" || true)
[[ -z $bad ]] || fail "Migration files are named NNNN_<lower_snake_description>.up.sql and .down.sql:" "$bad"

stems=$(sed -E 's/\.(up|down)\.sql$//' <<<"$head" | sort | uniq -c)
unpaired=$(awk '$1 != 2 {print $2}' <<<"$stems")
[[ -z $unpaired ]] || fail "Each migration needs both an .up.sql and a .down.sql file:" "$unpaired"
duplicated=$(awk '{print substr($2, 1, 4)}' <<<"$stems" | uniq -d)
[[ -z $duplicated ]] || fail "Each migration number is used once:" "$duplicated"

applied=$(git ls-tree --name-only "$1" -- "$dir/" | { grep -oE '/[0-9]{4}_' || true; } | tr -dc '0-9\n' | sort -u)
last=$(tail -n1 <<<"$applied")
next=$((10#${last:-0} + 1))
for number in $(awk '{print substr($2, 1, 4)}' <<<"$stems" | sort -u); do
  grep -qx "$number" <<<"$applied" && continue
  ((10#$number == next)) || fail "New migrations take the next free number: expected $(printf %04d "$next"), found $number."
  next=$((next + 1))
done
