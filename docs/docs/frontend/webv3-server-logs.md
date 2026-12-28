---
title: Webv3 server logs
description: The structured JSON log lines Webv3's server writes for upstream failures, rendering errors, errors browsers report and slow upstream calls and responses, their fields, which statuses count as failures, what they can never contain, the request deadline and the signed-out read cache.
---

# Webv3 server logs

Read this when you record a failure or a slow call on Webv3's server or query its logs.

`frontend/apps/webv3/src/lib/log.server.ts` writes one JSON line to stdout per
upstream failure, server rendering error, browser error report and slow call,
plus a startup marker; its `LogLine` type describes each field. All lines use
the field names of Tadoku API's `log/slog` JSON handler
(`services/tadoku-api/transport/http/observability.go`), so one Loki query reads
both; keep them aligned when you add a field.

Server-side events copy only named, typed fields, so they never carry cookies, tokens,
request bodies, URLs or error messages; keep it that way. Every upstream call
sends the request's ID as `X-Request-Id`, which the API logs as its
`correlation_id`; `frontend/apps/webv3/server/plugins/request-log.ts` assigns it.

## Upstream failures

Every API call takes its options from `sessionRequest` or `publicReadRequest` in
`frontend/apps/webv3/src/lib/session.server.ts`, which name the operation.
Statuses that adapters turn into an
answer the page explains are not recorded; an outdated build's 409 records
nothing ([status codes](webv3-status-codes.md)). The framework also writes its
own unstructured errors to stderr; that stream is outside this contract.

## Browser errors

`frontend/apps/webv3/src/lib/client-errors.ts` reports errors only the page can
see to `POST /client-error`
(`frontend/apps/webv3/server/routes/client-error.post.ts`). Anyone can call that
route, so the server, not the browser, validates, rate-limits and redacts
reports. The message and stack are browser text and can still quote page
content.

A failure the page handled and told the visitor about is reported with kind
`handled` and logged as a WARN; every other kind is an ERROR. Authv2 sends its
handled failures to the same route on the web host, from
`frontend/apps/authv2/src/lib/client-errors.ts`; their messages start with
`Account:`, because their paths are the account host's. A branch's bare web
host serves only `/api/internal`, so on a dev-cli branch they go unrecorded.

A browser that fails the same way on every action, such as one that blocks
storage, logs one line per page load: a page load sends each message once and
at most five reports. The route also writes at most 120 lines a minute per
replica.

## Querying

Production and its production branches run on the `lke-prod` cluster, whose pod
logs reach the homelab Loki with each JSON line in the record's `body`.
Development-cluster logs, dev-cli branches included, do not reach it. Webv3's
records for the canonical deployment:

```logql
{k8s_cluster_name="lke-prod", service_namespace="tdk-prod-frontend-webv3", service_name="frontend-webv3"}
  |~ "upstream_failure|ssr_error"
  | json body="body" | line_format "{{.body}}" | json
```

Slow calls use the same selector with `|~ "slow_upstream|slow_request"`; join a
slow page to its slow reads on `correlation_id`.

Browser errors, grouped by kind and message:

```logql
sum by (error_type, error) (count_over_time(
  {k8s_cluster_name="lke-prod", service_namespace="tdk-prod-frontend-webv3", service_name="frontend-webv3"}
    |= "client_error"
    | json body="body" | line_format "{{.body}}" | json | event="client_error" [1h]))
```

Tadoku API's lines use `service_namespace="tdk-prod-tadoku-api"` and
`service_name="tadoku-api"` with the same parsing.

## Request deadline

Every GET request has an overall deadline for its upstream calls, set in
`frontend/apps/webv3/src/lib/session.server.ts`. Calls still running at the
deadline are aborted and recorded as `timeout` failures, and the page renders
those sections as failed.

## Signed-out read cache

`publicReadRequest` answers a public read from a short in-process cache when the
request carries no Tadoku session cookie. Use it only for reads whose answer does
not depend on the viewer. A signed-out page can therefore start from a slightly
stale read.
