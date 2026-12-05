---
title: Import boundaries
description: How Bazel visibility, package groups and CI checks enforce the Tadoku API layer and provider dependency boundaries, and how to verify an import change.
sidebar_position: 8
---

# Import boundaries

Read this when you add an import, a package or a feature, or change a Bazel
`visibility`.

Bazel target `visibility` and the package groups in
`services/tadoku-api/BUILD.bazel` are the primary boundary for the layers in
[Code ownership](./index.md#code-ownership). `bazel run //tools/ci/depolicy`,
configured in `.depolicy.yaml`, backs them up by scanning every Go file,
including tests and files excluded by build tags. `tools/check` runs every
import check for a change.

The worker library must not import `app/permissionmodel`; only its tests may,
because Bazel visibility cannot separate a package's tests from its library.

## Adding a package

Gazelle creates new Go libraries as public, and CI rejects that. Replace it
with the narrowest scoped visibility that matches the package's role; the check
cannot judge the role. When a boundary intentionally changes, explain the new
dependency direction in the PR.

Direct provider dependencies such as `valkey-go` are limited to the packages
listed in `tools/ci/check_tadoku_api_provider_deps.sh`.

## Repository and store files

A feature's service, repository and cache or store share one Go package, so
per-package checks cannot separate them. `tools/ci/repopolicy` therefore checks
imports by file name, following
[Repositories and stores](./conventions.md#repositories-and-stores). It trusts
file names and skips tests, so same-package service and repository
responsibilities still need review.
