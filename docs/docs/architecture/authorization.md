---
sidebar_position: 3
title: Authentication and authorization
description: How Tadoku API authenticates gateway JWTs, admits requests on every tenant, checks tenant-scoped administrator and ban permits stored in PostgreSQL, decides who sees private contests and restricts shared-data writes to production.
---

# Authentication and authorization

Read this when you add or change an operation's access rules, work with administrator or ban roles, or debug a 400, 401, 403 or 503 from Tadoku API.

The public contract is in the [Authorization API reference](../api/authorization/authz-api);
its source is the fragments in `services/tadoku-api/spec/openapi/`, bundled into
`services/tadoku-api/spec/openapi.yaml`.

## Authentication and authorization

- **Identity:** Oathkeeper replaces the native session with an RS256 JWT whose
  `sub` is the account UUID, or `guest`, and whose signed `tenant` claim is
  `tadoku/prod`, or `tadoku/<route>` when a trusted branch selection reaches
  Oathkeeper. The edge removes client branch headers, so only branch hosts and
  in-cluster callers forwarding the selection choose a test tenant; production
  Oathkeeper signs an empty, rejected tenant for a malformed route.
- **Permissions** record who is an administrator and who is banned in each
  tenant. They are read on every request that needs them, never cached and
  never put in the token.

## Email access tokens

Only the email list and detail routes accept tenant access tokens; the backend
verifies them in `services/tadoku-api/features/authz/tokens/`, and proxy
admission never grants email access. See
[Tenant lifecycle command](../tadoku-api/tenant-lifecycle.md#email-access-tokens)
for issuance and revocation.

## Identity reads

Profile and moderation read accounts through `identity.Reader`. Read access
does not authorize shared provider mutations.

## Permission model

Features define permissions as [Permission model](./permission-model.md)
describes; `services/tadoku-api/features/authz/authz_permissions.go` defines
the `app` namespace with its `admins` and `banned` relations. Nothing is
inherited between tenants: a test or branch tenant starts with no
administrators and no bans. The API can ban and unban, but no API grants
`admins`.

### Granting an administrator

Grant or revoke an administrator in a deployed environment with operator SQL
as the runtime role, setting the tenant inside the transaction as
[Tenancy](../tadoku-api/database.md#tenancy) requires. A banned user cannot be
made an administrator: the grant inserts nothing while a `banned` relationship
exists. To grant a production administrator:

```sql
begin;
select set_config('tadoku.tenant', 'tadoku/prod', true);
select deletion_locked_at, deleted_at from users where id = '<lowercase user UUID>' for update;
-- If either value is set, the account is being deleted: run rollback; instead.
insert into permission_relationships (tenant, object_type, object_id, relation, subject_type, subject_id)
select current_setting('tadoku.tenant'), 'app', 'root', 'admins', 'user', '<lowercase user UUID>'
where not exists (
  select from permission_relationships
  where tenant = current_setting('tadoku.tenant')
    and object_type = 'app'
    and object_id = 'root'
    and relation = 'banned'
    and subject_type = 'user'
    and subject_id = '<lowercase user UUID>'
);
-- INSERT 0 1: granted. INSERT 0 0: nothing was granted because the user is banned; roll back.
commit;
```

Lock the `users` row first, as role updates do, so a concurrent deletion or
ban serializes with the grant. To grant a banned user, unban them first through
`PUT /authz/users/{id}/role` or, with no other administrator, the unban block
below. A duplicate key error means the user is already an administrator; roll
back.

To revoke one:

```sql
begin;
select set_config('tadoku.tenant', 'tadoku/prod', true);
delete from permission_relationships
where tenant = current_setting('tadoku.tenant')
  and object_type = 'app'
  and object_id = 'root'
  and relation = 'admins'
  and subject_type = 'user'
  and subject_id = '<lowercase user UUID>';
commit;
```

To unban a user without another administrator:

```sql
begin;
select set_config('tadoku.tenant', 'tadoku/prod', true);
select id from users where id = '<lowercase user UUID>' for update;
delete from permission_relationships
where tenant = current_setting('tadoku.tenant')
  and object_type = 'app'
  and object_id = 'root'
  and relation = 'banned'
  and subject_type = 'user'
  and subject_id = '<lowercase user UUID>';
commit;
```

Unlike the API, the unban writes no `moderation_audit_log` entry.

These blocks name the tenant only in `set_config`; for a production branch
tenant, use its key instead of `tadoku/prod`. Development branch tenants get
Dev Admin from `tadoku-tenant development-accounts`; see
[Development data](../develop/development-data.md#branch-tenants).

## Request pipeline

Every business route passes JWT authentication
(`services/tadoku-api/transport/http/authentication.go`), then the tenant
admission and ban gate (`services/tadoku-api/transport/http/banned_users.go`).
Code after authentication reads the parsed `identity.Actor` and tenant from the
context and never re-parses the token.

Every tenant admits requests by the same rules, so test tenants are open to
anonymous visitors and to signed-in users without any grant. A confirmed ban
returns an empty `403`, also for administrators, except on
`GET /authz/current-user/role`. A failed ban lookup leaves the ban state
unknown: read-only operations still run, and strict checks return `503`.

Public `/api/internal/identity/*` gateway rules use only the anonymous
authenticator, so a banned account can read its session and log out. Do not
exempt identity paths from the backend ban middleware instead.

## Checks in application operations

Application operations in `services/tadoku-api/app/api/` own actor
authorization; no HTTP middleware enforces administrator access. They call
`*permissions.Checker` in `services/tadoku-api/internal/permissions/checker.go`
and `*authz.Roles` in `services/tadoku-api/features/authz/roles.go`.

- `RequireAuthenticatedAllowingUnknownBan` is for read-only operations only;
  mutations must never use it.
- Feature services may inspect permissions only to expand behavior inside an
  operation the application has already authorized, and never repeat the ban
  gate.
- `authz.Roles.UserRoles` reports other users' roles and never authorizes the
  actor.

## Private contests

A private contest is unlisted: reads by ID ignore privacy, and only listings
hide it from users other than its owner and administrators. The contests
service in `services/tadoku-api/features/contests/` decides visibility.

## Shared data

`languages` and the `tenants` registry have no tenant scope: every tenant reads
the same rows. Only `tadoku-tenant` writes the registry. Operations that write
shared data call `RequireProductionAdmin`, so an administrator acting through a
test tenant receives `403`; row-level security also rejects `languages` writes
from other tenants.

## Oathkeeper administrator callback

Operator routes, such as the Flipt UI, require a native session; Oathkeeper
then asks `POST /authz/internal/v1/proxy/admin-check` whether the subject is an
administrator in `tadoku/prod`. The callback bypasses the JWT and ban pipeline
and accepts only the shared `API_OATHKEEPER_AUTHZ_TOKEN` bearer.

## Error to HTTP status mapping

`errorStatus` in `services/tadoku-api/transport/http/errors.go` maps
`services/tadoku-api/internal/errx/` kinds and context errors (`504` for an
exceeded deadline, `499` for a client cancel) to statuses;
`services/tadoku-api/transport/http/authentication.go` writes the
authentication failures (`400`, `401`, `421`, `503`).

## Seeding an administrator in development

`make dev-seed` (`scripts/dev/seed-db.sh`) grants Dev Admin `admins` in
`tadoku/prod`. It fails without a grant when Dev Admin is banned or their
account deletion is filed; unban them through `PUT /authz/users/{id}/role` or
the [unban block](#granting-an-administrator) and rerun. A deletion cannot be
undone. See [Development data](../develop/development-data.md#seed-data) for
the fixture accounts and reruns.
