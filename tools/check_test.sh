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

case_ "go change" services/x/main.go "check_file_sizes,check_pr_diff,gazelle,test-services.sh,bazel test" "pnpm,docs-check,generate-sqlc"
case_ "untracked go change" services/new/new.go "bazel test" "pnpm"
case_ "migration" services/tadoku-api/migrations/0001_x.up.sql "generate-sqlc,migrationsafety/cmd" "pnpm"
case_ "query" services/tadoku-api/sql/logs/logs.sql "generate-sqlc" "migrationsafety"
case_ "openapi fragment" services/tadoku-api/spec/openapi/paths/x.yaml "generate-openapi,api:check,api-client" "migrationsafety"
case_ "frontend" frontend/apps/webv3/src/x.tsx "pnpm lint,pnpm build,pnpm -r --if-present typecheck" "bazel test,docs-check"
case_ "api-client generator config" frontend/packages/api-client/openapi-ts.config.mjs "check:generated" "generate-openapi"
case_ "docs page" docs/docs/page.md "docs-check,pnpm build,pnpm typecheck" "bazel test,pnpm lint"
case_ "root markdown" AGENTS.md "docs-check" "bazel test,pnpm build"
case_ "workflow" .github/workflows/x.yaml "check_file_sizes,check_pr_diff,check_parity_test,configcontract/check" "bazel,docs-check,pnpm"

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

if ! "$source_dir/check" --help | grep -q '^Usage: tools/check'; then
  echo "FAIL: --help prints no usage"
  failures=$((failures + 1))
fi

[[ $failures -eq 0 ]] && echo "check: all cases pass"
exit "$failures"
