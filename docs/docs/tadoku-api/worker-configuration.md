---
title: Job worker configuration
description: Where the job worker's settings, private listeners, metrics, email delivery and Discord notices are configured, and the operational rules for them.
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

## Discord notices

`WORKER_DISCORD_WEBHOOK_URL` is the webhook of the Discord channel that
receives deploy notifications; only the worker holds it. Creating an
[OAuth app](../architecture/oauth.md) in the production tenant enqueues
`oauth.announce_app.v1` in the same transaction; test tenants enqueue nothing.
The worker posts the app's name, owner, scopes and kind as literal text that
mentions no one, retrying a failed post like any other job. Without the
setting a notice completes without a post, so development and branch workers
never need it.
Production manifests and the Secret belong in `tadoku-argocd`.
