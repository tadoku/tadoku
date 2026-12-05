---
title: Race tests
description: Where the daily race-instrumented Tadoku API test workflow lives, how to run it manually and what to keep in sync with the build workflow.
---

# Race tests

Read this when a race-test run fails, when you add code that needs race
coverage, or when you change `.github/workflows/race-bazel.yaml`.

`race-bazel.yaml` runs a hand-kept list of race-instrumented Tadoku API targets
daily; add a target to that list when new code needs race coverage. Pull
requests do not run it unless they change the workflow.

Keep its service images identical to `build-bazel.yaml`'s, which the runner Pods
pre-pull.
