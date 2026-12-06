---
title: Job worker configuration
description: Where the job worker's settings, tenant scope, private listeners, metrics and email delivery are configured, and the operational rules for them.
sidebar_position: 9.1
---

# Job worker configuration

`tadoku-worker --help` lists its environment variables and their defaults.

The API and worker must use the same database. Readiness reports whether the
execution loop can operate, not whether jobs succeed, so monitor queued and failed jobs: queued email and account deletions
wait until they complete.

## Worker metrics

Metrics are served on `WORKER_METRICS_PORT`; their HELP text on `/metrics`
describes each one. Alert on `tadoku_worker_terminal_failures_total`, not
`tadoku_worker_failed_jobs`, which test-tenant teardown and worker overrides
lower.

## Email delivery

The settings are in `services/tadoku-api/cmd/tadoku-worker/email.go`.
`WORKER_EMAIL_RENDERER_URL`, the base URL of `tadoku-email`, is required: the
worker does not start without an absolute `http` or `https` URL, because every
tenant's email is rendered before it is held or sent.
`WORKER_EMAIL_RENDERER_TIMEOUT` (default `5s`) bounds each render call; see
[Retained email](./email.md#render-on-the-first-send-attempt).
Production manifests and the namespace-local Secret prerequisite belong in
`tadoku-argocd`; the maintainer controls activation. See
[Development email](../operations/development-base.md#development-email) and
[Retained email](./email.md).
