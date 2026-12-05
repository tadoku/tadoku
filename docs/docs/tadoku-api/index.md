---
title: Tadoku API
description: What the Tadoku API service owns, its public API domains, how its code is layered, where its contract and persistence live, and which content is managed in the CMS instead of code.
sidebar_position: 1
---

# Tadoku API

## Public API domains

The public contract is grouped by domain. Each has a filtered view in
the [API reference](../api/index.md).

| Domain | Covers | Features |
| --- | --- | --- |
| Immersion | Logs, contests, registrations, contest event feeds, leaderboards, scoring, languages, user profiles and feature-flag decisions | `logs`, `contests`, `contestevents`, `leaderboard`, `scoring`, `languages`, `profile` |
| Content | Blog posts, CMS pages and announcements | `posts`, `pages`, `announcements` |
| Profile | The administrator user list and user read, and administrator account-deletion requests | `profile` |
| Authorization | The current user's role, role management and the administrator callback | `authz` |
| Identity | Registration, sessions, recovery, profile/password settings, self-service account deletion and the gateway session callback | `identity` |
| Email | Transactional templates, delivery, audited reads and retention | `email` |

## Code ownership

```text
transport/http -> app/api -> features/<feature> -> generated/sqlc/<feature>
app/api and features/<feature> -> domain/<concept>
cmd/tadoku-api constructs and owns the pgx/v5 pool, the Valkey client and the HTTP resources
```

All paths are relative to `services/tadoku-api/`.

| Package | Owns |
| --- | --- |
| `transport/http/` | The router (`router.go`) with standard method/path registrations, request deadlines and health checks; JWT authentication and the ban gate; mapping application errors to HTTP statuses. |
| `app/api/` | API application operations: actor authorization, cross-feature locks and transactions, and composition of feature results. |
| `generated/` | Generated code: sqlc queries per feature (`generated/sqlc/<feature>/`) and HTTP bindings (`generated/openapi/`). |
| `app/permissionmodel/` | The list of every feature's permission namespace, from which composition roots build the permission model. |
| `cmd/tadoku-worker/` | Worker composition root and private health/metrics lifecycle. |
| `app/tenantlifecycle/` and `cmd/tadoku-tenant/` | The owner-only test-tenant lifecycle application and its command; see [Tenant lifecycle command](./tenant-lifecycle.md). |
| `domain/<concept>/` | Business values and pure rules shared by several features. |
| `internal/` | Technical support: errors (`errx`), request identity (`identity`), permission evaluation (`permissions`), feature-flag evaluation (`featureflags`), tenant keys and deployment scoping (`tenant`), business time (`timex`), generated IDs (`uuidx`), callback authentication (`callbackauth`) and test fixtures (`test*`). |
| `infra/` | Infrastructure adapters: PostgreSQL (`postgres`), Valkey (`valkey`), Flipt evaluation and management (`flipt`, `fliptmanagement`), SMTP delivery (`smtp`) and scoring observability (`observability`). |
| `cmd/tadoku-api/` | The composition root: loads configuration, constructs and owns the pool, provider clients and HTTP resources, and wires them into the application. |

The service-token exchange client, the PostgreSQL connection configuration and
the migration commands live in `services/common/` so another backend can use the
same infrastructure contract.

## Contract and persistence

- The canonical OpenAPI contract is `services/tadoku-api/spec/openapi.yaml`,
  generated from the fragments in `services/tadoku-api/spec/openapi/`.
- PostgreSQL holds all application data. Migrations live in
  `services/tadoku-api/migrations/`. Queries live in
  `services/tadoku-api/sql/<feature>/`, and sqlc generates Go code into
  `services/tadoku-api/generated/sqlc/<feature>/`.
- Valkey holds only non-authoritative caches and throttling counters;
  PostgreSQL remains the source of truth.

## CMS-managed content

Public pages such as Contact and About store their HTML in the CMS (`pages` and
`pages_content`, namespace `tadoku`). That copy is edited in the admin CMS only;
see [Contributing workflow](../develop/contributing.md#cms-managed-content).
