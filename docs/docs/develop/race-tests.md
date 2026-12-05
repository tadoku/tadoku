---
title: Race tests
description: Where the daily race-instrumented Tadoku API test workflow lives and what to keep in sync with the build workflow.
---

# Race tests

Read this when a race-test run fails, when you add code that needs race
coverage, or when you change `.github/workflows/race-bazel.yaml`.

`race-bazel.yaml` race-tests every Tadoku API `go_test` tagged `race` daily. Pull
requests do not run it unless they change the workflow.

Keep its service images identical to `build-bazel.yaml`'s, which the runner Pods
pre-pull.
