---
sidebar_position: 1
title: System architecture
description: Where leaderboard data is authoritative and which development data is retained without a service.
---

# System architecture

Read this when you change leaderboard storage or development data retention.

## Data

- PostgreSQL is the source of truth for leaderboards; Valkey caches are rebuilt
  whenever their board version is stale. See
  [Leaderboard freshness and worker health](../tadoku-api/jobs-operations.md#leaderboard-freshness-and-worker-health).
- The `keto` database and the `tdk-dev-keto` namespace are retained without a
  service. Their removal requires a separate data-disposition decision; see
  [Development base](../operations/development-base.md#data-safety).
