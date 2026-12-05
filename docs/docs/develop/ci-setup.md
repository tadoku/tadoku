---
title: CI setup verification
description: Where backend CI verifies its runner setup, the Bazel wrapper and image publication, and how to read the performance artifact.
sidebar_position: 4
---

# CI setup verification

Read this when changing backend setup checks or the Bazel wrapper.

`verify-bazel-wrapper.yaml` tests `tools/bazel` and image publication with
`tools/ci/check_bazel_wrapper.py` and `tools/ci/check_bazel_publish.py` on a
GitHub-hosted runner. Its path filter misses changes that reach the hook another
way, such as a new hosted runner image; those wait for the monthly run unless you
dispatch the workflow.

The backend build regenerates the OpenAPI bundle and Go code on every run rather
than behind a path filter, because the output also depends on root module
metadata and on hand edits to checked-in output.
