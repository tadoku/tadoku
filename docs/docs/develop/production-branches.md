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
supplies both.

### Branch image path

Images are pushed to `ghcr.io/tadoku/tadoku/branches/<image>` with tag
`<route>-<commit12>` and deployed by digest. `scripts/clean-branch-images.sh
--help`, run daily, covers package visibility, retention and the access its
deletes need.

### Why `latest` and `prod` are never pushed

Production rolls out images tagged `prod`, and development follows `latest`. A
branch pushing either tag would replace a base deployment instead of running
beside it, so dev-cli accepts only `<route>-<commit12>` tags under the branch
path and push targets that set neither a repository nor fixed tags.

## Who can use a branch

Anyone can use a branch.

- **Administrators.** A branch tenant has none, production administrators
  included, until one is granted with the
  [operator SQL](../architecture/authorization.md#granting-an-administrator)
  for `tadoku/<route>`.
- **Disposable accounts.** To test a signed-in journey on a branch with an API
  overlay, register an account on its account host with a synthetic address on
  a reserved domain. Its email is held rather than sent, and teardown deletes it
  with the tenant.
