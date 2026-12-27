# Image Webhook Gateway

This service serializes registry-triggered Argo CD Image Updater
reconciliations for one `ImageUpdater` resource.

## Why it exists

Image Updater acknowledges a webhook before its reconciliation and Git write
finish, so concurrent registry events race and fail with non-fast-forward
pushes. Limiting HTTP concurrency does not help because the connection closes
before the work completes. The gateway instead holds a FIFO slot until the
`ImageUpdater` status reports the reconciliation finished.

## Repeated events

GitHub sends the package event when the tag is pushed, and the registry can
still serve the previous digest for a moment after that. The gateway therefore
forwards each `prod` event a second time, `repeatDelay` (`worker.go`) after its
reconciliation finishes, so Image Updater reads the tag again. The first
delivery is not delayed.

The repeat goes through the same FIFO slot, after every event already in the
queue. The gateway keeps one pending repeat per package: a newer event for the
same package replaces it, and a repeat is never repeated.

## Scope

The gateway serializes only webhook-triggered reconciliations. Image Updater's
native periodic reconciliation, metrics and alerts are independent of the FIFO;
the gateway waits for an active reconciliation it observes but cannot lock Image
Updater's scheduler.

## Deployment

Every `GATEWAY_*` setting in `main.go` is required; the repository provides no
environment defaults. Deployment values belong in the private GitOps repository.

Set `terminationGracePeriodSeconds` above `drainTimeout` in `main.go` plus the
30-second HTTP shutdown, and never run overlapping replicas. A shutdown also
delivers the pending repeats, inside the same `drainTimeout`, so a gateway with
an empty queue can still take a little over `repeatDelay` to stop. A process
or node failure can lose queued events and pending repeats; Image Updater's
periodic reconciliation recovers them.
