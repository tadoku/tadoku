"""Every `run:` step of a workflow with a pull_request trigger, for tools/check_parity_test.py.

Keys are "<workflow> <job>: <step> @<hash>", where <step> is the step's name or, without one, the first line of its
script, and <hash> starts the SHA-256 of its script, so editing a step's script makes you classify it again. Each
value is either "ci-only: <why it cannot run locally>" or a list of commands. A command "X" must appear in the
step's script and in `tools/check --dry-run --all`; "X => Y" means the step runs X and tools/check runs Y.
"""

STEPS = {
    "build-bazel.yaml build: Configure private Bazel cache and resource budget @90d5a12a": "ci-only: runner cache configuration",
    "build-bazel.yaml build: Verify frozen Bazel dependencies @3c1f9f7e": ["bazel mod deps --lockfile_mode=error"],
    "build-bazel.yaml build: Check changed forward migrations for risky SQL @7cf2f20d": [
        "//tools/ci/migrationsafety/cmd -- -skip db-object"],
    "build-bazel.yaml build: Check SQL style, table owners and owners.yaml only shrinking @dbbf3483": [
        "//tools/ci/sqlstyle -- -base"],
    "build-bazel.yaml build: Verify Tadoku API Go library visibility @767d7e7d": ["./scripts/check-tadoku-api-visibility.sh"],
    "build-bazel.yaml build: Verify Tadoku API provider dependencies @4b5f8a44": ["./tools/ci/check_tadoku_api_provider_deps.sh"],
    "build-bazel.yaml build: Expose Bazel Go SDK for OpenAPI formatting @efd7a1a1": "ci-only: puts Bazel's Go on the runner's PATH",
    "build-bazel.yaml build: Require a tidy go.mod, direct dependencies in its first require block @f00d3a15": [
        "go mod tidy -diff => @rules_go//go -- mod tidy -diff"],
    "build-bazel.yaml build: Verify Tadoku API OpenAPI generation @6b345394": ["./scripts/generate-openapi.sh"],
    "build-bazel.yaml build: Check image aggregates cover all production image targets @e37912e5": [
        "tools/ci/check_image_targets.sh"],
    "build-bazel.yaml build: Disable PostgreSQL durability @13459fc8": "ci-only: tools/test-services.sh starts it that way",
    "build-bazel.yaml build: Build and run tests @82b4b1fd": ["tools/ci/dev_image_targets", "bazel test", "--nobuild_tests_only"],
    "build-bazel.yaml build: Summarize failed tests @78d64082": "ci-only: writes the job summary",
    "build-bazel.yaml build: Show PgBouncer regression evidence @2a796c2b": "ci-only: prints a test log",
    "build-bazel.yaml build: Record test resource evidence @03a2356b": "ci-only: records runner resource use",
    "build-bazel.yaml build: Print release image digests @853484d4": "ci-only: release image builds pull base images",
    "build-bazel.yaml build: Load backend images for scanning @fe6e7a65": "ci-only: not on pull requests",
    "build-bazel.yaml build: Scan backend images @93f2cc67": "ci-only: not on pull requests",
    "build-bazel.yaml build: Publish validated images @06f62159": "ci-only: main only",
    "build-bazel.yaml dev-images: Configure private Bazel cache @32a3dadd": "ci-only: runner cache configuration",
    "build-bazel.yaml dev-images: Build development images @b481cc52": "ci-only: image builds pull base images",
    "build-bazel.yaml migration-safety-override: Record the approval @21293b4e": "ci-only: approval gate",
    "build-bazel.yaml migration-safety: Require clean migrations or an approved override @9574665d": "ci-only: approval gate",
    "build-frontend-authv2.yaml check: pnpm install --frozen-lockfile --filter frontend --filter authv2... @cb9530cd": [
        "pnpm install --frozen-lockfile"],
    "build-frontend-authv2.yaml check: pnpm check:paper-boundaries @b1763d09": ["pnpm check:paper-boundaries"],
    "build-frontend-authv2.yaml check: pnpm --filter paper-ui build @21db411c": ["pnpm --filter paper-ui build => pnpm build"],
    "build-frontend-authv2.yaml check: pnpm --filter authv2 typecheck && pnpm --filter authv2 lint @2021b683": [
        "pnpm --filter authv2 typecheck => pnpm --filter authv2 --filter webv3 --filter api-client --filter paper-ui --filter paper-styleguide typecheck", "pnpm --filter authv2 lint => pnpm lint"],
    "build-frontend-authv2.yaml check: docker build --platform linux/amd64 -f apps/authv2/Dockerfile -t authv2:ci . @7c59717a":
        "ci-only: image build",
    "build-frontend-authv2.yaml publish: Publish image tags @56816327": "ci-only: main only",
    "build-frontend-paper-styleguide.yaml boundaries: pnpm check:paper-boundaries @b1763d09": ["pnpm check:paper-boundaries"],
    "build-frontend-paper-styleguide.yaml boundaries: node --test scripts/check-paper-boundaries.test.mjs @2b976e7c": [
        "node --test scripts/check-paper-boundaries.test.mjs"],
    "build-frontend-paper-styleguide.yaml quality: pnpm install --frozen-lockfile @f733afb2": ["pnpm install --frozen-lockfile"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-ui lint @bd571413": ["pnpm --filter paper-ui lint => pnpm lint"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-ui typecheck @a3fa057e": [
        "pnpm --filter paper-ui typecheck => pnpm --filter authv2 --filter webv3 --filter api-client --filter paper-ui --filter paper-styleguide typecheck"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-ui test @2471045a": [
        "pnpm --filter paper-ui test => pnpm --filter paper-ui --filter paper-styleguide test"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-ui build @21db411c": ["pnpm --filter paper-ui build => pnpm build"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-ui examples:check @5467e93a": [
        "pnpm --filter paper-ui examples:check"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-ui consumer:typecheck @d1f712d8": [
        "pnpm --filter paper-ui consumer:typecheck"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-ui pack:check @08d60341": ["pnpm --filter paper-ui pack:check"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-styleguide lint @fddea5f2": [
        "pnpm --filter paper-styleguide lint => pnpm lint"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-styleguide typecheck @f08b3ea7": [
        "pnpm --filter paper-styleguide typecheck => pnpm --filter authv2 --filter webv3 --filter api-client --filter paper-ui --filter paper-styleguide typecheck"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-styleguide test @630354a0": [
        "pnpm --filter paper-styleguide test => pnpm --filter paper-ui --filter paper-styleguide test"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-styleguide build @d12d9d1e": [
        "pnpm --filter paper-styleguide build => pnpm build"],
    "build-frontend-paper-styleguide.yaml static-image: Build production image @dbcb91e7": "ci-only: image build",
    "build-frontend-paper-styleguide.yaml static-image: Smoke production image @bff45deb": "ci-only: image build",
    "build-frontend-paper-styleguide.yaml publish: Record release identity @982e999f": "ci-only: main only",
    "build-frontend-webv3.yaml check: pnpm install --frozen-lockfile --filter frontend --filter webv3... @46f9bebb": [
        "pnpm install --frozen-lockfile"],
    "build-frontend-webv3.yaml check: pnpm check:paper-boundaries @b1763d09": ["pnpm check:paper-boundaries"],
    "build-frontend-webv3.yaml check: Keep server configuration out of the browser bundle @56e6f8e0": [
        "node --test scripts/check-client-bundle.test.mjs",
        "check-client-bundle.mjs /app/public => node scripts/check-client-bundle.mjs apps/webv3/.output/public"],
    "build-frontend-authv2.yaml check: Keep server configuration out of the browser bundle @fd1a4f77": [
        "node --test scripts/check-client-bundle.test.mjs",
        "check-client-bundle.mjs /app/public => apps/authv2/.output/public"],
    "build-frontend-webv3.yaml check: pnpm --filter paper-ui build @21db411c": ["pnpm --filter paper-ui build => pnpm build"],
    "build-frontend-webv3.yaml check: pnpm --filter webv3 typecheck && pnpm --filter webv3 lint @1d4326c7": [
        "pnpm --filter webv3 typecheck => pnpm --filter authv2 --filter webv3 --filter api-client --filter paper-ui --filter paper-styleguide typecheck", "pnpm --filter webv3 lint => pnpm lint"],
    "build-frontend-webv3.yaml check: pnpm --filter webv3 exec playwright install --with-deps chromium webkit @18d7f0bc":
        "ci-only: browsers for the image smoke",
    "build-frontend-webv3.yaml check: docker build --platform linux/amd64 -f apps/webv3/Dockerfile -t webv3:ci . @7604babe":
        "ci-only: image build",
    "build-frontend-webv3.yaml check: node scripts/smoke-webv3-image.mjs webv3:ci @a9da6489": "ci-only: image build",
    "build-frontend-webv3.yaml check: node scripts/smoke-webv3-heap.mjs webv3:ci @210ec60d": "ci-only: image build",
    "build-frontend-webv3.yaml publish: Resolve the published image @2d646e34": "ci-only: main only",
    "build-frontend-webv3.yaml publish: Record the candidate @e8789e4e": "ci-only: main only",
    "build-frontend-webv3.yaml gate: Require the gate's configuration @b6805467": "ci-only: main only",
    "build-frontend-webv3.yaml gate: Name the gate's branch @d293361b": "ci-only: main only",
    "build-frontend-webv3.yaml gate: pnpm install --frozen-lockfile --filter frontend --filter webv3... @46f9bebb": "ci-only: main only",
    "build-frontend-webv3.yaml gate: pnpm --filter paper-ui build @21db411c": "ci-only: main only",
    "build-frontend-webv3.yaml gate: pnpm --filter webv3 exec playwright install chromium webkit @7e0b0fe9": "ci-only: main only",
    "build-frontend-webv3.yaml gate: Deploy the gate's branch once the development base runs the candidate @d629326a":
        "ci-only: main only",
    "build-frontend-webv3.yaml gate: Run the suite against the candidate @54ed27ad": "ci-only: main only",
    "build-frontend-webv3.yaml gate: Check that the development base served the candidate throughout @9c6d8241": "ci-only: main only",
    "build-frontend-webv3.yaml gate: Tear the gate's branch down @3fdf6f59": "ci-only: main only",
    "build-frontend-webv3.yaml promote: Decide @fb6a6448": "ci-only: main only",
    "build-frontend-webv3.yaml promote: Tag the tested digest prod @f7dc04e9": "ci-only: main only",
    "build-frontend-webv3.yaml promote: Check that prod names the tested digest @91431e10": "ci-only: main only",
    "deploy-docs.yaml build: Install dependencies @f733afb2": ["pnpm install --frozen-lockfile"],
    "deploy-docs.yaml build: Verify generated API reference @81050423": ["pnpm api:check"],
    "deploy-docs.yaml build: Typecheck @1b65adab": ["pnpm typecheck"],
    "deploy-docs.yaml build: Build @702e948d": ["pnpm build"],
    "deploy-docs.yaml build: Verify public API publication boundary @fbc05804": [
        "pnpm api:check-build", "internal-api|/internal/v1/|authz-api:8080|profile-api:8080"],
    "race-bazel.yaml race: Configure private Bazel cache and resource budget @6f0a4fb0": "ci-only: runner cache configuration",
    "verify-file-sizes.yaml verify: Smoke-test the commands whose help replaced documentation @748b359e": [
        "node --test tools/ci/commands.test.mjs"],
    "verify-config-contract.yaml verify: Reject flag registries that differ from feature-flags.contract.json @18cd057a": [
        "python3 scripts/generate-feature-flags.py --check"],
    "verify-config-contract.yaml verify: Prove the flag registry check catches stale output @e08e68f0": [
        "scripts/generate-feature-flags_test.sh"],
    "build-bazel.yaml build: Require the race tag on concurrent Tadoku API packages @301f5927": ["tools/ci/check_race_tags.sh"],
    "build-bazel.yaml build: Record queue, setup and total time @a5b1e0fc": "ci-only: records runner timing",
    "verify-file-sizes.yaml verify: Reject tokens signed with keys other than fixture keys @1937b8b6": [
        "tools/ci/check_fixture_tokens_test.py", "tools/ci/check_fixture_tokens.py"],
    "verify-file-sizes.yaml verify: Reject breaking API contract changes @9f2f1dca": [
        "tools/ci/check_api_compat_test.sh", "tools/ci/check_api_compat.sh"],
    "verify-file-sizes.yaml verify: Keep the dev-cli version only in .dev/dev-cli-version @d306114d": [
        "tools/ci/check_dev_cli_version_test.sh", "tools/ci/check_dev_cli_version.sh"],
    "build-frontend-webv3.yaml gate: Install dev-cli @4955f5e1": "ci-only: main only",
    "build-frontend-webv3.yaml gate: Require that the runner trusts the Lab CA @7325f11a": "ci-only: main only",
    "race-bazel.yaml race: Race-test Tadoku API and helpers @39d3b01e": ["--@rules_go//go/config:race"],
    "race-bazel.yaml race: Show PgBouncer regression evidence @2a796c2b": "ci-only: prints a test log",
    "race-bazel.yaml race: Summarize failed tests @78d64082": "ci-only: writes the job summary",
    "race-bazel.yaml alert: Send Notify alert @57175191": "ci-only: not on pull requests",
    "verify-bazel-wrapper.yaml verify: Ensure wrapper verification tools @c0bf2722": "ci-only: installs fuser on the runner",
    "verify-bazel-wrapper.yaml verify: Verify the wrapper refuses remote test services and secret flags @7018b48d": ["tools/bazel_test.sh"],
    "verify-bazel-wrapper.yaml verify: Verify safe Bazel execution @71425ea4": ["tools/ci/check_bazel_wrapper.py"],
    "verify-bazel-wrapper.yaml verify: Verify image publication authentication @8dd0f429": ["tools/ci/check_bazel_publish.py"],
    "verify-config-contract.yaml verify: Prove the checker catches a renamed or removed item @dcf0a904": [
        "python3 tools/ci/configcontract/self_check.py"],
    "verify-config-contract.yaml verify: Reject removed or renamed production config items @d0b9b2f1": [
        "python3 tools/ci/configcontract/check.py"],
    "verify-dev-base-static.yaml verify: Validate the rendered base against Kubernetes schemas @1d9f475f": [
        '"$RUNNER_TEMP/kubeconform" -strict -summary -ignore-missing-schemas => '
        'kubeconform -strict -summary -ignore-missing-schemas'],
    "verify-dev-base-static.yaml verify: Install locked YAML parser dependencies @ec5cf318": [
        "pnpm install --frozen-lockfile --ignore-scripts"],
    "verify-dev-base-static.yaml verify: Check the rendered base, gateway rules and flag policy @71d4e8a4": [
        "node k8s/dev/base/e2e/static.cjs"],
    "verify-dev-base.yaml verify: Install locked YAML parser dependencies @ec5cf318": "ci-only: part of the base image proof",
    "verify-dev-base.yaml verify: Build authv2 from the tested revision for isolated E2E @66b2f6df":
        "ci-only: part of the base image proof",
    "verify-dev-base.yaml verify: Run real-image migration, ownership and frontend E2E @061db9b2": "ci-only: image build",
    "verify-docs.yaml verify: Check descriptions, repository paths and links @83ba46d4": [
        "node --test docs/scripts/docs-check.test.mjs"],
    "verify-file-sizes.yaml verify: Check repository-wide rules @9c8cf2fa": [
        "tools/ci/check_repo_rules_test.py", "tools/ci/check_repo_rules.py"],
    "verify-file-sizes.yaml verify: Reject handwritten files over the size limit @4ef1bc97": ["tools/ci/check_file_sizes.sh"],
    "verify-file-sizes.yaml verify: Reject long added Go lines, stray plan, notes or media files and stale TLA+ models @131738e7": [
        "tools/ci/check_pr_diff_test.sh", "tools/ci/check_pr_diff_edit_test.sh", "tools/check_test.sh",
        "tools/check_parity_test.py",
        "tools/ci/check_file_sizes_test.sh", "tools/ci/check_race_tags_test.sh",
        "tools/ci/summarize_test_failures_test.py", "tools/ci/check_pr_diff.sh"],
    "verify-frontend-api-client.yaml verify: pnpm install --frozen-lockfile --filter frontend --filter api-client... @66535542": [
        "pnpm install --frozen-lockfile"],
    "verify-frontend-api-client.yaml verify: Verify generated code is current @1b1f0a07": ["pnpm --filter api-client check:generated"],
    "verify-frontend-api-client.yaml verify: pnpm --filter api-client typecheck && pnpm --filter api-client test @5e732a4f": [
        "pnpm --filter api-client typecheck", "pnpm --filter api-client test"],
    "verify-frontend-lint.yaml lint: pnpm install --frozen-lockfile @f733afb2": ["pnpm install --frozen-lockfile"],
    "verify-frontend-lint.yaml lint: Record lint environment @d63d9e22": "ci-only: records tool versions",
    "verify-frontend-lint.yaml lint: pnpm lint | tee lint-fast.log @3e4036ec": ["pnpm lint"],
    "verify-frontend-lint.yaml lint: pnpm lint:types | tee lint-types.log @e6af9319": ["pnpm lint:types"],
    "verify-frontend-lint.yaml lint: pnpm check:lint | tee lint-acceptance.log @ffc57c06": ["pnpm check:lint"],
    "verify-http-error-mapping.yaml verify: Reject literal 5xx handler responses @8a2d426d": ["tools/ci/check_http_error_mapping.sh"],
    "verify-pr-body.yaml verify: Test the pull request title and body checks @f1fec307": [
        "tools/ci/check_pr_body_test.py", "tools/review/review_test.py"],
    "verify-pr-body.yaml verify: Check the pull request title and body @7c2032d6": "ci-only: reads the pull request",
    "verify-sqlc.yaml verify: Regenerate sqlc code @be6e88ad": ["./scripts/generate-sqlc.sh"],
    "verify-sqlc.yaml verify: Verify generated code is current @455a2bcc": [
        "git status --porcelain => unchanged ./scripts/generate-sqlc.sh"],
    "verify-standalone-migrations.yaml verify: Reject migrations bundled with other changes @ca110bf6": [
        "tools/ci/check_standalone_migrations.sh"],
    "verify-standalone-migrations.yaml verify: List changed migrations @7b98f96d": "ci-only: lists files for the next step",
    "verify-standalone-migrations.yaml verify: Require the db-object-approved label for new functions and triggers @a300ff6f": [
        "go run ./tools/ci/migrationsafety/cmd -only db-object => //tools/ci/migrationsafety/cmd -- -only db-object"],
    "verify-standalone-migrations.yaml verify: Reject edits to applied migrations @4a6244ed": [
        "tools/ci/check_migration_edits_test.sh", "tools/ci/check_migration_edits.sh"],
    "verify-standalone-migrations.yaml deployed: Reject query changes before the base's migrations deploy @4b965da3": [
        "tools/ci/check_migrations_deployed_test.sh", "tools/ci/check_migrations_deployed.sh"],
    "verify-workflows.yaml verify: Install locked YAML parser dependencies @ec5cf318": [
        "pnpm install --frozen-lockfile --ignore-scripts"],
    "verify-workflows.yaml verify: Lint workflows with pinned actionlint and shellcheck @519493cb": ["tools/ci/actionlint.sh"],
    "verify-workflows.yaml verify: Check the workflow security and release policy @ff354033": [
        "node --test tools/ci/workflowpolicy.test.mjs tools/ci/workflowpolicy_prbranch.test.mjs", "node tools/ci/workflowpolicy.mjs"],
    "verify-ops-scripts.yaml test: Install certutil @c7cf4f48": "ci-only: installs a runner package",
    "verify-dev-scripts.yaml test: Run each script test @cc348f3c": [
        'for test in scripts/dev/*_test.sh scripts/clean-branch-images_test.sh tools/ci/pr_branch_authorize_test.sh '
        'frontend/scripts/bump-transitive_test.sh tools/queryclimb/qualify_test.sh .claude/hooks/*_test.sh; do "$test" || exit 1; done'],
    "verify-ops-scripts.yaml test: Run each scripts/ops test against disposable services @5465bf26": [
        'for test in scripts/ops/*_test.sh; do "$test" || exit 1; done'],
}
