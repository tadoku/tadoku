---
title: Import boundaries
description: How CI checks, by file name, what a feature's repository, cache and store files may import.
sidebar_position: 8
---

# Import boundaries

## Repository and store files

A feature's service, repository and cache or store share one Go package, so
per-package checks cannot separate them. `tools/ci/repopolicy` therefore checks
imports by file name, following
[Repositories and stores](./conventions.md#repositories-and-stores). It trusts
file names and skips tests.
