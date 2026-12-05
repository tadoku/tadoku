---
title: Production branches
description: How a runtime branch is deployed beside production with dev-cli production mode, which images and hosts it uses, who can use it and how it is torn down and expires.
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

## What can be deployed

- **Runtime branches only.** A branch that changes
  `services/tadoku-api/migrations/` is refused. Ship the migration through the
  normal release first, as described in [Database](../tadoku-api/database.md).
- **Pushed, clean commits.** dev-cli refuses a dirty tree or an unpushed `HEAD`.
- **Affected deployables**, selected as in
  [development](./environment.md#which-services-start).
- **No live edits.** `dev up` deploys and exits. Push a new commit and rerun
  `dev up` to change the branch.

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

## Routes, tenants and hosts

A route identifies one branch deployment. It has the form
`<owner-prefix>-<branch-slug>-<8 hex>`.

| Item | Value |
| --- | --- |
| Test tenant | `tadoku/<route>` |
| App host | `<route>.preview.tadoku.app` |
| Webv3 host | `<route>.next.preview.tadoku.app`, with administration at `/admin` |
| Account host | `<route>.account.preview.tadoku.app` (authv2) |
| API | The branch host's `/api/internal` path |
| Expiry | 4 hours after `dev up`; rerunning `dev up` renews it |

Each branch host serves the branch's overlay for a deployable it deployed and
the production base for every other one; a branch without an API overlay calls
the production API under the branch tenant. The
[routing headers](./environment.md#routing-headers) are emitted here as well.
Sessions are per tenant; see
[Sessions and cookies](../tadoku-api/identity.md#sessions-and-cookies).
[Tenant lifecycle command](../tadoku-api/tenant-lifecycle.md) documents what
provisioning copies into the tenant.

## Who can use a branch

Anyone can use a branch; see
[Authorization](../architecture/authorization.md#request-pipeline) for the
admission rules.

- **Administrators.** A branch tenant has none, production administrators
  included, until one is granted with the
  [operator SQL](../architecture/authorization.md#granting-an-administrator)
  for `tadoku/<route>`.
- **Test accounts.** Pull-request deploys create none. For a branch the
  maintainer deploys by hand, the maintainer's private tooling registers
  reader, admin and outsider accounts; their passwords exist only in the
  maintainer's local accounts file.
- **Disposable accounts.** To test a signed-in journey on a branch with an API
  overlay, register an account on its account host with a synthetic address on
  a reserved domain. Its email is held rather than sent, and teardown deletes it
  with the tenant.

## Teardown and expiry

The maintainer runs `dev down` to remove a branch and its tenant data.
Production data, accounts and base deployments are untouched.

When a branch expires, a cluster CronJob scales its Deployments to zero; it
deletes nothing. A maintainer branch keeps its tenant data and routes until
`dev down`, or until a later production `dev up` tears down expired routes of
every owner. A pull-request branch is torn down by the
[reconciler](./pull-request-deploys.md#the-reconciler) after it expires.
