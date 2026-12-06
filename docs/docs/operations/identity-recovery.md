---
title: Identity incident recovery
description: When a production incident in sign-in, sessions or account data calls for a revert, which identity data must stay and what a PlanetScale restore costs.
---

# Identity incident recovery

Read this when a production incident in sign-in, sessions or account data might
call for reverting identity changes or restoring identity data. Identity data
lives in the Tadoku API database; see
[Identity accounts and sessions](../tadoku-api/identity.md).
`scripts/ops/identity-db-recovery --help` is the recovery procedure and says who
authorizes each step; `scripts/ops/identity-health` checks the health gates.

## Triggers

Revert only for a real burst of `5xx` answers from identity routes or the
session callback. These are not triggers on their own: a failed sign-in, which
can come from a credential or client problem, `401` answers to guests, a gap in
sparse logs, Argo CD revision drift, or a single failed request.

## Data that must stay

Keep native accounts, sessions, recovery tokens, retained email and access
tokens unless the incident owner authorizes a specific disposition. Never copy
password hashes, email addresses or tokens off the cluster, and never reset or
delete accounts or their history to repair an incident.

## Database recovery

Production runs on PlanetScale Postgres, and Tadoku has no separate backup job;
run `scripts/ops/identity-db-recovery` for coverage, restore and integrity checks.

PlanetScale documents [backups and restores](https://planetscale.com/docs/postgres/backups),
[point-in-time recovery](https://planetscale.com/docs/postgres/backups/point-in-time-recovery),
[role credentials](https://planetscale.com/docs/postgres/connecting/roles) and
[pricing](https://planetscale.com/docs/postgres/pricing). A restore creates a
new, separately billed branch with its own cluster and resets role passwords.
Custom and manual backups can also cost money.
