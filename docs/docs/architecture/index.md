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

Tadoku API (`services/tadoku-api/`) is the only backend; its worker runs the
same code base. The frontends are in `frontend/apps/`. Oathkeeper, Flipt,
PostgreSQL and Valkey are deployed from `k8s/dev/base/`; its
`k8s/dev/base/kustomization.yaml` lists every component.

## Request paths

```text
browser → Talos Envoy edge → shared dev gateway → webv2 / webv3 / authv2
                                               → Oathkeeper → Envoy → Tadoku API
```

- **Browser API calls** pass through Oathkeeper, which replaces the session
  cookie with a signed JWT. See [Authorization](./authorization.md).
- **Service calls** use service JWTs from the Oathkeeper token exchange. See
  [Service-to-service authentication](./service-tokens.md).
- **Branch routing:** Envoy sends each request to a developer's branch overlay
  when one is selected and healthy, and to the base otherwise. See
  [Development environment](../develop/environment.md).

## Data

- PostgreSQL is the source of truth for leaderboards; Valkey caches are rebuilt
  whenever their board version is stale. See
  [Leaderboard freshness and worker health](../tadoku-api/jobs-operations.md#leaderboard-freshness-and-worker-health).
- Nothing recomputes a log's stored `eligible_official_leaderboard` flag in
  bulk: a stale flag is corrected only when the log's contest attachments next
  change.
- The `keto` database and the `tdk-dev-keto` namespace are retained without a
  service. Their removal requires a separate data-disposition decision; see
  [Development base](../operations/development-base.md#data-safety).
