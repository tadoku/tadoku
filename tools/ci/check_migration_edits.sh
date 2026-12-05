#!/usr/bin/env bash
# Usage: tools/ci/check_migration_edits.sh <base> [head]  (default head: the working tree)
# Checks services/tadoku-api/migrations against base:
# - every file is a NNNN_<lower_snake_description>.up.sql and .down.sql pair, one description per number;
# - new pairs take the next free numbers after base's highest;
# - applied migrations never change: add a new migration instead.
# MIGRATION_MOVE=true (the migration-move label) instead allows only unchanged moves and renames of
# applied migrations out of or within the directory, each pair to one new name keeping its number, and no
# other change; numbering is not checked then.
set -euo pipefail

dir=services/tadoku-api/migrations
migration="^$dir/[^/]+\.sql$"
fail() {
  echo "::error::$1"
  shift
  printf '%s\n' "$@"
  exit 1
}

move=false
if [[ ${MIGRATION_MOVE:-} == true ]]; then
  move=true
  changes=$(git diff --name-status -M100% "$1" ${2:+"$2"})
  others=$(awk -F'\t' -v m="$migration" '!($1 == "R100" && ($2 ~ m || $3 ~ m))' <<<"$changes")
  [[ -z $others ]] || fail "migration-move allows only unchanged moves of applied migrations; ship these in a separate PR:" "$others"
  split=$(awk -F'\t' -v m="$migration" '$3 ~ m && $2 !~ m { print $3; next }
    $2 ~ m {
      from = $2; sub(/\.(up|down)\.sql$/, "", from); to = $3; sub(/\.(up|down)\.sql$/, "", to)
      n[from]++; dest[from] = dest[from] " " to
      f = from; sub(/.*\//, "", f); t = to; sub(/.*\//, "", t)
      if (substr(f, 1, 4) != substr(t, 1, 4) || ($2 ~ /\.up\.sql$/) != ($3 ~ /\.up\.sql$/) || $3 !~ /\.(up|down)\.sql$/) n[from] = 99
    } END { for (s in n) { split(dest[s], d, " "); if (n[s] != 2 || d[1] != d[2]) print s } }' <<<"$changes")
  [[ -z $split ]] ||
    fail "migration-move moves both files of a migration together, keeping its number and up/down names, and moves nothing into the migrations directory:" "$split"
else
  edited=$(git diff --name-status --diff-filter=MRDT "$1" ${2:+"$2"} -- "$dir/*.sql")
  [[ -z $edited ]] || fail "Applied migrations are immutable; add a new migration instead of changing these:" "$edited"
fi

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

$move && exit 0
applied=$(git ls-tree --name-only "$1" -- "$dir/" | { grep -oE '/[0-9]{4}_' || true; } | tr -dc '0-9\n' | sort -u)
last=$(tail -n1 <<<"$applied")
next=$((10#${last:-0} + 1))
for number in $(awk '{print substr($2, 1, 4)}' <<<"$stems" | sort -u); do
  grep -qx "$number" <<<"$applied" && continue
  ((10#$number == next)) || fail "New migrations take the next free number: expected $(printf %04d "$next"), found $number."
  next=$((next + 1))
done
