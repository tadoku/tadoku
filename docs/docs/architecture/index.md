---
sidebar_position: 1
title: System architecture
description: The components of the Tadoku development environment, how browser and service requests reach them, and where each one is defined in the repository.
---

# System architecture

Read this when you need a map of the running system before changing a service,
a route, a frontend or the development environment.

This page describes the development environment on `homelab-talos-dev`, defined in
`k8s/dev/base/`. Production is deployed from a private repository and is not
documented here.

## Components

| Component | Role | Defined in |
| --- | --- | --- |
| Tadoku API | Serves every public HTTP operation and publishes typed jobs in the business transaction. | `services/tadoku-api/`, `k8s/dev/base/services/tadoku-api.yaml` |
| Tadoku worker | Executes registered jobs and composes feature operations. | `services/tadoku-api/cmd/tadoku-worker/`, `k8s/dev/base/services/tadoku-worker.yaml` |
| webv2 | Main site: logging, contests, leaderboards and content | `frontend/apps/webv2/`, `k8s/dev/base/frontend-webv2/` |
| webv3 | Main site's successor, and administration, moderation and CMS at `/admin` | `frontend/apps/webv3/`, `k8s/dev/base/frontend-webv3/` |
| authv2 | Account app: login, registration, recovery and Settings through the identity API | `frontend/apps/authv2/`, `k8s/dev/base/frontend-authv2/` |
| Ory Oathkeeper | Access proxy for API and operator routes; issues user and service JWTs | `k8s/dev/base/oathkeeper/` |
| token-reflector | Publishes the Kubernetes service-account JWKS and returns exchanged service tokens | `services/token-reflector/` |
| Flipt | Feature flags | `k8s/dev/base/flipt/`, `feature-flags.contract.json` |
| PostgreSQL | Tadoku API database in an operator-managed server | `k8s/dev/base/data/postgres.yaml` |
| Valkey | Caches and throttling counters; PostgreSQL stays the source of truth | `k8s/dev/base/data/cache.yaml` |

Components run in `tdk-dev-*` namespaces; the API and worker share
`tdk-dev-tadoku-api`, and PostgreSQL and Valkey share `tdk-dev-data`.
`tdk-dev-routing` attaches the application routes to the platform Envoy Gateway.

## Request paths

```text
browser → Talos Envoy edge → shared dev gateway → webv2 / webv3 / authv2
                                               → Oathkeeper → Envoy → Tadoku API
```

- **Browser API calls** go to `/api/internal/<domain>/…` on the main host.
  Oathkeeper checks the native session cookie with Tadoku API or accepts an
  anonymous request, replaces it with a signed JWT (`id_token` mutator) and forwards to Tadoku API.
  Tadoku API verifies that JWT against Oathkeeper's JWKS and rejects banned
  users before any operation runs. See
  [Authorization](./authorization.md).
- **Service calls** use short-lived service JWTs from the Oathkeeper token
  exchange. Tadoku API uses them to reach Flipt. See
  [Service-to-service authentication](./service-tokens.md).
- **Operator routes** such as the Flipt UI on `flags.tadoku.dev.lab` require a
  native session, and Oathkeeper asks Tadoku API whether that user is an
  administrator in `tadoku/prod`.
- **Branch routing:** Envoy sends each request to a developer's branch overlay
  when one is selected and healthy, and to the base otherwise. See
  [Development environment](../develop/environment.md).

## Data

- Tadoku API owns the application schema. Its migrations live in
  `services/tadoku-api/migrations/` and run as Argo CD sync hooks before the API
  starts.
- PostgreSQL is the source of truth for leaderboards. Valkey holds sorted-set
  caches of the unfiltered leaderboards, each built from a board version that
  PostgreSQL triggers raise with every write. A read serves a cached board only
  when it was built from the current version, and rebuilds it otherwise, so a
  served board reflects every committed write. See
  [Leaderboard freshness and worker health](../tadoku-api/jobs-operations.md#leaderboard-freshness-and-worker-health).
- Filtered requests, cache misses and cache errors read a leaderboard from
  PostgreSQL; other requests read a page from Valkey. Contest boards and
  official boards, yearly and global, each have one statement in
  `services/tadoku-api/sql/leaderboard/leaderboard.sql` that decides who is on
  the board, with optional filters. It both rebuilds the cache and serves the
  PostgreSQL reads, so cached and filtered views list the same users.
- A log counts on the official boards when its `eligible_official_leaderboard`
  is set. Every request that attaches or detaches a live user's log, including
  a registration that drops a language, recomputes that flag in the same
  transaction from whether an official contest is still attached. Nothing
  recomputes stored
  flags in bulk: a stored flag is corrected only when its log's attachments
  next change.
- Both paths order a board by score descending, then user ID descending, so
  pages from either store line up: Valkey's sorted set does so for cached
  pages, and `pageOf` in
  `services/tadoku-api/features/leaderboard/leaderboard_service.go` for
  PostgreSQL rows. `buildEntries` in the same file assigns competition ranks
  and tie flags for both.
- Administrator and ban relationships are tenant-owned rows in the Tadoku API
  database; see [Authorization](./authorization.md#permission-model).
- The `keto` database and the `tdk-dev-keto` namespace are retained without a
  service. Their removal requires a separate data-disposition decision; see
  [Development base](../operations/development-base.md#data-safety).

## Where to go next

- [Module design](./module-design.md) for deep modules and information hiding
- [Tadoku API](../tadoku-api/index.md) for the backend
- [Frontend overview](../frontend/index.md) for the applications and design systems
- [Development environment](../develop/environment.md) to run and verify a branch
- [API reference](../api/index.md) for the public HTTP contract
