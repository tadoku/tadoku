---
title: CI setup verification
description: How backend CI verifies its runner setup, the Bazel wrapper and image publication, frozen dependencies, OpenAPI generation, Gazelle and workspace policies.
sidebar_position: 4
---

# CI setup verification

Read this when changing backend setup checks or the Bazel wrapper.

Service health probes run every second during startup, then every ten seconds.
PostgreSQL readiness uses loopback TCP so its temporary first-boot Unix socket
cannot report ready before the final server starts.
CI runs depolicy with `GO111MODULE=off`: its import-only parser still reads the
module and policy files directly, while standard-library classification uses
the pinned SDK's source tree without spawning `go list` for external imports.

`verify-bazel-wrapper.yaml` runs `tools/ci/check_bazel_wrapper.py` and
`tools/ci/check_bazel_publish.py` on a GitHub-hosted runner, because the
`tadoku-ci` pool admits only the build, race and Webv3 canary workflows. They exercise the
Bazel hook's locking, resource defaults, environment and signal handling, and
the image publication path with a disposable registry. The workflow runs on
pull requests that change their inputs (the hook, `.bazelversion`, the CI Python
checks, `tools/ci/run_bazel_images.sh` or the root `BUILD.bazel`), monthly to
catch hosted runner image drift, and on manual dispatch. Each run uploads its reports
as the `bazel-wrapper` artifact. A change that affects the hook through another
path, such as a new hosted runner image, waits for the monthly run unless you dispatch
the workflow.

The build job checks the frozen module graph with
`bazel mod deps --lockfile_mode=error`, regenerates the OpenAPI bundle and Go
code, and fails on any diff, on every run. The workflow already runs only for
backend inputs, and the regeneration also depends on the root module metadata
and on hand edits to checked-in output, which a narrower path filter would miss.

Successful test XML for every executed target is retained with profiles and
build events in the `bazel-performance-<attempt>` artifact in both normal and race jobs.

Gazelle validation runs as `//tools/ci/setup:gazelle_test` inside the existing
full build/test invocation. The native Gazelle rule is local, unsandboxed and
uncached: every run checks the real workspace, including changed Go and BUILD
files. Its workspace anchor is the exported root policy file. This avoids a
separate Bazel invocation and repeats no analysis solely to run Gazelle.

Self-hosted normal builds allow eight local test jobs within the eight-action limit.
The wrapper supplies `--local_resources=memory=HOST_RAM*0.25` unless the invocation
explicitly overrides it. This command-line default takes precedence over Bazel RC
settings; container resource limits are enforced separately. Race execution sets
its own smaller job limits in `race-bazel.yaml`. The performance artifact also
retains runner cgroup limits, peaks and events plus each disposable service's cgroup peak/events. Missing counters or
unavailable services remain visible in these diagnostic files. These snapshots
include setup and the complete normal build/test phase; they do not replace a
measurement of scheduler or runner-factory queue time.

Workspace import, repository and Go comment policies run uncached as
`//tools/ci/setup:policies_test` in the same full test invocation. The test uses
the existing checker binaries against the real workspace, with the same
`GO111MODULE=off` standard-library classification. The standalone checker
commands remain available.

Self-hosted normal tests use Bazel's minimal remote-output download mode.
Local actions still receive their required inputs, and the full target set is
built and tested. XML and logs are explicitly downloaded even for cached tests.
The self-hosted development-image job also builds with the minimal mode; release
builds and image entrypoints use Bazel's default download behavior.
