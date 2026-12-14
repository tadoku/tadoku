---
title: Jobs and worker
description: Typed background jobs, transactional publication, worker handler registration, execution guarantees, retries and leases, and end-to-end tests of job effects.
sidebar_position: 5
---

# Jobs and worker

Read this when adding background work or changing how a job is defined,
published or handled. [Operate jobs and the worker](./jobs-operations.md)
covers worker health, branch runs, retention and replay, and
[Migrate a job contract from v1 to v2](./jobs-versioning.md) covers changing a
stored job contract. Paths on this page are relative to `services/tadoku-api/`.

## Ownership

`loadConfig` in `services/tadoku-api/cmd/tadoku-worker/main.go` selects the
worker's tenant scope: `WORKER_BRANCH` limits it to that branch's tenant.

## Define a message

Name a job's exported constant after its full persisted name in PascalCase,
including the version, and keep the version in the payload type name.

The message contract includes its fields, validation, meaning and side effects.

Keep secrets out of payloads.

### Email message contract

`jobs.SendEmailV1` in `domain/jobs/email.go` carries only the email ID. The
tenant comes from the queue row, and recipients, rendered content and
credentials stay in the email feature.

## Execution and failure guarantees

Delivery is at least once: a process can complete an external effect and crash
before recording success, and there is no global FIFO guarantee.

Concurrency limits apply per process, so replicas multiply them. A handler
that ignores cancellation keeps running after its lease expires and can run
concurrently with its retry. Leases, retry backoff and the `last_error` codes
are in `app/worker/runtime.go` and `app/worker/dispatch.go`.

## Exercise job effects in end-to-end tests

Prove a job's effect through the real publication and execution path: send the
producer request in a [user journey](./user-journeys.md), run a worker step,
then prove the user-visible effect with a follow-up request or a verify step.
Queue completion alone does not prove the effect.
