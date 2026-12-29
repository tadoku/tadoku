"""Every `run:` step of a workflow with a pull_request trigger, for tools/check_parity_test.py.

Keys are "<workflow> <job>: <step> @<hash>", where <step> is the step's name or, without one, the first line of its
script, and <hash> starts the SHA-256 of its script, so editing a step's script makes you classify it again. Each
value is either "ci-only: <why it cannot run locally>" or a list of commands. A command "X" must appear in the
step's script and in `tools/check --dry-run --all`; "X => Y" means the step runs X and tools/check runs Y.
"""

STEPS = {
    "build-bazel.yaml build: Configure private Bazel cache and resource budget @512dbfbf": "ci-only: runner cache and resource limits",
    "build-bazel.yaml build: Verify frozen Bazel dependencies @3c1f9f7e": ["bazel mod deps --lockfile_mode=error"],
    "build-bazel.yaml build: Check changed forward migrations for risky SQL @d71993e2": [
        "tools/ci/is_ukrainian_seed_fix.sh", "//tools/ci/migrationsafety/cmd -- -skip db-object"],
    "build-bazel.yaml build: Check SQL style, table owners and owners.yaml only shrinking @dbbf3483": [
        "//tools/ci/sqlstyle -- -base"],
    "build-bazel.yaml build: Verify Tadoku API Go library visibility @767d7e7d": ["./scripts/check-tadoku-api-visibility.sh"],
    "build-bazel.yaml build: Verify Tadoku API provider dependencies @4b5f8a44": ["./tools/ci/check_tadoku_api_provider_deps.sh"],
    "build-bazel.yaml build: Require the race tag on concurrent Tadoku API packages @301f5927": ["tools/ci/check_race_tags.sh"],
    "build-bazel.yaml build: Expose Bazel Go SDK for OpenAPI formatting @efd7a1a1": "ci-only: puts Bazel's Go on the runner's PATH",
    "build-bazel.yaml build: Require a tidy go.mod, direct dependencies in its first require block @d03693cb": [
        "go mod tidy -diff => @rules_go//go -- mod tidy -diff"],
    "build-bazel.yaml build: Verify Tadoku API OpenAPI generation @32279a20": ["./scripts/generate-openapi.sh"],
    "build-bazel.yaml build: Check image aggregates cover all production image targets @e37912e5": [
        "tools/ci/check_image_targets.sh"],
    "build-bazel.yaml build: Disable PostgreSQL durability @13459fc8": "ci-only: tools/test-services.sh starts it that way",
    "build-bazel.yaml build: Build and run tests @c7914b04": ["tools/ci/dev_image_targets", "bazel test", "--nobuild_tests_only"],
    "build-bazel.yaml build: Require the API E2E suite to refuse -update-goldens in CI @fb7e058e": [
        "tools/ci/check_e2e_golden_refusal.sh"],
    "build-bazel.yaml build: Summarize failed tests @78d64082": "ci-only: writes the job summary",
    "build-bazel.yaml build: Show PgBouncer regression evidence @2a796c2b": "ci-only: prints a test log",
    "build-bazel.yaml build: Record test resource evidence @03a2356b": "ci-only: records runner resource use",
    "build-bazel.yaml build: Build development images when dev-image inputs changed @c9575102": "ci-only: image builds pull base images",
    "build-bazel.yaml build: Print release image digests @853484d4": "ci-only: release image builds pull base images",
    "build-bazel.yaml build: Load backend images for scanning @fe6e7a65": "ci-only: not on pull requests",
    "build-bazel.yaml build: Scan backend images @0ffa7146": "ci-only: not on pull requests",
    "build-bazel.yaml build: Publish validated images @c9ec613c": "ci-only: main only",
    "build-bazel.yaml build: Notify Image Updater @233e35ed": "ci-only: main only",
    "build-bazel.yaml build: Record queue, setup and total time @a5b1e0fc": "ci-only: records runner timing",
    "build-bazel.yaml migration-safety-override: Record the approval @21293b4e": "ci-only: approval gate",
    "build-bazel.yaml migration-safety: Require clean migrations or an approved override @9574665d": "ci-only: approval gate",
    "build-frontend-authv2.yaml check: pnpm install --frozen-lockfile --filter frontend --filter authv2... @cb9530cd": [
        "pnpm install --frozen-lockfile"],
    "build-frontend-authv2.yaml check: pnpm --filter paper-ui build @21db411c": ["pnpm --filter paper-ui build => pnpm build"],
    "build-frontend-authv2.yaml check: Verify lint and Paper boundaries before publication @4b75044c": "ci-only: not on pull requests",
    "build-frontend-authv2.yaml check: pnpm --filter authv2 typecheck @baa280e5": [
        "pnpm --filter authv2 typecheck => pnpm --filter authv2 --filter webv3 --filter api-client --filter paper-ui --filter paper-styleguide typecheck"],
    "build-frontend-authv2.yaml check: Keep server configuration out of the browser bundle @fd1a4f77": [
        "node --test scripts/check-client-bundle.test.mjs",
        "check-client-bundle.mjs /app/public => apps/authv2/.output/public"],
    "build-frontend-authv2.yaml check: Test account forms in Chromium on the built image @793f480d": "ci-only: image build",
    "build-frontend-authv2.yaml check: Test undecodable paths on the development server @daa4cf4d": [
        "apps/authv2/e2e/malformed-path-dev.sh"],
    "build-frontend-paper-styleguide.yaml quality: pnpm install --frozen-lockfile --filter frontend --filter paper-styleguide... @ccb08ff1": [
        "pnpm install --frozen-lockfile"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-ui typecheck @a3fa057e": [
        "pnpm --filter paper-ui typecheck => pnpm --filter authv2 --filter webv3 --filter api-client --filter paper-ui --filter paper-styleguide typecheck"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-ui test @2471045a": [
        "pnpm --filter paper-ui test => pnpm --filter paper-ui --filter paper-styleguide test"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-ui build @21db411c": ["pnpm --filter paper-ui build => pnpm build"],
    "build-frontend-paper-styleguide.yaml quality: Verify lint and Paper boundaries before publication @2e16add0": "ci-only: not on pull requests",
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-ui examples:check @5467e93a": [
        "pnpm --filter paper-ui examples:check"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-ui consumer:typecheck @d1f712d8": [
        "pnpm --filter paper-ui consumer:typecheck"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-ui pack:check @08d60341": ["pnpm --filter paper-ui pack:check"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-styleguide typecheck @f08b3ea7": [
        "pnpm --filter paper-styleguide typecheck => pnpm --filter authv2 --filter webv3 --filter api-client --filter paper-ui --filter paper-styleguide typecheck"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-styleguide test @630354a0": [
        "pnpm --filter paper-styleguide test => pnpm --filter paper-ui --filter paper-styleguide test"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-styleguide build @d12d9d1e": [
        "pnpm --filter paper-styleguide build => pnpm build"],
    "build-frontend-paper-styleguide.yaml static-image: Smoke production image @bff45deb": "ci-only: image build",
    "build-frontend-authv2.yaml current: Hand changed inputs to a fresh release on main @aa37a1e8": "ci-only: main only",
    "build-frontend-authv2.yaml publish: Hand changed inputs to a fresh release on main @aa37a1e8": "ci-only: main only",
    "build-frontend-authv2.yaml publish: Dispatch the development notice @2d7b0a89": "ci-only: main only",
    "build-frontend-authv2.yaml notice: Notify Image Updater @5c172677": "ci-only: main only",
    "build-frontend-paper-styleguide.yaml current: Hand changed inputs to a fresh release on main @fe26082f": "ci-only: main only",
    "build-frontend-paper-styleguide.yaml publish: Hand changed inputs to a fresh release on main @fe26082f": "ci-only: main only",
    "build-frontend-paper-styleguide.yaml publish: Record release identity @982e999f": "ci-only: main only",
    "build-frontend-webv3.yaml check: pnpm install --frozen-lockfile --filter frontend --filter webv3... @46f9bebb": [
        "pnpm install --frozen-lockfile"],
    "build-frontend-webv3.yaml check: pnpm --filter paper-ui build @21db411c": ["pnpm --filter paper-ui build => pnpm build"],
    "build-frontend-webv3.yaml check: Verify lint and Paper boundaries before promotion @10783c72": "ci-only: not on pull requests",
    "build-frontend-webv3.yaml check: pnpm --filter webv3 typecheck @ee2256bb": [
        "pnpm --filter webv3 typecheck => pnpm --filter authv2 --filter webv3 --filter api-client --filter paper-ui --filter paper-styleguide typecheck"],
    "build-frontend-webv3.yaml check: Resolve Playwright version @e149bc65": "ci-only: computes browser cache key",
    "build-frontend-webv3.yaml check: Install Playwright browsers and system dependencies @41482628":
        "ci-only: browsers for the image smoke",
    "build-frontend-webv3.yaml check: Load the PR image from the heap job @259fddea": "ci-only: share the PR image between runners",
    "build-frontend-webv3.yaml check: Pull the published image @72a50df1": "ci-only: main only",
    "build-frontend-webv3.yaml check: Keep server configuration out of the browser bundle @56e6f8e0": [
        "node --test scripts/check-client-bundle.test.mjs",
        "check-client-bundle.mjs /app/public => node scripts/check-client-bundle.mjs apps/webv3/.output/public"],
    "build-frontend-webv3.yaml check: Run container journeys @a9da6489": "ci-only: image build",
    "build-frontend-webv3.yaml heap: Pull the published image @72a50df1": "ci-only: main only",
    "build-frontend-webv3.yaml heap: Save the PR image for the container journeys @eb660bd9": "ci-only: share the PR image between runners",
    "build-frontend-webv3.yaml heap: Run heap check @210ec60d": "ci-only: image build",
    "build-frontend-webv3.yaml publish: Check the release inputs on main @dee4b5a5": "ci-only: main only",
    "build-frontend-webv3.yaml publish: Resolve the published image @2d646e34": "ci-only: main only",
    "build-frontend-webv3.yaml publish: Record the candidate @e8789e4e": "ci-only: main only",
    "build-frontend-webv3.yaml gate: Require the gate's configuration @8086e9d1": "ci-only: main only",
    "build-frontend-webv3.yaml gate: Notify Image Updater @4ce4c36f": "ci-only: main publication",
    "build-frontend-webv3.yaml gate: Name the gate's branch @cd2ed069": "ci-only: main only",
    "build-frontend-webv3.yaml gate: Read the private Bazel cache for branch images @a16d5fac": "ci-only: main only",
    "build-frontend-webv3.yaml gate: Require that the runner trusts the Lab CA @7325f11a": "ci-only: main only",
    "build-frontend-webv3.yaml gate: Deploy the gate's branch while preparing the browser tests @8a96f47b": "ci-only: main only",
    "build-frontend-webv3.yaml gate: Run the suite against the candidate @54ed27ad": "ci-only: main only",
    "build-frontend-webv3.yaml gate: Check that the development base served the candidate throughout @9c6d8241": "ci-only: main only",
    "build-frontend-webv3.yaml gate: Request cleanup of the gate's branch @3ddf5396": "ci-only: main only",
    "build-frontend-webv3.yaml promote: Decide @452f4335": "ci-only: main only",
    "build-frontend-webv3.yaml promote: Tag the tested digest prod @f7dc04e9": "ci-only: main only",
    "build-frontend-webv3.yaml promote: Check that prod names the tested digest @10b90352": "ci-only: main only",
    "deploy-docs.yaml build: Install dependencies @f733afb2": ["pnpm install --frozen-lockfile"],
    "deploy-docs.yaml build: Verify generated API reference @81050423": ["pnpm api:check"],
    "deploy-docs.yaml build: Typecheck @1b65adab": ["pnpm typecheck"],
    "deploy-docs.yaml build: Build @702e948d": ["pnpm build"],
    "deploy-docs.yaml build: Verify public API publication boundary @fbc05804": [
        "pnpm api:check-build", "internal-api|/internal/v1/|authz-api:8080|profile-api:8080"],
    "race-bazel.yaml race: Configure private Bazel cache and resource budget @6f0a4fb0": "ci-only: runner cache configuration",
    "race-bazel.yaml race: Disable PostgreSQL durability @13459fc8": "ci-only: tools/test-services.sh starts it that way",
    "race-bazel.yaml race: Race-test Tadoku API and helpers @39d3b01e": ["--@rules_go//go/config:race"],
    "race-bazel.yaml race: Show PgBouncer regression evidence @2a796c2b": "ci-only: prints a test log",
    "race-bazel.yaml race: Summarize failed tests @78d64082": "ci-only: writes the job summary",
    "race-bazel.yaml alert: Send Notify alert @57175191": "ci-only: not on pull requests",
    "verify-bazel-wrapper.yaml verify: Ensure wrapper verification tools @c0bf2722": "ci-only: installs fuser on the runner",
    "verify-bazel-wrapper.yaml verify: Verify the wrapper refuses remote test services and secret flags @7018b48d": ["tools/bazel_test.sh"],
    "verify-bazel-wrapper.yaml verify: Verify safe Bazel execution @71425ea4": ["tools/ci/check_bazel_wrapper.py"],
    "verify-bazel-wrapper.yaml verify: Verify image publication authentication @8dd0f429": ["tools/ci/check_bazel_publish.py"],
    "verify-ci-tools.yaml verify: Install locked YAML parser dependencies @ec5cf318": [
        "pnpm install --frozen-lockfile --ignore-scripts"],
    "verify-ci-tools.yaml verify: Run CI tool and policy self-tests @62ee87e7": [
        "tools/ci/check_dev_cli_version_test.sh", "tools/ci/check_repo_rules_test.py",
        "tools/ci/check_fixture_tokens_test.py", "node --test tools/ci/commands.test.mjs",
        "node --test tools/perf/verdict.test.mjs",
        "python3 tools/ci/configcontract/self_check.py", "scripts/generate-feature-flags_test.sh",
        "tools/ci/check_migration_edits_test.sh", "tools/ci/check_pr_body_test.py",
        "tools/review/review_test.py",
        "node --test tools/ci/workflowpolicy.test.mjs tools/ci/workflowpolicy_paths.test.mjs tools/ci/workflowpolicy_prbranch.test.mjs",
        "tools/ci/check_pr_diff_test.sh", "tools/ci/check_pr_diff_edit_test.sh",
        "tools/check_test.sh", "tools/check_parity_test.py",
        "tools/ci/check_file_sizes_test.sh", "tools/ci/summarize_test_failures_test.py",
        "tools/ci/check_race_tags_test.sh", "tools/ci/check_api_compat_test.sh"],
    "verify-dev-base.yaml verify: Classify changes for digest-only bumps and authv2 rebuild @9e5a57d1":
        "ci-only: selects base proof scope",
    "verify-dev-base.yaml verify: Install locked YAML parser dependencies @ec5cf318": "ci-only: part of the base image proof",
    "verify-dev-base.yaml verify: Run real-image migration, ownership and frontend E2E in parallel @84b8d265": "ci-only: image build",
    "verify-dev-scripts.yaml test: Run each script test @ae5481c6": [
        'for test in scripts/dev/*_test.sh scripts/clean-branch-images_test.sh tools/ci/pr_branch_authorize_test.sh '
        'tools/queryclimb/qualify_test.sh .claude/hooks/*_test.sh; do "$test" || exit 1; done'],
    "verify-frontend-api-client.yaml verify: pnpm install --frozen-lockfile --filter frontend --filter api-client... @66535542": [
        "pnpm install --frozen-lockfile"],
    "verify-frontend-api-client.yaml verify: Verify generated code is current @1b1f0a07": ["pnpm --filter api-client check:generated"],
    "verify-frontend-api-client.yaml verify: pnpm --filter api-client typecheck && pnpm --filter api-client test @5e732a4f": [
        "pnpm --filter api-client typecheck", "pnpm --filter api-client test"],
    "verify-frontend-lint.yaml lint: pnpm install --frozen-lockfile @f733afb2": ["pnpm install --frozen-lockfile"],
    "verify-frontend-lint.yaml lint: Record lint environment @d63d9e22": "ci-only: records tool versions",
    "verify-frontend-lint.yaml lint: Build paper-ui once for lint and boundary checks @21db411c": [
        "pnpm --filter paper-ui build => pnpm build"],
    "verify-frontend-lint.yaml lint: pnpm lint:ci | tee lint-fast.log @af22bee7": ["pnpm lint:ci => pnpm lint"],
    "verify-frontend-lint.yaml lint: pnpm lint:types | tee lint-types.log @e6af9319": ["pnpm lint:types"],
    "verify-frontend-lint.yaml lint: pnpm check:paper-boundaries && node scripts/check-config.mjs && node --test apps/webv3/admin-server-functions.test.mjs @e01d0b00": [
        "pnpm check:paper-boundaries", "node scripts/check-config.mjs",
        "node --test apps/webv3/admin-server-functions.test.mjs"],
    "verify-frontend-lint.yaml lint: Check whether linter self-test inputs changed @c21473f6":
        "ci-only: gates linter self-tests on PRs",
    "verify-frontend-lint.yaml lint: Run linter acceptance and rule self-tests @4145f12a": ["pnpm check:lint:rules"],
    "verify-ops-scripts.yaml test: Install certutil @c7cf4f48": "ci-only: installs a runner package",
    "verify-ops-scripts.yaml test: Test affected operations scripts @a377f62d": ["scripts/ops/check.sh"],
    "verify-pr-body.yaml verify: Check whether the diff needs the Paper TypeScript parser @65a985db":
        "ci-only: skips the parser install on unrelated PRs",
    "verify-pr-body.yaml verify: Install Paper's locked parser @27e0bf11": [
        "pnpm --filter paper-ui install --frozen-lockfile --ignore-scripts => pnpm install --frozen-lockfile --ignore-scripts"],
    "verify-pr-body.yaml verify: Check the pull request title and body @7c2032d6": ["tools/ci/check_pr_body.py"],
    "verify-pr-size.yaml size: Count the changed files @49e3ebf5": "ci-only: only warns",
    "verify-repo-hygiene.yaml verify: Run fast static repository checks @36b9e8a8": [
        "tools/ci/check_file_sizes.sh", "tools/ci/check_dev_cli_version.sh",
        "tools/ci/check_repo_rules.py", "tools/ci/check_fixture_tokens.py",
        "tools/ci/check_http_error_mapping.sh", "python3 tools/ci/configcontract/check.py",
        "python3 scripts/generate-feature-flags.py --check", "node --test docs/scripts/docs-check.test.mjs"],
    "verify-repo-hygiene.yaml verify: Check migration shipping, edits and deployment order @1751308c": [
        "tools/ci/check_standalone_migrations.sh", "tools/ci/check_migration_edits.sh",
        "tools/ci/check_migrations_deployed.sh"],
    "verify-repo-hygiene.yaml verify: Detect whether Go-backed PR diff checks are needed @42839c66":
        "ci-only: gates Go setup on PR diff",
    "verify-repo-hygiene.yaml verify: Reject long added Go lines, stray files, stale TLA+ models and breaking OpenAPI changes @5798cc0b": [
        "tools/ci/check_pr_diff.sh", "tools/ci/check_api_compat.sh"],
    "verify-repo-hygiene.yaml verify: Require the db-object-approved label for new functions and triggers @a300ff6f": [
        "go run ./tools/ci/migrationsafety/cmd -only db-object => //tools/ci/migrationsafety/cmd -- -only db-object"],
    "verify-repo-hygiene.yaml verify: Install locked YAML parser dependencies @ec5cf318": [
        "pnpm install --frozen-lockfile --ignore-scripts"],
    "verify-repo-hygiene.yaml verify: Lint workflows and check security and release policy @8d45f6ea": [
        "tools/ci/actionlint.sh", "node tools/ci/workflowpolicy.mjs"],
    "verify-repo-hygiene.yaml verify: Check rendered development base static policies and Kubernetes schemas @224a2407": [
        "node k8s/dev/base/e2e/static.cjs",
        'tools/ci/check_dev_base_schemas.sh "$kubeconform" => tools/ci/check_dev_base_schemas.sh'],
    "verify-sqlc.yaml verify: Regenerate sqlc code @ca0de794": ["./scripts/generate-sqlc.sh"],
    "verify-sqlc.yaml verify: Verify generated code is current @455a2bcc": [
        "git status --porcelain => unchanged ./scripts/generate-sqlc.sh"],
}

# {step that lists the inputs of a conditional step: that step}
CONDITIONAL = {
    "verify-frontend-lint.yaml lint: Check whether linter self-test inputs changed @c21473f6":
        "verify-frontend-lint.yaml lint: Run linter acceptance and rule self-tests @4145f12a",
}
