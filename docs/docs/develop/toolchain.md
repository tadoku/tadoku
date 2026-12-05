---
title: Toolchain and repository
description: The build tools, code generators and package managers in the Tadoku monorepo, with the commands to run each one.
sidebar_position: 1
---

# Toolchain and repository

Read this when you need to build, test or regenerate code. What CI checks on a
pull request is in [CI workflows](./ci-workflows.md).

Run every command from the repository root unless a directory is given.

## Bazel

Install [Bazelisk](https://github.com/bazelbuild/bazelisk); it runs the version
pinned in `.bazelversion`.

```sh
bazel build //services/...
bazel test //services/...                        # everything
bazel test //services/tadoku-api/e2e:e2e_test    # one target
bazel test //services/tadoku-api/e2e:e2e_test --test_filter=TestAuthentication
```

### Safe execution

Bazelisk runs the `tools/bazel` hook, which serializes builds across worktrees,
sets resource defaults and passes only allowlisted environment variables. Calling a downloaded Bazel binary directly, or setting
`BAZELISK_SKIP_WRAPPER`, bypasses it; use Bazelisk as `bazel` on your `PATH`.
Explicit command-line overrides of its defaults remain available:

```sh
bazel --host_jvm_args=-Xmx2048m --max_idle_secs=120 build \
  --local_resources=memory=2048 //services/...
```

Do not put secrets in Bazel flags or RC files: explicit values there can be
recorded in logs. The test-service URL variables reach Bazel tests and must
contain disposable credentials.

Image publication across repositories is not atomic and never rolls back:
another image may already be published when one fails.

To exercise the hook and image publication locally, run these with Python 3,
Bazelisk, Linux `flock`, `fuser` and, for publication, Docker:

```sh
python3 tools/ci/check_bazel_wrapper.py --evidence-dir /tmp/tadoku-wrapper-check
python3 tools/ci/check_bazel_publish.py --evidence-dir /tmp/tadoku-publish-check
```

Tadoku API integration tests need disposable PostgreSQL, PgBouncer and Valkey;
start them with `eval "$(tools/test-services.sh up)"`. See
[Tadoku API testing](../tadoku-api/testing.md).

### Release and branch image entrypoints

Development runtime pulls in `MODULE.bazel` declare a major-version `tag` and
an immutable `digest`. Keep both: Bazel resolves the digest, while dependency
tooling uses the tag to tell digest refreshes from runtime-major upgrades.

Branch push targets take an explicit repository and tag:

```sh
bazel run --config=release //services/tadoku-api:branch_push -- \
  --repository localhost:5000/check/tadoku-api --tag check-0123456789ab
frontend/scripts/publish-image.sh webv2 \
  --repository localhost:5000/check/frontend-webv2 --tag check-0123456789ab
```

### Gazelle

Direct Go dependencies belong in the first `require` block of `go.mod` and in
the `go_deps` `use_repo` list in `MODULE.bazel`. Promoting an existing indirect
dependency preserves its pinned version and checksum. Run Gazelle after changing
Go files or imports, then narrow new libraries' `visibility` as described in
[Import boundaries](../tadoku-api/import-boundaries.md):

```sh
bazel run //:gazelle
```

### TLA+ models

TLC checks the models in `services/tadoku-api/spec/tla/` as Bazel tests; see
[TLA+ models](../tadoku-api/formal-specs.md).

## Code generation

Generated code is checked in; CI fails when it is stale.

| Generator | Run after | Command | Output |
| --- | --- | --- | --- |
| sqlc | Changing a query in `services/tadoku-api/sql/` | `./scripts/generate-sqlc.sh` | `services/tadoku-api/generated/sqlc/` |
| OpenAPI bundle and oapi-codegen | Changing a fragment in `services/tadoku-api/spec/openapi/`, or another service's spec that Tadoku API generates a client from | `./scripts/generate-openapi.sh` | `services/tadoku-api/spec/openapi.yaml` and `services/tadoku-api/generated/openapi/` |
| API reference | Changing the OpenAPI contract, after `./scripts/generate-openapi.sh` | `pnpm api:generate` in `docs/` | `docs/docs/api/` |
| Frontend API client | Changing the OpenAPI contract, after `./scripts/generate-openapi.sh` | `pnpm --filter api-client generate` in `frontend/` | `frontend/packages/api-client/src/generated/` |

See [Tadoku API contract](../tadoku-api/contract.md).

## pnpm workspaces

`frontend/` and `docs/` are separate pnpm projects. Keep the pnpm version pinned
as `packageManager` in `frontend/package.json` and `docs/package.json` equal to
the version CI, the Dockerfiles, the dev image and Renovate's `constraints.pnpm`
install.

pnpm 10 cannot apply Dependabot's update of an indirect dependency. Bump one by
hand: add the fixed version to `pnpm.overrides` in `frontend/package.json`, run
`pnpm install --lockfile-only`, then remove the override and run it again.

Delete a patch in `frontend/patches/` and its `patchedDependencies` entry when
the dependency no longer needs it.

`tools/check` runs the frontend and docs checks for the paths you changed; the
scripts are in each project's `package.json`. See
[Frontend overview](../frontend/index.md) for per-application commands.

## SQL performance measurements

Use the frozen CLI in `tools/queryclimb/`; read
[SQL performance measurements](./query-climb.md).
