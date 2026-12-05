---
title: Race tests
description: Where the daily race-instrumented Tadoku API test workflow lives, how to run it manually and what to keep in sync with the build workflow.
---

# Race tests

Read this when a race-test run fails, when you add code that needs race
coverage, or when you change `.github/workflows/race-bazel.yaml`.

`race-bazel.yaml` runs a hand-kept list of race-instrumented Tadoku API targets
daily; add a target to that list when new code needs race coverage. Pull
requests do not run it unless they change the workflow. Run it manually with
`gh workflow run race-bazel.yaml --ref main` to validate a fix or recover a
skipped scheduled run.

Keep its service images identical to `build-bazel.yaml`'s, which the runner Pods
pre-pull. Failure alerts go to the homelab Notify topic `ci`, which must admit
`tadoku-ci` runner Pods as a producer through the homelab network policies.
