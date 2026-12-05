---
title: Database migration recovery
description: Rules for recovering a failed Tadoku API migration that scripts/ops/migration-incident does not check yet.
---

# Database migration recovery

Read this when Tadoku API's Argo CD migration Job fails and
`schema_migrations.dirty` is `true`. `scripts/ops/migration-incident --help`
is the procedure; these rules are the parts it does not check yet.

## Development migration branches

See
[Migration branches](../develop/development-data.md#migration-branches) for the
profile. Fix forward.

Do not point the branch task or a recovery Job at shared `tadoku`, copy
production credentials, run down migrations, or erase the retained database as
a retry shortcut. Removing the database requires the approval in
[Development base data safety](./development-base.md#data-safety).

## Down migrations

Prefer a forward fix. Do not run destructive down migrations during an
incident.
