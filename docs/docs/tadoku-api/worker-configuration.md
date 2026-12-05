---
title: Job worker configuration
description: Where the job worker's settings, tenant scope, private listeners, metrics and email delivery are configured, and the operational rules for them.
sidebar_position: 9.1
---

# Job worker configuration

Read this when you change the job worker's settings, its tenant scope, its
listeners or its metrics. `services/tadoku-api/cmd/tadoku-worker` runs the
worker and loads its `WORKER_*` settings, and development values are in
`k8s/dev/base/services/tadoku-worker.yaml`.

The API and worker must use the same database. Readiness reports whether the
execution loop can operate, not whether jobs succeed, so monitor queued and
failed jobs: queued email and account deletions wait until they complete.

## Worker tenant scope

An empty `WORKER_BRANCH` selects the base worker, which claims every tenant
except those with a `tenant_overrides` row for `WORKER_COMPONENT`. A non-empty
`WORKER_BRANCH` claims only that non-production tenant. Either way, each handler
runs with the tenant persisted on its claimed job, and database helpers never
supply a default tenant.

## Worker metrics

Metrics are served on `WORKER_METRICS_PORT`; their HELP text on `/metrics`
describes each one. Alert on `tadoku_worker_terminal_failures_total`, not
`tadoku_worker_failed_jobs`, which test-tenant teardown and worker overrides
lower.

## Email delivery

Sending is disabled unless `WORKER_EMAIL_ENABLED=true`, and even then only
`tadoku/prod` rows send; every other tenant holds its mail. The settings are in
`services/tadoku-api/cmd/tadoku-worker/email.go`. Production manifests and the
namespace-local Secret prerequisite belong in `tadoku-argocd`; the maintainer
controls activation. See
[Development email](../operations/development-base.md#development-email) and
[Retained email](./email.md).
