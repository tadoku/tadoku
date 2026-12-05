#!/usr/bin/env bash
# Runs tools/check --dry-run in throwaway repositories and asserts which checks it selects.
set -euo pipefail

source_dir="$(cd "$(dirname "$0")" && pwd)"
failures=0

case_() {
  local name=$1 path=$2 want=$3 unwanted=$4
  local repo out
  repo=$(mktemp -d)
  mkdir -p "$repo/tools"
  cp "$source_dir/check" "$repo/tools/check"
  git -C "$repo" init -q
  git -C "$repo" add -A
  git -C "$repo" -c user.name=t -c user.email=t@example.invalid commit -qm base
  mkdir -p "$(dirname "$repo/$path")"
  echo change >"$repo/$path"
  out=$(cd "$repo" && TADOKU_TEST_POSTGRES_URL= DB_OBJECT_APPROVED=${DB_OBJECT_APPROVED:-} tools/check --dry-run HEAD)
  IFS=, read -ra want <<<"$want"
  IFS=, read -ra unwanted <<<"$unwanted"
  for w in "${want[@]}"; do
    grep -qF -- "$w" <<<"$out" || { echo "FAIL: $name: missing $w"; failures=$((failures + 1)); }
  done
  for u in "${unwanted[@]}"; do
    if grep -qF -- "$u" <<<"$out"; then echo "FAIL: $name: unexpected $u"; failures=$((failures + 1)); fi
  done
  rm -rf "$repo"
}

case_ "go change" services/x/main.go "check_file_sizes,check_pr_diff,gazelle,test-services.sh,bazel test" "pnpm,docs-check,generate-sqlc"
case_ "untracked go change" services/new/new.go "bazel test" "pnpm"
case_ "migration" services/tadoku-api/migrations/0001_x.up.sql "generate-sqlc,migrationsafety/cmd -- -skip db-object services,migrationsafety/cmd -- -only db-object services/tadoku-api/migrations/0001_x.up.sql,check_migration_edits" "pnpm"
case_ "down migration" services/tadoku-api/migrations/0001_x.down.sql "check_migration_edits,migrationsafety/cmd -- -only db-object services/tadoku-api/migrations/0001_x.down.sql" "-skip db-object"
DB_OBJECT_APPROVED=true case_ "approved db object" services/tadoku-api/migrations/0001_x.up.sql "-skip db-object" "-only db-object"
case_ "query" services/tadoku-api/sql/logs/logs.sql "generate-sqlc" "migrationsafety"
case_ "openapi fragment" services/tadoku-api/spec/openapi/paths/x.yaml "generate-openapi,pnpm install --frozen-lockfile && pnpm api:check,pnpm install --frozen-lockfile && pnpm --filter api-client" "migrationsafety,check_migration_edits"
case_ "client codegen config" services/tadoku-api/spec/x-client-codegen.yaml "generate-openapi" "migrationsafety"
case_ "called service spec" services/tadoku-email/spec/openapi.yaml "generate-openapi" "generate-sqlc"
case_ "tla model" services/tadoku-api/spec/tla/X.tla "bazel test" "generate-openapi"
case_ "generated openapi client" services/tadoku-api/generated/openapi/x/api.gen.go "generate-openapi" "generate-sqlc"
case_ "pgxcompat sqlc fixture" services/tadoku-api/infra/postgres/testdata/sqlc/queries.sql "generate-sqlc,infra/postgres/internal/pgxcompat" "pnpm"
case_ "hand edit to generated sqlc" services/tadoku-api/generated/sqlc/logs/x.go "generate-sqlc" "pnpm"
case_ "generated pgxcompat" services/tadoku-api/infra/postgres/internal/pgxcompat/queries.sql.go "generate-sqlc" "pnpm"
case_ "sqlc version bump" scripts/generate-sqlc.sh "generate-sqlc" "pnpm"
case_ "non-ASCII docs page" "docs/docs/café.md" "docs-check,pnpm build" "bazel test"
case_ "frontend" frontend/apps/webv3/src/x.tsx "pnpm lint,pnpm build" "bazel test,docs-check"
case_ "docs page" docs/docs/page.md "docs-check,pnpm build" "bazel test,pnpm lint"
case_ "root markdown" AGENTS.md "docs-check" "bazel test,pnpm build"
case_ "only file checks" .github/workflows/x.yaml "check_file_sizes,check_pr_diff" "bazel,docs-check,pnpm"

repo=$(mktemp -d)
mkdir -p "$repo/tools"
cp "$source_dir/check" "$repo/tools/check"
git -C "$repo" init -q
git -C "$repo" add -A
git -C "$repo" -c user.name=t -c user.email=t@example.invalid commit -qm base
echo change >"$repo/AGENTS.md"
if ! out=$(cd "$repo" && tools/check --dry-run 2>&1) || ! grep -q docs-check <<<"$out"; then
  echo "FAIL: default base without an origin remote: $out"
  failures=$((failures + 1))
fi
rm -rf "$repo"

repo=$(mktemp -d)
mkdir -p "$repo/tools" "$repo/services/tadoku-api/migrations"
cp "$source_dir/check" "$repo/tools/check"
echo 'create table a ();' >"$repo/services/tadoku-api/migrations/0001_a.up.sql"
git -C "$repo" init -q
git -C "$repo" add -A
git -C "$repo" -c user.name=t -c user.email=t@example.invalid commit -qm base
git -C "$repo" mv services/tadoku-api/migrations/0001_a.up.sql 0001_a.up.sql
out=$(cd "$repo" && tools/check --dry-run HEAD)
if ! grep -q check_migration_edits <<<"$out" || grep -q 'migrationsafety/cmd' <<<"$out"; then
  echo "FAIL: migration moved out of its directory: want check_migration_edits and no migrationsafety on the old path"
  failures=$((failures + 1))
fi
rm -rf "$repo"

repo=$(mktemp -d)
mkdir -p "$repo/tools" "$repo/services/tadoku-api/migrations"
cp "$source_dir/check" "$repo/tools/check"
git -C "$repo" init -q
git -C "$repo" add -A
git -C "$repo" -c user.name=t -c user.email=t@example.invalid commit -qm base
weird='services/tadoku-api/migrations/0002_a b;touch pwned.up.sql'
touch "$repo/$weird"
line=$(cd "$repo" && tools/check --dry-run HEAD | grep 'migrationsafety/cmd -- -skip db-object')
got=$(cd "$repo" && eval "args=(${line#*-- -skip db-object })" 2>/dev/null && printf '%s|' "${args[@]}") || got=unparsable
if [[ $got != "$weird|" ]]; then
  echo "FAIL: migration path with shell metacharacters is not passed as one argument: $got"
  failures=$((failures + 1))
fi
rm -rf "$repo"

dir=$(mktemp -d)
if (eval "$(sed -n '/^unchanged() {/,/^}/p' "$source_dir/check")"; unchanged false "$dir") >/dev/null 2>&1; then
  echo "FAIL: unchanged passes when the generator fails"
  failures=$((failures + 1))
fi
rm -rf "$dir"
if (eval "$(sed -n '/^unchanged() {/,/^}/p' "$source_dir/check")"; unchanged true /nonexistent/tadoku-generated) >/dev/null 2>&1; then
  echo "FAIL: unchanged passes when a snapshotted path is missing"
  failures=$((failures + 1))
fi

[[ $failures -eq 0 ]] && echo "check: all cases pass"
exit "$failures"
