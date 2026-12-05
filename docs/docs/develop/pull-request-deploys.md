---
title: Pull-request deploys
description: How the deploy label deploys a pull request beside production and tears it down from GitHub Actions, who may use it, the deploy and teardown jobs, the reconciler and the environment secrets.
---

# Pull-request deploys

Read this when a pull request has, or will get, the `deploy` label, when you
change `.github/workflows/pr-branch.yaml` or
`.github/workflows/pr-branch-reconcile.yaml`, or when you are asked to verify a
pull-request branch. [Production branches](./production-branches.md) describes
the images, hosts, tenant and access every production branch shares.

The `deploy` label deploys a pull request into `main` beside production.
`.github/workflows/pr-branch.yaml` authorizes each event on a GitHub-hosted
runner, then deploys the pinned head commit, or tears the branch down, with
dev-cli on the maintainer's homelab runner; the called workflows
`pr-branch-called-deploy.yaml` and `pr-branch-called-teardown.yaml` hold the
job steps. The workflow runs on `pull_request_target`, so `main`'s copy always
judges the event. `.github/workflows/pr-branch-reconcile.yaml` tears down
branches whose pull request is closed or unlabelled, or whose 4-hour expiry
passed.

Every push by an eligible actor to a labelled pull request redeploys it and
renews the expiry. To renew a live branch without a new commit, re-run the pull
request's newest deploy run; `dev up` reuses the same images. Removing the label
and adding it again tears the branch down, then deploys it with a newly
provisioned tenant.

Keep the workflows' security properties: the `authorize` job has no checkout,
cache or action and only `pull-requests: write` and `issues: write`; event
values reach scripts only through `env:`; no job saves a cache or uploads an
artifact, because caches saved from `pull_request_target` would be restored by
`main`; each secret reaches only the steps that need it.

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

The deploy and teardown jobs run in the `prod-branch` environment, usable only
from `main` and without reviewers, on `tadoku-prod-branch`: an ephemeral
homelab runner set, because the cluster API server accepts only allowlisted
addresses. That runner accepts only jobs from `pr-branch.yaml` or
`pr-branch-reconcile.yaml` on `main`, one at a time, and its network allows only
DNS, public HTTPS and public TCP/6379 for the isolation check's Valkey reads.
The homelab repository defines the runner set and its image.

The deploy job brackets `dev up` with the infrastructure repository's
`argocd/scripts/branch-isolation-check.sh`. A failed `dev up` tears nothing
down; push a fix or relabel to retry. An isolation FAIL is the only failure
that tears down, as `torn down by containment`; UNVERIFIED checks are a
warning. There is no fixed limit on concurrent branches; cluster capacity is
the limit.

## The teardown job

The teardown job runs only `main`'s code and finds the branch through its
dev-cli lifecycle marker; without one there is nothing to remove. It cannot
write packages, so when the deployed tenant image is gone the teardown fails
rather than publishing `main`'s tenant code under the pull request's tag. A
failed teardown keeps its marker, and the reconciler retries it.

## The reconciler

`pr-branch-reconcile.yaml` has no GitHub schedule, because GitHub runs this
repository's scheduled workflows hours late; the homelab
`tadoku-pr-branch-reconcile` CronJob dispatches it every 15 minutes, and a
maintainer can dispatch it by hand. It touches only markers of owner `gh` on
`pr-<number>` branches, and it never runs `dev cleanup`, which tears down
expired routes of every owner.

## Environment secrets and variables

The `prod-branch` environment holds every credential the jobs use:

| Name | Kind | Value |
| --- | --- | --- |
| `KUBE_SERVER` | Secret | The cluster API server's `https://` URL |
| `KUBE_CA` | Secret | The cluster CA as base64-encoded PEM: the `ca.crt` data of the ServiceAccount's token Secret, as stored |
| `KUBE_TOKEN` | Secret | The `pr-branch-deployer` ServiceAccount token |
| `ARGOCD_DEPLOY_KEY` | Secret | The private half of a read-only SSH deploy key for the infrastructure repository |
| `FEATURE_FLAGS_TOKEN` | Secret | A fine-grained token with read access to the contents of `tadoku/feature-flags` |
| `DEV_CLI_VERSION` | Variable | A dev-cli release tag |

The ServiceAccount, its permissions and token rotation are documented in the
infrastructure repository's production runbook.
