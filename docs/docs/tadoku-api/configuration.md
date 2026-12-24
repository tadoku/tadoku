---
title: Runtime configuration
description: Tadoku API environment variables, startup and shutdown behavior, authentication wiring, permissions, metrics and production credentials.
sidebar_position: 9
---

# Runtime configuration

## Environment variables

`tadoku-api --help` lists every variable and its default.

- List in `API_IDENTITY_TRUSTED_PROXY_CIDRS` only proxies whose edge overwrites
  `X-Real-IP`; clients behind an unlisted proxy share its peer-IP login budget.
- `API_IDENTITY_REGISTRATION_LIMIT_DISABLED` lets the browser suites register an
  account per test. Only `.dev/tadoku-api.yaml` sets it; the API refuses to start
  with it in production or without `API_BRANCH`.

## Metrics

The private metrics port (`API_METRICS_PORT`) serves Prometheus metrics and
`net/http/pprof` under `/debug/pprof/`. The public API port never serves pprof.

- Do not rename `tadoku_api_proxy_request_duration_seconds` or its labels;
  dashboards depend on them.
- `tadoku_api_leaderboard_reads_total` counts successful leaderboard reads by
  `outcome` and `tenant_kind`: `hit` served from the cache, `rebuild` loaded
  from PostgreSQL and republished to the cache, `filtered` a language or
  activity filter read from PostgreSQL, and `fallback` read from PostgreSQL
  because the cache read or rebuild failed.
- `tadoku_api_valkey_command_duration_seconds` times every Valkey command the
  API sends, labelled `command` with the lowercased command name. A pipeline is
  one observation named by its first command.

## Production credentials

Production runtime credentials have only the grants the application requires,
separate from migration and administrator credentials. Confirm provider TLS,
pooling and connection limits when changing production configuration.
