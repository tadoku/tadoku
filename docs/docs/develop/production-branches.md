---
title: Production branches
description: How a runtime branch is deployed beside production with dev-cli production mode, which images it uses and who can use it.
---

# Production branches

Read this when a branch is, or will be, deployed beside production, by hand or
with a pull request's `deploy` label, or when you are asked to verify one.

dev-cli's production mode runs a pushed branch commit beside the production
workloads, on its own hosts and its own test tenant. Only the maintainer deploys
a branch by hand; a repository admin or maintainer deploys a pull request with
the `deploy` label (see [Pull-request deploys](./pull-request-deploys.md)).
Agents never run production mode without an explicit instruction from the
maintainer for that branch and command; they may verify a deployed branch when
asked, following [Verifying changes](./verifying-changes.md). The production
configuration and operator runbook live in the maintainer's private
infrastructure repository.

## Release-identical images

Branch images are built the same way as release images. Each deployable's
`dev_deployable` metadata names its `release.imageName` and
`release.pushTarget`; see `services/tadoku-api/BUILD.bazel` and
`.dev/frontend.bzl`. The push targets set no repository or tags: dev-cli
supplies both. [Toolchain](./toolchain.md#release-and-branch-image-entrypoints)
describes the targets.

### Branch image path

Images are pushed to `ghcr.io/tadoku/tadoku/branches/<image>` with tag
`<route>-<commit12>` and deployed by digest. Every branch package must be
public: dev-cli resolves the digest anonymously and refuses one it cannot
resolve. GitHub creates a new package without public visibility; a maintainer
makes it public once in the package settings and reruns `dev up`.

### Branch image cleanup

`scripts/clean-branch-images.sh`, run daily by
`.github/workflows/clean-branch-images.yaml`, deletes old versions of the branch
packages; the script defines the retention rules and lists only unless
`DRY_RUN=false`. A `dev up` that reuses a version
close to 14 days old can see it deleted while the branch is live; rerun
`dev up`. Deleting from the workflow needs the `tadoku/tadoku` repository to
hold the Admin role in each branch package's Manage Actions access settings.

### Why `latest` and `prod` are never pushed

Production rolls out images tagged `prod`, and development follows `latest`. A
branch pushing either tag would replace a base deployment instead of running
beside it, so dev-cli accepts only `<route>-<commit12>` tags under the branch
path and push targets that set neither a repository nor fixed tags.

## Who can use a branch

Anyone can use a branch; see
[Authorization](../architecture/authorization.md#request-pipeline) for the
admission rules.

- **Administrators.** A branch tenant has none, production administrators
  included, until one is granted with the
  [operator SQL](../architecture/authorization.md#granting-an-administrator)
  for `tadoku/<route>`.

- **Disposable accounts.** To test a signed-in journey on a branch with an API
  overlay, register an account on its account host with a synthetic address on
  a reserved domain. Its email is held rather than sent, and teardown deletes it
  with the tenant.
