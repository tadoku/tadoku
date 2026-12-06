---
title: Pull-request deploys
description: How the deploy label deploys a pull request beside production and tears it down from GitHub Actions, who may use it, the deploy and teardown jobs, the reconciler and the environment secrets.
---

# Pull-request deploys

Read this when a pull request has, or will get, the `deploy` label, when you
change `.github/workflows/pr-branch.yaml` or
`.github/workflows/pr-branch-reconcile.yaml`, or when you are asked to verify a
pull-request branch. [Production branches](./production-branches.md) describes
the images and access every production branch shares.

## Who is eligible

The pull request's author, the event's sender and `github.triggering_actor`
must each have the `admin` or `maintain` role. The deploy job holds production
credentials and runs the pull request's own Bazel files and build scripts, and
its token can push to any package the repository can write, release packages
included; the isolation `images` check reports a changed `:prod` digest.

## Decisions

The `authorize` job refuses forks, closed pull requests, ineligible actors,
changes under `services/tadoku-api/migrations/` (ship the migration through the
normal release first) and change sets it cannot list completely. Every refusal
removes the `deploy` label; a refused push or reopen also tears down. Removing
the label, or closing or merging the pull request, always tears down. The
workflow keeps one pull-request comment, marked `<!-- tadoku-pr-branch -->`,
with the current state.

## The deploy job

The `prod-branch` environment is usable only from `main`, without reviewers;
that is a GitHub setting, not checked here. `tadoku-prod-branch` is an ephemeral
homelab runner set, because the cluster API server accepts only allowlisted
addresses. That runner accepts only jobs
from `pr-branch.yaml` or `pr-branch-reconcile.yaml` on `main`, one at a time,
and its network allows only DNS, public HTTPS and public TCP/6379 for the
isolation check's Valkey reads.
The homelab repository defines the runner set and its image.

## The teardown job

The teardown job finds the branch through its dev-cli lifecycle marker;
without one there is nothing to remove. When the deployed tenant image is gone
the teardown fails rather than rebuilding it. A failed teardown keeps its
marker, and the reconciler retries it.

## The reconciler

The homelab `tadoku-pr-branch-reconcile` CronJob dispatches
`pr-branch-reconcile.yaml` every 15 minutes, because GitHub runs this
repository's scheduled workflows hours late; a maintainer can dispatch it by
hand.
