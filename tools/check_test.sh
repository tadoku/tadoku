#!/usr/bin/env bash
# Runs tools/check in throwaway repositories (dry runs, and real runs against a fake bazel) and asserts which
# checks it selects and what they do. Your DB_OBJECT_APPROVED setting must not change the expectations.
unset DB_OBJECT_APPROVED PR_TITLE PR_BODY PR_COMMITS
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

case_ "go change" services/x/main.go "check_file_sizes,check_pr_diff,gazelle,check_race_tags.sh,test-services.sh,bazel test,tools/review/review.py" "pnpm lint,pnpm build,generate-sqlc,review_test"
case_ "untracked go change" services/new/new.go "bazel test,node k8s/dev/base/e2e/static.cjs" "pnpm lint"
case_ "migration" services/tadoku-api/migrations/0001_x.up.sql "generate-sqlc,migrationsafety/cmd -- -skip db-object,migrationsafety/cmd -- -only db-object,check_migration_edits" "pnpm lint"
DB_OBJECT_APPROVED=true case_ "approved db object" services/tadoku-api/migrations/0001_x.up.sql "-skip db-object" "-only db-object"
case_ "down migration" services/tadoku-api/migrations/0001_x.down.sql "check_migration_edits,-only db-object" "pnpm lint"
case_ "query" services/tadoku-api/sql/logs/logs.sql "generate-sqlc,sqlstyle" "pnpm lint,pnpm typecheck"
case_ "dev seed" .dev/seed.sql "sqlstyle,bazel test" "generate-sqlc,pnpm lint"
case_ "openapi fragment" services/tadoku-api/spec/openapi/paths/x.yaml "generate-openapi,api:check,api-client" "generate-sqlc"
case_ "frontend" frontend/apps/webv3/src/x.tsx "pnpm --filter paper-ui build,pnpm lint:ci,pnpm --filter './apps/*' build,pnpm --filter authv2 --filter webv3 --filter api-client --filter paper-ui --filter paper-styleguide typecheck,pnpm lint:types,pnpm check:paper-boundaries,node scripts/check-config.mjs,admin-server-functions.test.mjs" "bazel test,pnpm build,pnpm lint &&,pnpm -r,pnpm check:lint,paper-styleguide test,examples:check,pack:check"
case_ "Paper component" frontend/packages/paper-ui/src/x.tsx "pnpm check:lint:rules,pnpm --filter paper-ui --filter paper-styleguide test,examples:check,consumer:typecheck,pack:check" "bazel test"
case_ "Paper styleguide" frontend/apps/paper-styleguide/src/x.tsx "pnpm --filter paper-ui --filter paper-styleguide test,pack:check" "pnpm check:lint"
case_ "linter rule" frontend/packages/lint/index.mjs "pnpm check:lint:rules" "paper-styleguide test,pack:check"
case_ "linter configuration" frontend/.oxlintrc.types.json "pnpm check:lint:rules,paper-styleguide test" "bazel test"
case_ "frontend lockfile" frontend/pnpm-lock.yaml "pnpm check:lint:rules,paper-styleguide test" "bazel test"
case_ "bundled spec" services/tadoku-api/spec/openapi.yaml "generate-openapi,api:check,api-client check:generated" "generate-sqlc"
case_ "generated server" services/tadoku-api/generated/openapi/api.gen.go "generate-openapi" "generate-sqlc"
case_ "generated queries" services/tadoku-api/generated/sqlc/logs/query.sql.go "generate-sqlc" "pnpm lint,pnpm typecheck"
case_ "pgxcompat output" services/tadoku-api/infra/postgres/internal/pgxcompat/db.go "generate-sqlc" "pnpm lint,pnpm typecheck"
case_ "api-client lockfile" frontend/pnpm-lock.yaml "check:generated" "generate-openapi"
case_ "perf lab" tools/perf/lab/quiet.mjs "verdict.test.mjs,check_parity_test,check_http_error_mapping,tools/review/review.py" "bazel test,gazelle,generate-openapi,test-services.sh"
case_ "perf build rule" tools/perf/BUILD.bazel "bazel test,generate-openapi" "pnpm lint"
case_ "other tooling" tools/performance/quiet.mjs "bazel test,generate-openapi" "pnpm lint"
case_ "bazelrc" .bazelrc "bazel test" "pnpm lint"
case_ "non-markdown file" frontend/apps/webv3/public/logo.svg "docs-check" "bazel test"
case_ "HTTP golden" services/tadoku-api/e2e/testdata/Logs/a/golden.http "api-client check:generated" "pnpm lint,pnpm typecheck"
case_ "api-client generator config" frontend/packages/api-client/openapi-ts.config.mjs "check:generated" "generate-openapi"
case_ "docs page" docs/docs/page.md "docs-check,pnpm build,pnpm typecheck,pnpm api:check &&" "bazel test,pnpm lint"
case_ "server codegen config" services/tadoku-api/spec/server-codegen.yaml "generate-openapi" "generate-sqlc"
case_ "openapi generator" scripts/generate-openapi.sh "generate-openapi" "generate-sqlc"
case_ "oapi-codegen tool" tools/oapi-codegen/go.mod "generate-openapi" "generate-sqlc"
case_ "sqlc test queries" services/tadoku-api/infra/postgres/testdata/sqlc/queries.sql "generate-sqlc,internal/pgxcompat" "pnpm lint,pnpm typecheck"
case_ "sqlc generator" scripts/generate-sqlc.sh "generate-sqlc" "generate-openapi"
case_ "called service spec" services/tadoku-email/spec/openapi.yaml "generate-openapi" "generate-sqlc"
case_ "tla model" services/tadoku-api/spec/tla/X.tla "bazel test" "generate-sqlc"
case_ "non-ASCII docs page" "docs/docs/café.md" "docs-check,pnpm build" "bazel test"
case_ "root markdown" AGENTS.md "docs-check" "bazel test,pnpm build"
case_ "development base" k8s/dev/base/e2e/static.cjs "pnpm install --frozen-lockfile --ignore-scripts,node k8s/dev/base/e2e/static.cjs" "bazel test,pnpm lint"
case_ "any file feeds dev base static" scripts/x.txt "node k8s/dev/base/e2e/static.cjs" ""
case_ "race workflow" .github/workflows/race-bazel.yaml "--@rules_go//go/config:race,test-services.sh" "pnpm lint"
case_ "config contract input" frontend/apps/webv3/src/lib/urls.server.ts "configcontract/self_check" "bazel test"
case_ "workflow" .github/workflows/x.yaml "check_file_sizes,check_pr_diff,check_parity_test,configcontract/check,check_dev_cli_version.sh,commands.test.mjs,review_test" "bazel,pnpm lint"
case_ "query change" services/tadoku-api/sql/logs/x.sql "check_migrations_deployed.sh" "scripts/ops,check_migrations_deployed_test"
case_ "api change outside queries" services/tadoku-api/app/x.go "bazel test" "check_migrations_deployed.sh"
case_ "migration check script" tools/ci/image_migrations.sh "check_migration_edits_test.sh,check_migrations_deployed_test.sh,scripts/ops/check.sh" "check_migrations_deployed.sh"
case_ "ops script" scripts/ops/migration-incident "scripts/ops/check.sh" "bazel test,check_migrations_deployed"
case_ "dev script" scripts/dev/branch-db "scripts/dev/*_test.sh" "scripts/ops/check.sh,bazel test"
case_ "pr-branch workflow" .github/workflows/pr-branch.yaml "pr_branch_authorize_test.sh" "scripts/ops/check.sh"
case_ "generated API docs page" docs/docs/api/immersion/x.api.mdx "pnpm install --frozen-lockfile && pnpm api:check" "migrationsafety"
case_ "generated api-client" frontend/packages/api-client/src/generated/sdk.gen.ts "pnpm --filter api-client check:generated" "migrationsafety"
case_ "flag contract" feature-flags.contract.json "generate-feature-flags.py --check,generate-feature-flags_test,bazel test" "pnpm lint"
case_ "flipt features" k8s/dev/base/flipt/features.yaml "bazel test" "pnpm lint"
case_ "dev service manifest" k8s/dev/base/services/tadoku-api.yaml "bazel test" "pnpm lint"
case_ "generated flag registry" services/tadoku-api/internal/featureflags/registry.go "generate-feature-flags.py --check" "pnpm lint"
case_ "race tag check" tools/ci/check_race_tags.sh "check_race_tags_test.sh" "pnpm lint"
case_ "dev-cli version check" tools/ci/check_dev_cli_version.sh "check_dev_cli_version_test.sh" "pnpm lint"
case_ "workflow policy" .github/workflows/x.yaml "actionlint.sh,workflowpolicy_prbranch.test.mjs,node tools/ci/workflowpolicy.mjs" "bazel,pnpm lint"
case_ "actionlint config" .github/actionlint.yaml "actionlint.sh,node tools/ci/workflowpolicy.mjs" "bazel"
case_ "workflow policy rules" tools/ci/workflowpolicy.mjs "actionlint.sh,workflowpolicy.test.mjs" "pnpm lint"
case_ "release gate script" scripts/webv3-release-gate.sh "scripts/ops/check.sh,workflowpolicy.mjs" "bazel test"
case_ "release gate checks" scripts/webv3-release-gate-checks.sh "scripts/ops/check.sh,workflowpolicy.mjs" "bazel test"
case_ "release gate weights" frontend/apps/webv3/e2e/release-gate-weights.json "scripts/ops/check.sh" "bazel test"
case_ "frontend file skips workflow policy" frontend/apps/webv3/src/x.tsx "pnpm lint" "actionlint.sh,workflowpolicy"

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
mkdir -p "$repo/tools/perf"
echo change >"$repo/tools/perf/x.mjs"
out=$(cd "$repo" && tools/check --dry-run --all HEAD)
grep -q 'bazel test' <<<"$out" || { echo "FAIL: --all skips Bazel with a perf change"; failures=$((failures + 1)); }
echo change >"$repo/tools/x.go"
out=$(cd "$repo" && tools/check --dry-run HEAD)
grep -q 'bazel test' <<<"$out" || { echo "FAIL: perf change hides Go change"; failures=$((failures + 1)); }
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

case_ "quoted frontend path" "$(printf 'frontend/apps/webv3/src/a"b\tc.tsx')" "pnpm lint" "bazel test"

repo=$(mktemp -d)
mkdir -p "$repo/tools"
cp "$source_dir/check" "$repo/tools/check"
git -C "$repo" init -q
git -C "$repo" add -A
git -C "$repo" -c user.name=t -c user.email=t@example.invalid commit -qm base
out=$(cd "$repo" && tools/check --dry-run --all HEAD)
rm -rf "$repo"
for w in "bazel test" "pnpm lint" "generate-sqlc" "generate-openapi" "api-client check:generated" "pnpm build" \
  "check_bazel_wrapper" "check_pr_body_test" "migrationsafety/cmd" "scripts/ops/check.sh --all"; do
  grep -qF -- "$w" <<<"$out" || { echo "FAIL: --all with no changes: missing $w"; failures=$((failures + 1)); }
done

# Runs tools/check for real with a fake bazel that logs its arguments, one per line and then END, to bazel.log.
fake_run() {
  local repo=$1 drift=$2
  mkdir -p "$repo/bin"
  cat >"$repo/bin/bazel" <<'FAKE'
#!/usr/bin/env bash
printf '%s\n' "$@" END >>bazel.log
[[ "$1 $2" == "run //:gazelle" && -n $GAZELLE_DRIFT ]] && echo '# drift' >>services/BUILD.bazel
exit 0
FAKE
  chmod +x "$repo/bin/bazel"
  (cd "$repo" && GAZELLE_DRIFT=$drift PATH="$repo/bin:$PATH" TADOKU_TEST_POSTGRES_URL=x tools/check HEAD 2>&1) || true
}

repo=$(mktemp -d)
mkdir -p "$repo/tools/ci" "$repo/services/tadoku-api/migrations"
cp "$source_dir/check" "$repo/tools/check"
touch "$repo/tools/ci/dev_image_targets"
echo 'create table a ();' >"$repo/services/tadoku-api/migrations/0001_a.up.sql"
echo '# services' >"$repo/services/BUILD.bazel"
printf 'bin/\nbazel.log\n' >"$repo/.gitignore"
git -C "$repo" init -q
git -C "$repo" add -A
git -C "$repo" -c user.name=t -c user.email=t@example.invalid commit -qm base
git -C "$repo" mv services/tadoku-api/migrations/0001_a.up.sql 0001_a.up.sql
weird=$(printf 'services/tadoku-api/migrations/0002_a b;touch pwned"\\\t.up.sql')
touch "$repo/$weird" "$repo/services/tadoku-api/migrations/0002_a.down.sql"
out=$(fake_run "$repo" '')
# Each migrationsafety run's arguments after "--", joined by "|", one run per line.
got=$(awk '$0 == "//tools/ci/migrationsafety/cmd" { on = 1; line = ""; next }
  on && $0 == "END" { print line; on = 0; next } on && $0 != "--" { line = line $0 "|" }' "$repo/bazel.log")
want="-only|db-object|$weird|services/tadoku-api/migrations/0002_a.down.sql|"$'\n'"-skip|db-object|$weird|"
if [[ $got != "$want" ]]; then
  echo "FAIL: migrationsafety must check the added up migration and run db-object on every added migration, got: $got"
  failures=$((failures + 1))
fi
if grep -q 'FAILED:.*gazelle' <<<"$out"; then
  echo "FAIL: gazelle without drift failed tools/check: $out"
  failures=$((failures + 1))
fi
if ! sed -n '/^test$/,/^END$/p' "$repo/bazel.log" | grep -qx -- --nobuild_tests_only; then
  echo "FAIL: bazel test must build non-test targets (--nobuild_tests_only), as build-bazel.yaml does"
  failures=$((failures + 1))
fi
git -C "$repo" checkout -q -- services/BUILD.bazel
rm "$repo/bazel.log"
out=$(fake_run "$repo" 1)
if ! grep -q 'FAILED:.*gazelle' <<<"$out"; then
  echo "FAIL: gazelle changing a BUILD file did not fail tools/check"
  failures=$((failures + 1))
fi
if grep -q '^+ tools/review/review.py' <<<"$out"; then
  echo "FAIL: the model review ran although an earlier check failed"
  failures=$((failures + 1))
fi
rm -rf "$repo"

# Runs tools/check in a repository with the change in setup, with a bash that skips every check but the body check.
body_case() {
  local want=$1 message=$2 name=$3 setup=$4 title=${5-} body=${6-}
  local repo out got=pass before
  repo=$(mktemp -d)
  mkdir -p "$repo/bin" "$repo/tools/ci" "$repo/tools/review" "$repo/docs/docs" "$repo/services/tadoku-api/app"
  cp "$source_dir/check" "$repo/tools/check"
  cp "$source_dir/ci/check_pr_body.py" "$repo/tools/ci/"
  echo '- api1-1: rule' >"$repo/tools/review/rules.md"
  cat >"$repo/bin/bash" <<FAKE
#!$BASH
[[ \$1 != -c || \$2 == *check_pr_body.py* ]] || exit 0
exec "$BASH" "\$@"
FAKE
  chmod +x "$repo/bin/bash"
  echo bin/ >"$repo/.gitignore"
  git -C "$repo" init -q
  git -C "$repo" add -A
  git -C "$repo" -c user.name=t -c user.email=t@example.invalid commit -qm base
  git -C "$repo" branch base
  (cd "$repo" && eval "$setup")
  before=$(git -C "$repo" status --porcelain)
  out=$(cd "$repo" && PATH="$repo/bin:$PATH" TADOKU_TEST_POSTGRES_URL=x PR_TITLE=$title PR_BODY=${body//SHA/$(git -C "$repo" rev-parse HEAD)} \
    tools/check base 2>&1) || got=fail
  if [[ $got != "$want" || $out != *"$message"* || $out != *'+ tools/review/review.py'* ||
    $(git -C "$repo" status --porcelain) != "$before" ]]; then
    echo "FAIL: pull request body: $name: got $got, want $want with '$message': $out"
    failures=$((failures + 1))
  fi
  rm -rf "$repo"
}
save='git add -A && git -c user.name=t -c user.email=t@example.invalid commit -qm x'
proof=$'What it does.\n\n## Verification\n\n- `SHA`: `bazel test //...` passed.'
body_case pass "" "no body, no body check" "echo x >docs/docs/a.md; $save"
body_case pass "" "a valid description without the stamp" "echo x >services/tadoku-api/app/a.go; $save" "fix(tadoku-api): x" "$proof"
body_case fail "type(scope): subject" "an invalid title" "echo x >docs/docs/a.md; $save" "docs: x" "What it does."
body_case fail "type(scope): subject" "an invalid title without a body" "echo x >docs/docs/a.md; $save" "docs: x"
body_case fail '"## Verification" section' "a committed change without its evidence" "echo x >services/tadoku-api/app/a.go; $save" \
  "fix(tadoku-api): x" "What it does."
body_case fail '"## Verification" section' "an untracked change without its evidence" \
  "git config status.showUntrackedFiles no; echo x >services/tadoku-api/app/a.go" \
  "fix(tadoku-api): x" "What it does."
body_case fail "changed after the tested commit" "a tested commit older than an uncommitted change" \
  "echo x >services/tadoku-api/app/a.go; $save; echo y >services/tadoku-api/app/a.go" "fix(tadoku-api): x" "$proof"

unchanged_case() {
  local want=$1 name=$2 setup=$3 generator=$4 paths=${5:-gen}
  local repo got=pass
  repo=$(mktemp -d)
  git -C "$repo" init -q
  mkdir -p "$repo/gen" "$repo/src"
  echo old >"$repo/gen/out.txt"
  echo x >"$repo/src/in.txt"
  git -C "$repo" add -A
  git -C "$repo" -c user.name=t -c user.email=t@example.invalid commit -qm base
  (cd "$repo" && eval "$setup" && eval "$(sed -n '/^unchanged() {/,/^}/p' "$source_dir/check")" &&
    unchanged "$generator" "$paths") >/dev/null 2>&1 || got=fail
  if [[ $got != "$want" ]]; then
    echo "FAIL: unchanged: $name: got $got, want $want"
    failures=$((failures + 1))
  fi
  rm -rf "$repo"
}

unchanged_case pass "generator reproduces the checkout" : true
unchanged_case fail "generator rewrites a tracked file" : "echo new >gen/out.txt"
unchanged_case fail "generator adds an untracked file" : "echo new >gen/extra.txt"
unchanged_case fail "generator deletes a file" : "rm gen/out.txt"
unchanged_case pass "already regenerated, not yet committed" "echo new >gen/out.txt; echo n >gen/extra.txt" \
  "echo new >gen/out.txt; echo n >gen/extra.txt"
unchanged_case pass "changes outside the pathspecs" : "echo y >src/in.txt"
unchanged_case fail "generator fails" : false
unchanged_case fail "pathspec matches nothing" : true missing
unchanged_case fail "glob pathspec across directories" : "echo new >gen/out.txt" "*out.txt"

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
