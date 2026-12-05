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
Install [Bazelisk](https://github.com/bazelbuild/bazelisk);
it runs the version pinned in `.bazelversion`. The Go SDK version comes from
`go.mod` through `MODULE.bazel`. Always use `bazel` for backend work, never `go`.

```sh
bazel build //services/...
bazel test //services/...                        # everything
bazel test //services/tadoku-api/e2e:e2e_test    # one target
bazel test //services/tadoku-api/e2e:e2e_test --test_filter=TestAuthentication
```

### Safe execution

Bazelisk automatically runs the executable `tools/bazel` hook. It requires
Python 3 and applies to commands from the repository root and its subdirectories.
The separate `tools/oapi-codegen/` workspace links its own hook to the same file,
so OpenAPI generation has the same protection. Calling a downloaded Bazel binary
directly, or setting `BAZELISK_SKIP_WRAPPER`, bypasses this protection; use Bazelisk
as `bazel` on your `PATH`.

On Linux, the hook requires `flock` from util-linux and serializes Bazel clients
across worktrees using one fixed lock per Unix user under `/tmp/` with `flock -o`.
The lock covers the build, and cannot be inherited by the idle server. On macOS,
where `flock` is usually absent, builds still receive the environment and resource
defaults but are not serialized.

The defaults are a 1 GiB JVM heap, a `HOST_RAM*0.25` action memory budget and a
60-second idle timeout. The action budget controls scheduling; it is not a hard
per-process memory limit. Explicit Bazel command-line overrides remain available:

```sh
bazel --host_jvm_args=-Xmx2048m --max_idle_secs=120 build \
  --local_resources=memory=2048 //services/...
```

Only explicitly allowed environment variables reach the Bazel client and server:
the host toolchain, home directory, terminal, locale and certificate paths, Docker
configuration path, and the repository's disposable test-service settings.
Provider token variables are excluded. Do not put secrets in Bazel flags or RC
files: explicit values there can still be recorded in logs. The test-service URL
variables intentionally reach Bazel tests and must contain disposable credentials.

For `bazel run`, a native preflight resolves RC imports and configs without
analyzing, building or executing the target. The hook then builds a native launch
script under the lock, releases the lock, removes its private script, and executes
the target with the caller's runtime environment. Long-running commands and
commands that invoke Bazel do not hold the build lock. Arguments, stdin, exit
status, signals and runfiles remain
native to the generated launch script. Explicit `--script_path` requests remain
build-only, and `--norun` does not execute the target.

CI image publication authenticates through the Docker config file written by
`docker login`, normally under `$HOME/.docker/`, or through `DOCKER_CONFIG`.
`tools/ci/run_bazel_images.sh` invokes the OCI push programs after the build lock
is released. Registry tokens do not need to enter the Bazel server environment.
`//:push_images` opts into batches of at most three independent image repositories
with `TADOKU_PARALLEL_IMAGE_PUSH=1`; `//:load_images` uses the serial default.
Each native OCI push still publishes its digest before its tags. The runner waits
for every started operation and returns failure if any operation fails. Publication
across repositories is not atomic: another image may already be published when
one fails. There is no automatic rollback.

Run the real execution checks with Python 3, Bazelisk, Linux `flock` and `fuser`
from psmisc; the publication check additionally needs Docker. Choose new evidence
directories outside the repository:

```sh
python3 tools/ci/check_bazel_wrapper.py --evidence-dir /tmp/tadoku-wrapper-check
python3 tools/ci/check_bazel_publish.py --evidence-dir /tmp/tadoku-publish-check
```

The publication check uses synthetic credentials and a disposable registry bound
to loopback. It runs the same image runner and OCI push rules as CI, rejects an
unauthenticated push, then verifies both Docker config paths and reads the
published manifests back by digest and both tags for distinct images. It checks
bounded publication overlap, serial Docker loading and a rejected push among
successful peers. Bounded synthetic children cover failure and unresolved-runfile
reaping separately from the real OCI operations. Reports retain child intervals,
exit statuses and commands. Loopback timings do not establish GHCR performance.
It does not publish to GHCR. When the build workflow runs these checks, it retains
their reports and logs as the `bazel-wrapper-<attempt>` artifact for seven days.

Tadoku API integration tests need disposable loopback PostgreSQL 17,
PgBouncer 1.25.2 in transaction mode and Valkey 9 instances, passed as
`TADOKU_TEST_POSTGRES_URL`, `TADOKU_TEST_PGBOUNCER_URL` and
`TADOKU_TEST_VALKEY_URL`. CI uses
`postgres://postgres:postgres@127.0.0.1:5432/postgres?sslmode=disable` and
the same URL on port 6432 for PgBouncer, plus `redis://127.0.0.1:6379` for
Valkey. See [Tadoku API testing](../tadoku-api/testing.md).

Format Go code with `gofmt -w services/` before committing. `gofmt` does not
cover layout; follow [Go style](../tadoku-api/go-style.md) as well.
Run `bazel run //tools/ci/commentpolicy` to check handwritten Go comments;
it ignores generated files and accepts tool directives, declaration usage
notes and marked test fixture safety notes.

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
an immutable `digest`. Keep both when updating an image: Bazel resolves the
digest, while dependency tooling uses the tag to distinguish digest refreshes
from runtime-major upgrades.

`bazel build --config=release` pins Linux amd64 and pure Go. CI uses this
configuration for backend image scanning and publication, and prints the API
and worker image digests for comparison with a local build of the same commit.

Backend images that production branches deploy provide `branch_push` targets
alongside their fixed release targets; [Production branches](./production-branches.md)
lists them. Branch targets have no fixed repository or tags:

```sh
bazel run --config=release //services/tadoku-api:branch_push -- \
  --repository localhost:5000/check/tadoku-api --tag check-0123456789ab
```

The `//frontend:<app>_branch_push` targets that `.dev/frontend.bzl` defines, and
the frontend workflows that call the script, use `frontend/scripts/publish-image.sh`.
It builds `HEAD:frontend` with `git archive`, so ignored local environment files
and uncommitted edits do not enter images.
Webv3 and authv2 use their standalone `frontend/apps/webv3/Dockerfile` and
`frontend/apps/authv2/Dockerfile`; the other apps use
`frontend/Dockerfile`. The script publishes only explicitly requested tags, on Linux amd64:

```sh
frontend/scripts/publish-image.sh webv2 \
  --repository localhost:5000/check/frontend-webv2 --tag check-0123456789ab
```

### Gazelle

Direct Go dependencies belong in the first `require` block of `go.mod` and in
the `go_deps` `use_repo` list in `MODULE.bazel`. Promoting an existing indirect
dependency preserves its pinned version and checksum; rerun Gazelle to wire its
Bazel target.

Gazelle generates `BUILD.bazel` files from Go imports. Run it after adding or
removing Go files or changing imports:

```sh
bazel run //:gazelle
```

CI runs the uncached `//tools/ci/setup:gazelle_test` in its normal test invocation
and fails on the same Gazelle diff. Gazelle
makes new libraries public; narrow their `visibility` as described in
[Import boundaries](../tadoku-api/import-boundaries.md), then run
`./scripts/check-tadoku-api-visibility.sh` and
`./tools/ci/check_tadoku_api_provider_deps.sh`.

### TLA+ models

TLC checks the TLA+ models in `services/tadoku-api/spec/tla/` as ordinary Bazel
tests, so `bazel test //...` includes them, except targets tagged `manual`, which
run only by name. TLC is a pinned jar in
`MODULE.bazel` and runs on the remote JDK set in `.bazelrc`. See
[TLA+ models](../tadoku-api/formal-specs.md).

## Code generation

Generated code is checked in and CI fails when it is stale. Commit the complete
generated diff and never edit generated files by hand.

| Generator | Run after | Command | Output |
| --- | --- | --- | --- |
| sqlc | Changing a query in `services/tadoku-api/sql/` | `./scripts/generate-sqlc.sh` | `services/tadoku-api/generated/sqlc/` |
| OpenAPI bundle and oapi-codegen | Changing a fragment in `services/tadoku-api/spec/openapi/`, or another service's spec that Tadoku API generates a client from | `./scripts/generate-openapi.sh` | `services/tadoku-api/spec/openapi.yaml` and `services/tadoku-api/generated/openapi/` |
| API reference | Changing the OpenAPI contract, after `./scripts/generate-openapi.sh` | `pnpm api:generate` in `docs/` | `docs/docs/api/` |
| Frontend API client | Changing the OpenAPI contract, after `./scripts/generate-openapi.sh` | `pnpm --filter api-client generate` in `frontend/` | `frontend/packages/api-client/src/generated/` |
| tadoku-email spec types | Changing `services/tadoku-email/spec/openapi.yaml` | `bazel run //services/tadoku-email:openapi_types` | `services/tadoku-email/src/gen/openapi.ts` |

`./scripts/generate-sqlc.sh` downloads the checksum-verified sqlc release pinned
in the script and runs it for every tracked `sqlc.yaml`, so it needs only `curl`,
`tar`, `git` and `sha256sum` or `shasum`. `./scripts/generate-openapi.sh`
concatenates the contract fragments into `services/tadoku-api/spec/openapi.yaml`,
then runs oapi-codegen through Bazel from `tools/oapi-codegen/`, which pins the same
Bazel version as the repo root via `tools/oapi-codegen/.bazelversion`; the script
fails when the two versions differ. CI exposes
the host SDK resolved by `bazel run @rules_go//go -- env GOROOT` on `PATH` so
oapi-codegen's formatter uses the Bazel-configured Go executable. See
[Tadoku API contract](../tadoku-api/contract.md).

## pnpm workspaces

`frontend/` and `docs/` are separate pnpm projects with their own lockfiles,
and the repository root is the workspace for the
[TypeScript services](#typescript-services). Each has its own
`pnpm-workspace.yaml`, so pnpm never mixes them up.
Always use `pnpm`, never `npm`. Use pnpm 10.10.0: the root, `frontend/package.json`
and `docs/package.json` pin it as `packageManager`. Keep that pin equal to the
version CI, the Dockerfiles, the dev image and Renovate's `constraints.pnpm` in
`renovate.json` install. Renovate and Dependabot regenerate lockfiles with the
pinned version; newer pnpm majors drop the `pnpm` settings in
`frontend/package.json` and write a lockfile CI rejects. Each workflow sets its
Node major with `node-version`: Node 22 for webv3, authv2, the frontend lint, the
API client check and the Webv3 canary, and Node 20 elsewhere.

pnpm 10 cannot apply Dependabot's update of an indirect dependency, so Dependabot
reports those security updates as not possible. Bump one by hand: add the fixed
version to `pnpm.overrides` in `frontend/package.json`, run
`pnpm install --lockfile-only`, then remove the override and run it again. The
lockfile keeps the new version and changes nothing else.

`frontend/patches/` holds pnpm `patchedDependencies`, declared in
`frontend/package.json`. A patch applies to the exact version its entry names;
delete the patch and its entry when the dependency no longer needs it. Image
builds and dev-cli copy `frontend/patches/` with the lockfile.

### Frontend checks

From `frontend/`, after `pnpm install --frozen-lockfile`:

```sh
pnpm --filter webv2 exec tsc --noEmit   # typecheck
pnpm lint                              # build Paper theme, then workspace lint
pnpm lint:types                        # API-client integration code and tests
pnpm check:lint                        # CLI acceptance checks
pnpm --filter webv2 lint
pnpm --filter webv2 test                # when the app defines test
pnpm build                              # every workspace package
pnpm check:paper-boundaries
```

Replace `webv2` with the application you changed. CI runs tests for webv2,
the Paper projects and the generated API client. See
[Frontend overview](../frontend/index.md) for per-application commands.

### Docs site

From `docs/`, after `pnpm install --frozen-lockfile`:

| Command | Does |
| --- | --- |
| `pnpm start` | Serves the site locally with live reload |
| `pnpm build` | Builds the static site; broken links fail the build |
| `pnpm typecheck` | Type-checks the site's TypeScript, such as its configuration and sidebars |
| `pnpm api:generate` | Regenerates the API reference from the Tadoku API contract |
| `pnpm api:check` | Tests the contract views, regenerates and fails if `docs/docs/api` changed |
| `pnpm api:check-build` | After `pnpm build`, fails unless the generated and built API reference has exactly one page per operation in the public views, one introduction per public view and, apart from tag and schema pages in a view's directory, no other page |
| `pnpm docs:check` | Fails when a page lacks a `description`, an inline repository path is missing, or a relative link in `AGENTS.md`, a README or a skill is broken |

## CI workflows

What each workflow checks, when it runs and how backend CI uses its runners
and caches is in [CI workflows](./ci-workflows.md).

## SQL performance measurements

Use the frozen CLI in `tools/queryclimb/` for SQL measurements and qualification.
Read [SQL performance measurements](./query-climb.md) for isolation proofs,
baseline certification, required A/A controls and runnable CLI journeys.
