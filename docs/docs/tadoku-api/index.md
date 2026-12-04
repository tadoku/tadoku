---
title: Tadoku API
description: What the Tadoku API service owns, its public API domains, how its code is layered, where its contract and persistence live, and which content is managed in the CMS instead of code.
sidebar_position: 1
---

# Tadoku API

Read this when you change backend behavior, the public HTTP contract or the
database schema, and need to know which page covers it.

Tadoku API (`services/tadoku-api/`) is the only backend. It serves every public
HTTP operation, which the gateway exposes under `/api/internal`. A separate
`tadoku-worker` process executes its typed background jobs.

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
| `features/<feature>/` | One feature: a service that owns its business decisions, a repository that queries and maps its rows and, where needed, a cache or store for non-authoritative data. |
| `generated/` | Generated code: sqlc queries per feature (`generated/sqlc/<feature>/`) and HTTP bindings (`generated/openapi/`). |
| `app/worker/` | Typed handlers, registration, bounded execution and feature composition. |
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

## Pages in this section

- [Conventions](./conventions.md): read before adding or changing an
  application operation, a feature service or repository, or a shared domain
  package.
- [Go style](./go-style.md): read before writing or changing any handwritten
  Go, including tests; covers wrapping, blank-line grouping and SQL in Go.
- [Contract and OpenAPI](./contract.md): read before changing
  the OpenAPI contract, a request or response shape, or generated HTTP code.
- [Contest event feeds](./contest-events.md): poll submission changes and read
  current contest log contents for integrations.
- [Database and migrations](./database.md): read before writing a migration,
  changing a SQL query or opening a transaction.
- [Identity accounts and sessions](./identity.md): read before changing account
  or session behavior, recovery or settings.
- [Retained email](./email.md): read before sending email from a business
  operation, inspecting retained email or configuring delivery.
- [Account deletion](./account-deletion.md): read before filing, following or
  replaying an account deletion, or changing how one is filed or executed.
- [Jobs and worker](./jobs.md): read before adding background work or changing
  how a job is defined, published or handled.
- [Operate jobs and the worker](./jobs-operations.md): read before checking
  worker health, running jobs on a branch or replaying failed work.
- [Migrate a job contract from v1 to v2](./jobs-versioning.md): read before
  changing a persisted message version.
- [Testing](./testing.md): read before adding or changing any test; covers
  principles, test infrastructure and repository tests.
- [TLA+ models](./formal-specs.md): read before changing a TLA+ model or code
  that a model describes.
- [HTTP end-to-end tests](./http-e2e.md): read before adding or changing an
  operation's golden cases, fixture tokens, relationships or local identity fixtures.
- [HTTP email gateway fixture](./http-email-gateway.md): read before changing or
  running the email gateway fixture.
- [Scenario fixtures](./scenario-fixtures.md): read before writing an E2E
  scenario that owns its tenants or making an E2E test parallel.
- [User journeys](./user-journeys.md): read before changing a chained user
  journey or its fixtures.
- [Import boundaries](./import-boundaries.md): read before adding an import, a
  package or a feature, or changing Bazel visibility.
- [Runtime configuration](./configuration.md): read before changing startup,
  environment variables, authentication wiring or provider clients.
- [Job worker configuration](./worker-configuration.md): read before changing
  the job worker's settings, tenant scope, listeners or metrics.
- [Tenant lifecycle command](./tenant-lifecycle.md): read before changing test
  tenant provisioning, teardown or worker overrides.

Access rules for operations are documented in
[Authorization](../architecture/authorization.md).
