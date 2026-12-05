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
  out=$(cd "$repo" && TADOKU_TEST_POSTGRES_URL= tools/check --dry-run HEAD)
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

case_ "go change" services/x/main.go "check_file_sizes,check_pr_diff,gazelle,test-services.sh,bazel test" "pnpm,generate-sqlc"
case_ "untracked go change" services/new/new.go "bazel test" "pnpm"
case_ "migration" services/tadoku-api/migrations/0001_x.up.sql "generate-sqlc,migrationsafety/cmd" "pnpm"
case_ "query" services/tadoku-api/sql/logs/logs.sql "generate-sqlc" "pnpm lint,pnpm typecheck"
case_ "openapi fragment" services/tadoku-api/spec/openapi/paths/x.yaml "generate-openapi,api:check,api-client" "generate-sqlc"
case_ "frontend" frontend/apps/webv3/src/x.tsx "pnpm lint,pnpm build,pnpm --filter authv2 --filter webv3 --filter api-client --filter paper-ui --filter paper-styleguide typecheck,pnpm --filter paper-ui --filter paper-styleguide test" "bazel test,pnpm -r"
case_ "bundled spec" services/tadoku-api/spec/openapi.yaml "generate-openapi,api:check,api-client check:generated" "generate-sqlc"
case_ "generated server" services/tadoku-api/generated/openapi/api.gen.go "generate-openapi" "generate-sqlc"
case_ "generated queries" services/tadoku-api/generated/sqlc/logs/query.sql.go "generate-sqlc" "pnpm lint,pnpm typecheck"
case_ "pgxcompat output" services/tadoku-api/infra/postgres/internal/pgxcompat/db.go "generate-sqlc" "pnpm lint,pnpm typecheck"
case_ "api-client lockfile" frontend/pnpm-lock.yaml "check:generated" "generate-openapi"
case_ "bazelrc" .bazelrc "bazel test" "pnpm"
case_ "non-markdown file" frontend/apps/webv3/public/logo.svg "docs-check" "bazel test"
case_ "HTTP golden" services/tadoku-api/e2e/testdata/Logs/a/golden.http "api-client check:generated" "pnpm lint,pnpm typecheck"
case_ "api-client generator config" frontend/packages/api-client/openapi-ts.config.mjs "check:generated" "generate-openapi"
case_ "docs page" docs/docs/page.md "docs-check,pnpm build,pnpm typecheck,pnpm api:check &&" "bazel test,pnpm lint"
case_ "server codegen config" services/tadoku-api/spec/server-codegen.yaml "generate-openapi" "generate-sqlc"
case_ "openapi generator" scripts/generate-openapi.sh "generate-openapi" "generate-sqlc"
case_ "oapi-codegen tool" tools/oapi-codegen/go.mod "generate-openapi" "generate-sqlc"
case_ "sqlc test queries" services/tadoku-api/infra/postgres/testdata/sqlc/queries.sql "generate-sqlc,internal/pgxcompat" "pnpm lint,pnpm typecheck"
case_ "sqlc generator" scripts/generate-sqlc.sh "generate-sqlc" "generate-openapi"
case_ "root markdown" AGENTS.md "docs-check" "bazel test,pnpm build"
case_ "workflow" .github/workflows/x.yaml "check_file_sizes,check_pr_diff,check_parity_test,configcontract/check" "bazel,pnpm"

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
mkdir -p "$repo/tools" "$repo/docs/docs" "$repo/services/tadoku-api/spec/openapi"
cp "$source_dir/check" "$repo/tools/check"
git -C "$repo" init -q
git -C "$repo" add -A
git -C "$repo" -c user.name=t -c user.email=t@example.invalid commit -qm base
echo change >"$repo/docs/docs/page.md"
echo change >"$repo/services/tadoku-api/spec/openapi/root.yaml"
out=$(cd "$repo" && TADOKU_TEST_POSTGRES_URL= tools/check --dry-run HEAD)
generate=$(grep -n generate-openapi <<<"$out" | cut -d: -f1)
docs=$(grep -n 'pnpm api:check &&' <<<"$out" | cut -d: -f1)
if [[ -z $generate || -z $docs || $generate -gt $docs ]]; then
  echo "FAIL: docs and contract change: the docs reference must build from the regenerated bundle"
  failures=$((failures + 1))
fi
rm -rf "$repo"

if (cd "$source_dir" && ./check --dry-run no-such-base >/dev/null 2>&1); then
  echo "FAIL: an unknown base was accepted"
  failures=$((failures + 1))
fi

if "$source_dir/check" --dry-run HEAD extra >/dev/null 2>&1; then
  echo "FAIL: a second base argument was accepted"
  failures=$((failures + 1))
fi
if ! (cd "$source_dir/.." && "$source_dir/check" HEAD --dry-run | grep '^+ tools/ci/check_file_sizes.sh' >/dev/null); then
  echo "FAIL: an option after the base was not applied"
  failures=$((failures + 1))
fi

if ! "$source_dir/check" --help | grep -q '^Usage: tools/check'; then
  echo "FAIL: --help prints no usage"
  failures=$((failures + 1))
fi

[[ $failures -eq 0 ]] && echo "check: all cases pass"
exit "$failures"
