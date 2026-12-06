---
title: Migrate a job contract from v1 to v2
description: Introducing a new job contract version, deploying consumers before producers, draining and retiring the old version, and rollback compatibility.
sidebar_position: 5.2
---

# Migrate a job contract from v1 to v2

Read this when changing the payload shape, validation or meaning of a stored
job. [Jobs and worker](./jobs.md) covers defining and registering a job.

A versioned name and its payload form a protocol between independently deployed
API and worker images, and stored rows outlive both. Use a new version when the
payload shape, validation or meaning changes. Run both versions while v1 drains.
A worker claims and replays only names it registers, and replay copies the
failed row's payload unchanged.

## Define and register both versions

Keep the v1 handler intact. Define whether v1 and v2 effects can overlap safely
and how idempotency works across them.

**Gate:** both versions can be processed, replay behavior is understood, and
supported producer and worker rollback versions have been identified.

## Deploy consumers, then switch producers

Release the worker that registers v1 and v2 before any producer emits v2, and
verify the running revision processes v2 through a controlled workflow. Then
release the producers that emit v2. Producer replicas still being replaced may
write v1 meanwhile, which is safe while v1 is registered.

**Gate:** `tadoku-worker unsupported` passes in the running worker.

## Drain and retire v1

**Gate:** `tadoku-worker retire-check --type <v1 name>` passes; its `--help`
is the drain, decision and retirement procedure. The rollback conditions below
must also hold.

Delete the v1 `handle` entry, its `registrations` parameter, its type constant
and struct, and its payload golden; deleting the golden makes the pull request
require the `## Retire check` output. Failed v1 rows
remain as history; replaying one later requires releasing a worker that
registers v1 again. An archive or conversion workflow requires its own review
and preserves history and replay lineage.

## Rollback

After producers start writing v2, reverting every consumer to v1 strands v2
rows even if producers have already reverted. Keep a compatible consumer for
every version that remains queued or may still be published. A producer rollback
to v1 is safe only while v1 support remains. These are compatibility conditions,
not permission to perform a rollback.

If draining both versions is insufficient, design a separate reviewed data
conversion with deterministic mapping, running-claim handling, idempotency,
audit lineage and reconciliation.
