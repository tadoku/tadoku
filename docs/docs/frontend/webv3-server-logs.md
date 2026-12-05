---
title: Webv3 server logs
description: The structured JSON log lines Webv3's server writes for upstream failures, rendering errors, errors browsers report and slow upstream calls and responses, their fields, the slow thresholds, which statuses count as failures, what they can never contain, the request deadline and the signed-out read cache.
---

# Webv3 server logs

Read this when you record a failure or a slow call on Webv3's server or query its logs.

`frontend/apps/webv3/src/lib/log.server.ts` writes one JSON line to stdout per
upstream failure, server rendering error, browser error report and slow call,
plus a startup marker. All lines use the field names of Tadoku API's `log/slog`
JSON handler (`services/tadoku-api/transport/http/observability.go`), so one
Loki query reads both; keep them aligned when you add a field.

| Field | Value |
| --- | --- |
| `time`, `level`, `msg` | As slog writes them; `msg` is a fixed string per event |
| `event` | `upstream_failure`, `ssr_error`, `client_error`, `slow_upstream`, `slow_request` or `startup` |
| `correlation_id` | The request's ID |
| `host` | The API gateway host this request reads from |
| `operation` | The generated API operation that failed or was slow |
| `status` | The HTTP status, when there is one |
| `latency` | The upstream call's or response's duration in integer nanoseconds, as slog encodes a `time.Duration` |
| `handler` | What answered a slow response: `router` for a page, `serverFn` for a server function, `nitro` for anything else, such as a Nitro route or a static file |
| `error_type` | `http_status`, `invalid_response`, `timeout` or `network` for an upstream failure; the error's class for a thrown server error, or `other` for a class outside the sink's list; the report's kind for a browser error |
| `issue_paths` | The first 20 Zod issue paths of an invalid response, as dotted paths; `$` is the response root |
| `path` | A slow response's request path, or a browser error's page path, never with its query |
| `error`, `stack`, `build_id`, `user_agent` | A browser error's message, stack, build (`VITE_BUILD_ID`, the image's commit) and browser; see [Browser errors](#browser-errors) |

Server-side events copy only named, typed fields, so they never carry cookies, tokens,
request bodies, URLs or error messages; keep it that way. Every upstream call
sends the request's ID as `X-Request-Id`, which the API logs as its
`correlation_id`; `frontend/apps/webv3/server/plugins/request-log.ts` assigns it.

## Upstream failures

Every API call takes its options from `sessionRequest` or `publicReadRequest` in
`frontend/apps/webv3/src/lib/session.server.ts`, which name the operation.
`log.server.ts` registers the only error interceptor on the generated client,
so adapters record nothing themselves. Statuses that adapters turn into an
answer the page explains are not recorded; an outdated build's 409 records
nothing ([status codes](webv3-status-codes.md)). The framework also writes its
own unstructured errors to stderr; that stream is outside this contract.

## Slow calls

`slow_upstream` and `slow_request` record calls that succeeded but took long;
the thresholds are constants in `log.server.ts`. Tadoku API answers a read in
milliseconds, so the upstream threshold sits well below the
[request deadline](#request-deadline) and still flags degradation.

## Browser errors

`frontend/apps/webv3/src/lib/client-errors.ts` reports errors only the page can
see to `POST /client-error`
(`frontend/apps/webv3/server/routes/client-error.post.ts`). Anyone can call that
route, so the server, not the browser, validates, rate-limits and redacts
reports. The message and stack are browser text and can still quote page
content.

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
