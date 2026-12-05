---
title: Runtime configuration
description: Tadoku API environment variables, startup and shutdown behavior, authentication wiring, permissions, metrics and production credentials.
sidebar_position: 9
---

# Runtime configuration

Read this when you change startup, an environment variable, authentication
wiring or a provider client.
[Job worker configuration](./worker-configuration.md) covers the job
worker, and [Tenant lifecycle command](./tenant-lifecycle.md) covers
`tadoku-tenant`.

## Environment variables

The struct tags and validation in `services/tadoku-api/cmd/tadoku-api/config.go`
define every variable, its default and its startup checks. Development values
are in `k8s/dev/base/services/tadoku-api.yaml`.

- `services/common/postgresconfig` holds passwords and connection URLs as
  `Secret` values that print `[REDACTED]`. Call `Reveal` only where the
  plaintext goes straight to a provider that requires it: the PostgreSQL pool,
  the migration tool or the SMTP client.
- List in `API_IDENTITY_TRUSTED_PROXY_CIDRS` only proxies whose edge overwrites
  `X-Real-IP`; clients behind an unlisted proxy share its peer-IP login budget.

### Valkey {#valkey-and-leaderboard-caches}

`services/tadoku-api/infra/valkey/README.md` documents the accepted URL
options and how commands, timeouts, cancellation and close behave.

## Startup

Provider availability and cache refresh are not startup or health-check gates,
and startup and health checks never mutate provider state.

## Authentication

[Authorization](../architecture/authorization.md) documents JWT verification, the
ban gate, the checker methods, the administrator callback and their error
responses.

## Metrics

- Do not rename `tadoku_api_proxy_request_duration_seconds` or its labels;
  dashboards depend on them.
- Never use a full tenant key as a metric label; use `tenant_kind`, so test
  tenants cannot create unbounded series.
- Log tenant work with the caller's or job's context so the line carries the
  `tenant` attribute.

## Production credentials

Production runtime credentials have only the grants the application requires,
separate from migration and administrator credentials. Confirm provider TLS,
pooling and connection limits when changing production configuration.
