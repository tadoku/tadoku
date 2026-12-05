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

Bazel builds and tests all Go code and the [TypeScript services](#typescript-services).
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

### TypeScript services

TypeScript services live in `services/<name>/` and build only with Bazel, using
`aspect_rules_js` and `aspect_rules_ts`. Node comes from the `rules_nodejs`
toolchain in `MODULE.bazel` and TypeScript from the version in the root
`package.json`, never from the host. `frontend/` and `docs/` stay outside Bazel.

The repository root is a pnpm workspace with one lockfile, `pnpm-lock.yaml`.
`pnpm-workspace.yaml` lists only `services/*`, so a directory there becomes a
package when it has a `package.json`. Bazel reads the lockfile directly; there is
no separate Bazel dependency list, and adding a package never touches
`MODULE.bazel`.

Every service follows the shape of `services/tadoku-email/BUILD.bazel`:

- an emitting `ts_project` named `lib` over `src/`, compiled to `dist/`;
- a `js_binary` named after the service with `entry_point = "dist/main.js"`;
- `node_image` from `tools/js/node_image.bzl`, which builds a linux/amd64 image
  with `:load` and `:push` targets for `ghcr.io/tadoku/tadoku/<name>`. List both
  in `//:load_images` and `//:push_images`, and add the image to the Trivy scan
  list in `.github/workflows/build-bazel.yaml`; CI fails when the targets are
  missing;
- a `no_emit` `ts_project` named `tests` over sources and tests, whose
  `tests_typecheck_test` typechecks the tests;
- a `vitest` test from the package's own vitest bin.

```sh
pnpm install                                  # after any package.json change; commit pnpm-lock.yaml
bazel test //services/tadoku-email/...        # typecheck, generated-type check, vitest and render E2E
bazel run //services/tadoku-email             # run the service
bazel run //services/tadoku-email:load        # load the image into local Docker
```

To add a service, create `services/<name>/` with a `package.json` named
`@tadoku/<name>` (`"private": true`, `"type": "module"`), a `tsconfig.json`
that extends `../../tsconfig.base.json`, and a `BUILD.bazel` copied from
`services/tadoku-email`. Run `pnpm install` at the root and commit the
lockfile. Add a dependency with `pnpm add` in the service directory and depend on
`:node_modules/<package>` in `BUILD.bazel`.

The image base is a digest-pinned `gcr.io/distroless/cc-debian13`, which has
glibc and libstdc++ but no shell. Its entrypoint runs the Bazel-pinned Node from
the binary's runfiles directly instead of the `js_binary` shell launcher, so the
image ships the Node version the tests use. Debian and Node base images such as
`node:24-slim` fail the Trivy scan that gates publication: they carry npm, which
the service never runs, and Debian packages with fixable high-severity findings.

Things that go wrong:

- **A module is missing under Bazel but not under pnpm:** the dependency is not
  declared in the package's `package.json`. `hoist: false` in
  `pnpm-workspace.yaml` matches Bazel's layout, so pnpm hides undeclared
  dependencies too; declare it, or add a `packageExtensions` entry when an
  upstream package forgot it.
- **`Cannot find module './foo'` from Node:** a relative import lacks its
  extension. Import `./foo.ts`; `rewriteRelativeImportExtensions` makes `tsc`
  emit `./foo.js`.
- **Two copies of a package:** versions differ between packages. Use one version
  of each dependency across the workspace.
- **A dependency needs an install script:** rules_js runs only the packages
  listed in `onlyBuiltDependencies` in `pnpm-workspace.yaml`, which is empty.
  Prefer a package that ships its binary as an optional dependency.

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
| tadoku-email spec types | Changing `services/tadoku-email/spec/openapi.yaml` | `bazel run //services/tadoku-email:openapi_types` | `services/tadoku-email/src/gen/openapi.ts` |

See [Tadoku API contract](../tadoku-api/contract.md).

## pnpm workspaces

`frontend/` and `docs/` are separate pnpm projects, and the repository root is the
workspace for the [TypeScript services](#typescript-services); each has its own
`pnpm-workspace.yaml` and lockfile. Keep the pnpm version pinned as
`packageManager` in the root, `frontend/package.json` and `docs/package.json`
equal to the version CI, the Dockerfiles, the dev image and Renovate's
`constraints.pnpm` install.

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
