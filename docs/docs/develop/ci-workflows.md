---
title: CI workflows
description: What each GitHub Actions workflow checks and when it runs, how backend CI uses the private runner pool and Bazel caches and how the Webv3 release gate decides when to tag prod.
---

# CI workflows

Read this when you need to know what CI checks on a pull request, why a
workflow ran, how backend CI caches its work or how a Webv3 image reaches
`prod`. `tools/check` runs Gazelle and the code generators locally and fails
while their output differs; see
[Verifying changes](./verifying-changes.md#checks-before-a-pull-request).

All workflows live in `.github/workflows/`.

Backend builds for same-repository pull requests run on `tadoku-ci`. Forks use
GitHub-hosted runners. Main releases use the separate `tadoku-deploy` pool so
they can start even when all PR runners are busy. Both private pools are scoped
to this repository. The build job builds the full target set with `bazel build`, then runs its
tests with `bazel test --nobuild_tests_only`, so that compiling with an empty cache
doesn't take CPU and memory from tests with short deadlines. The tests use disposable services (with PostgreSQL
mounted on `tmpfs` and durability disabled); Bazel runs
up to eight build actions or four tests at once on these runners. Development-only images listed in
`tools/ci/dev_image_targets` are excluded from the main test target set and built
at the end of the job only on non-PR runs or when dev-image inputs change, avoiding
a second runner slot per pull request. Test results are cached until their inputs or the job's service
definitions change; see [Running tests](../tadoku-api/testing.md#running-tests). Release image commands follow the tests on non-PR runs so their
distinct configuration does not invalidate normal analysis between the build and
tests. Main publication runs only after the tests and image scanning succeed.
Image scanning uses the Trivy that the runner image puts on `PATH`;
GitHub-hosted runs install the same version before scanning. The scan step
asserts the version in both environments.
No vulnerabilities are ignored. To accept one temporarily, add it to a
`.trivyignore` file at the repository root with a reason and an `exp:` date,
and remove it once the base image ships the fix; an expired entry fails the
scan again.
Race tests run separately and never gate publication; see [Race tests](./race-tests.md).

The runners use the private Bazel HTTP action cache and Lab CA. Pull requests
read existing results without uploading; trusted non-PR runs populate the cache.
The normal job also uses Bazel's remote repository contents cache for repository
rules that declare reproducible outputs. Bazel validates their declared and
recorded inputs before reuse. Changed inputs and cache lookup misses or errors
fall back to repository evaluation. Missing or corrupt content discovered later
during lazy downloads is not guaranteed to recover within that command. The
upload policy applies to all Bazel commands, including dependency resolution
and queries. The first trusted
run pays the repository upload cost; later jobs can reuse those results without
repeating repository generation. This is separate from compiled action caching.

Manual dispatch can select the hosted control for an equivalent-workload
comparison. `bazel-performance` artifacts retain build profiles, build-event JSON and
`bazel-timing.json`.

| Workflow | Runs on | Checks |
| --- | --- | --- |
| `build-bazel.yaml` | PRs touching Bazel, Go or root pnpm workspace inputs, manual benchmarks and calls from `release-bazel.yaml` | Frozen lockfile, [migration safety](#migration-safety-on-pull-requests) on PRs, SQL style and table owners on PRs, race tags, `go.mod` tidiness, Gazelle diff, visibility, provider-dependency, repository, Go comment and `.depolicy.yaml` import checks, OpenAPI bundle and generation diff, build, image target coverage, tests (including `//services/tadoku-api:dev_metadata_test` and `//services/tadoku-email:dev_metadata_test`) and conditional development images |
| `release-bazel.yaml` | Matching `main` pushes, monthly and manual releases on `main` | Pins the current `main` commit when the waiting release starts. `build-bazel.yaml` checks, scans and publishes that commit even as merges continue. Only a change to either workflow requires a fresh dispatch. Direct benchmarks never publish. |
| `verify-bazel-wrapper.yaml` | Daily, manual dispatch, and PRs touching Bazel wrapper or publish inputs | Bazel wrapper safety and image publication authentication on a GitHub-hosted runner |
| `race-bazel.yaml` | Daily, manual dispatch and PRs changing it | Race-instrumented Tadoku API tests; alerts through Notify when a scheduled or manual run does not succeed. See [Race tests](./race-tests.md) |
| `verify-sqlc.yaml` | PRs touching SQL, migrations, sqlc config or generated sqlc outputs, and manual dispatch | Reruns `./scripts/generate-sqlc.sh` (with cached `sqlc` binary) and fails on any change |
| `verify-frontend-api-client.yaml` | PRs and `main` pushes touching the contract, recorded HTTP golden responses, the client package or the frontend lockfile | Regenerates the [frontend API client](../frontend/api-client.md), fails on any change, then typechecks it and replays the recorded responses through it |
| `verify-repo-hygiene.yaml` | Every PR and manual dispatch | Consolidated fast static repo checks in one runner: file sizes (under 20 KB), dev-cli version pin, repository rules, fixture tokens, HTTP 5xx mapping, production config contract, feature-flag registry, docs links/references (`docs/scripts/docs-check.test.mjs`), standalone migration & deployment order checks, PR diff & OpenAPI breaking-change checks for the canonical contract and `/api/v1` (conditional Go setup), `actionlint`/`shellcheck`, workflow policy (`tools/ci/workflowpolicy.mjs`), and development base static & Kubernetes schema checks |
| `verify-ci-tools.yaml` | PRs touching `tools/`, `.github/`, feature-flag scripts or frontend lockfile, and manual dispatch | Self-test suites for CI scripts, `tools/check` parity, workflow policy, config contract, migration checks and PR body checks |
| `verify-pr-body.yaml` | PR open, edit, sync and reopen events | Validates the title and body rules in `tools/ci/check_pr_body.py`, including the `Review-Stamp:` line that `tools/check` prints |
| `verify-pr-size.yaml` | PR open, sync and reopen events, except Renovate's | Warns above 20 changed files, not counting generated files, lock files, deletions and pure renames; it never fails |
| `verify-dev-scripts.yaml` | PRs touching `scripts/dev/`, the scripts and hooks on the right, `pr-branch.yaml`, the `Makefile`, `.dev/acceptance.md` or `k8s/dev/base/routing/resources.yaml` | Tests `scripts/dev/`, `clean-branch-images.sh`, the `pr-branch` authorize script, `tools/queryclimb/qualify.sh` and `.claude/hooks/` against stand-in tools |
| `verify-ops-scripts.yaml` | PRs touching `scripts/ops/`, `scripts/webv3-release-gate*`, `frontend/apps/webv3/e2e/release-gate-*`, `tools/ci/image_migrations.sh`, `tools/test-services.sh` or the workflow itself | Runs every `scripts/ops/webv3-release-gate*_test.sh` when only the gate scripts, shard inputs or gate tests change. Otherwise it runs all operations tests against disposable services or stand-in tools |
| `verify-frontend-lint.yaml` | PRs and `main` pushes touching any frontend input or the workflow | Builds `paper-ui` once, runs shared Oxlint fast lint, API-client type-aware lint, Paper boundaries, admin server-function checks, and (when linter inputs change or on `main`) batched CLI acceptance self-tests |
| `verify-dev-base.yaml` | Ready PRs and `main` pushes touching development manifests, migration inputs or frontend lockfile, and manual dispatch; a push that only bumps digests of images this E2E doesn't run is skipped | Conditionally builds authv2 when authv2 inputs changed (otherwise uses published `latest`) and runs `k8s/dev/base/e2e.cjs` and `k8s/dev/base/e2e/identity-session.cjs` in parallel with disposable Docker fixtures; uploads report and logs |
| `build-frontend-paper-styleguide.yaml` | PRs and `main` pushes touching Paper | `paper-ui` and `paper-styleguide` typecheck, test and build, package checks, cached Docker image smoke test (skipped on draft PRs); publishes from `main` |
| `build-frontend-authv2.yaml` | PRs and main pushes touching authv2, Paper or the API client | Node 22 typecheck and cached BuildKit container build + bundle check + sign-up, recovery, Settings and account deletion in Chromium against the image with a local API fixture + undecodable paths against the image and the development server (skipped on draft PRs); main then publishes commit, `latest` and `prod` |
| `build-frontend-webv3.yaml` | PRs and `main` pushes touching an input of the Webv3 image or its release gate | Node 22 typecheck, cached Playwright + BuildKit standalone container with parallel read-only browser journeys (`null` + `array` shapes) in `build-frontend-webv3-called-check.yaml`, and a parallel-route heap check on its own runner in `build-frontend-webv3-called-heap.yaml` (both skipped on draft PRs); from `main`, publishes the commit tag and `latest` first, then runs both checks and the [release gate](./webv3-release-gate.md) side by side on that digest and tags `prod` only after all three pass |
| `webv3-production-canary.yaml` | Hourly and manual dispatch from `main`, once `WEBV3_CANARY_ENABLED` is `true` | Signs in on `tadoku.app` (cached Chromium), walks a read-only journey and publishes green or red; see [Webv3 production canary](../frontend/webv3-production-canary.md) |
| `pr-branch.yaml` | `pull_request_target` label, push, reopen and close events | Authorizes the `deploy` label, deploys the pinned commit beside production with dev-cli and tears the branch down when the label is removed or the pull request closes. Its deploy and teardown jobs are the called workflows `pr-branch-called-deploy.yaml` and `pr-branch-called-teardown.yaml`. See [Pull-request deploys](./pull-request-deploys.md) |
| `pr-branch-reconcile.yaml` | Manual dispatch, started every 15 minutes by a homelab CronJob | Tears down pull-request branches whose pull request is closed or unlabelled, or whose branch expired; never runs `dev cleanup`. See [Pull-request deploys](./pull-request-deploys.md#the-reconciler) |
| `clean-branch-images.yaml` | Daily, and manual dispatch as a dry run by default | Deletes old production-branch image versions; see `scripts/clean-branch-images.sh --help` |
| `deploy-docs.yaml` | PRs and `main` pushes touching `docs/` or the API spec | `pnpm api:check`, typecheck, build and the public API boundary (`pnpm api:check-build` and no internal paths); deploys GitHub Pages from `main` |

Main publication updates the commit tag, `latest`
and `prod`, except that Webv3's `prod` waits for its release gate. Development
follows `latest` and production follows `prod`, so merging frontend source to
`main` releases each affected frontend to production, as it does for the backend
images.

## Migration safety on pull requests

Check CI on the latest commit before merging. Branch protection on `main`
does not require the **Migration safety** status check. A PR that changes
only files under `frontend/` skips `build-bazel.yaml` entirely.

On matching PRs, **Build Tadoku** checks changed forward migrations. A clean
scan prints `No migration safety findings.` and skips both the approval job
and **Migration safety**.

If the scan fails, **Build Tadoku** continues. Fix the migration or have a
reviewer approve the `migration-safety-override` environment for that run.
**Migration safety** passes only if the approval job succeeds. A new push
starts a new run for a matching PR. If the finding remains, it needs fresh
approval.

## Production config contract

When you add, rename or remove an item that production depends on, change the
production configuration and the contract in step: add one entry line per file
that consumes the item, pointing at the code that reads or serves it rather
than at a copy of the value. Renaming an item breaks the deployed manifests
until they are updated to match.

The production manifests live outside this repository and are not checked here:
the Webv3 Deployment's environment values and probes, the HTTPRoute
hostnames, the Tadoku API's `API_IDENTITY_COOKIE_DOMAIN` (production relies on
its default) and the production Flipt flag and segment state. Webv3's optional
runtime `NODE_EXTRA_CA_CERTS` is read by Node itself and is not in the contract.
