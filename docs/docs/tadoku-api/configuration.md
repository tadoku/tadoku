---
title: Runtime configuration
description: Tadoku API environment variables, metrics, production credentials and provider connections.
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
- The scoring engine scores every log. The API ignores the retired
  `API_SCORING_ENGINE_ENABLED`.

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
- `tadoku_api_scoring_log_inputs_total` counts each completed log scoring call
  on create or update, before the write commits. Its labels are `tenant_kind`
  and `outcome`. A platform rule with a zero rate counts as `matched`. Only
  inputs without a matching platform base rule count as `unmatched`.
  Previews and individual contest scores do not increment the counter.
- `tadoku_api_valkey_command_duration_seconds` times every Valkey command the
  API sends, labelled `command` with the lowercased command name. A pipeline is
  one observation named by its first command.

## Production credentials

Production runtime credentials have only the grants the application requires,
separate from migration and administrator credentials.

## Provider connections

Set the PostgreSQL host and port to the provider's direct or pooled endpoint.
Both ports default to `5432`. Set each TLS mode to match the endpoint's
requirements.

| PostgreSQL setting | API | Worker |
| --- | --- | --- |
| Host | `API_POSTGRES_HOST` | `WORKER_POSTGRES_HOST` |
| Port | `API_POSTGRES_PORT` | `WORKER_POSTGRES_PORT` |
| TLS mode (required) | `API_POSTGRES_SSLMODE` | `WORKER_POSTGRES_SSLMODE` |
| Pool limit per process | `API_POSTGRES_MAX_CONNECTIONS` | `WORKER_POSTGRES_MAX_CONNECTIONS` |

Each pool defaults to 4 connections and accepts a limit of 1 through 32.
Multiply each limit by its peak replica count, then add the two results.
For example, three API replicas and two worker replicas at the defaults can
open up to 20 connections. Keep the total below the provider's connection
limit for that endpoint, leaving room for migrations and other clients.

Set `API_VALKEY_URL` to a single standalone Valkey endpoint. Use `valkeys://`
for TLS.
