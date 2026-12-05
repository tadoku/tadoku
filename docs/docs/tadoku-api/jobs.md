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

A producing feature decides which typed jobs must follow its business writes
and returns them with its result. The application passes them through without
reconstructing payloads, and persists the feature write and every returned job
in one transaction.

A tenant override pauses the base worker for that tenant: add it before
starting a branch worker and remove it only after stopping that worker. See
[Job worker configuration](./worker-configuration.md) for scope selection.

## Define a message

Name a job's exported constant after its full persisted name in PascalCase,
including the version, and keep the version in the payload type name.

The message contract includes its fields, validation, meaning and side effects.
Keep each published version stable. A different interpretation of an existing
field can require a new version even when its JSON shape does not change.

Choose the smallest sufficient facts:

- Use an ID when the handler should read current state.
- Define an explicit snapshot when it needs facts as they were at publication.
  The producing feature copies its data into those fields.
- Use a pure shared domain value when a business concept really belongs to
  multiple features. Move the small value and its rules, not an entire feature
  model or service, into the shared domain.

Keep secrets out of payloads.

### Email message contract

`jobs.SendEmailV1` in `domain/jobs/email.go` carries only the email ID. The
tenant comes from the queue row, and recipients, rendered content and
credentials stay in the email feature.

## Publish atomically

Every caller of a job-producing operation, including worker handlers, enqueues
all returned jobs inside the business write's transaction and propagates
errors from the callback, so business rows and jobs roll back together. Never
enqueue after commit, and report success only after commit succeeds. See
[Transactions](./database.md#transactions).

## Register typed handlers

`registrations` in `app/worker/application.go` lists every executable job with
its execution policy and drives claiming, dispatch, backlog metrics and replay
eligibility. The compiler and `TestNewApplicationRequiresEveryDependency` fail
until a new handler and its dependencies are wired in.

## Execution and failure guarantees

Delivery is at least once: a process can complete an external effect and crash
before recording success. Make effects idempotent, use a stable effect key when
needed, and tolerate reordering; there is no global FIFO guarantee.

Concurrency limits apply per process, so replicas multiply them. Handlers must
bound provider calls and honor cancellation: one that ignores it keeps running
after its lease expires and can run concurrently with its retry. Leases,
retry backoff and the `last_error` codes are in `app/worker/runtime.go` and
`app/worker/dispatch.go`.

## Exercise job effects in end-to-end tests

Prove a job's effect through the real publication and execution path: send the
producer request in a [user journey](./user-journeys.md), run a worker step,
then prove the user-visible effect with a follow-up request or a verify step.
Queue completion alone does not prove the effect. Do not call or mock handlers
directly.

## Add a job

1. Define the value type, constant versioned name and validation in
   `domain/jobs`, and document its idempotency, cancellation and replay
   behavior.
2. Add its handler to `registrations`.
3. Return the typed job from each producing feature and enqueue it in every
   caller's transaction.
4. Release in the order [Migrate a job contract](./jobs-versioning.md)
   describes.
