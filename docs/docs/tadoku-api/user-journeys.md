---
title: User journeys
description: How Tadoku API user journeys chain real requests against one reset or their own scenario tenants to prove the important user flows, and how steps, cast members, time and goldens work.
sidebar_position: 7
---

# User journeys

Read this when you add or change a journey step in `services/tadoku-api/e2e/`
or its fixtures under `services/tadoku-api/e2e/testdata/journeys/`. The general
test principles are in [Testing](./testing.md), and single-request golden cases
are in [HTTP end-to-end tests](./http-e2e.md).

A user journey chains requests against one reset, so every state after its
first step comes from the API itself: write and read paths must agree without a
handwritten seed between them, business time can move between steps, and one
user can observe another's writes. Journeys keep the functionality users expect
working, so cover every important user journey in the application.

A journey that must use a value only the API generates, such as a session
cookie or a recovery link, cannot keep its responses in golden files. Write it
as a Go scenario test named `Test<Name>Journey` instead: send each request
through the scenario's helpers, read a generated value from the response or the
database, and compare every read's complete response body. Seed another
tenant mid-journey only with a value an earlier step returned, such as a
registered account's ID. Put it in a `<domain>_<name>_journey_test.go` file;
`rg -l 'func Test\w+Journey\(' services/tadoku-api/e2e` finds these.

### Steps

- A request step's optional `others` map replays the same request as other
  members and checks only their status. Add replays only where they add
  information: identities that must be rejected on mutating steps, `banned`
  included, and a second user only to observe limited visibility of a resource.
- Reserve verify steps for effects no endpoint exposes, such as soft deletes,
  job rows and audit entries; API-observable persistence belongs in the next
  request or a repository test.
- Verify queries select only application-supplied columns; database-defaulted
  IDs and `now()` timestamps are not deterministic.

### Reset and time

- A serial journey is reset once, with no resets between steps; see
  [Relationship files](./http-e2e.md#relationship-files). A journey may seed an
  external cache or install a fault after reset; it removes a fault in cleanup.

### Tenant isolation

Flipt evaluation and management in journeys use the suite's tenant-aware
protocol fixture, so they verify application routing and independent flag
state, not the Flipt server's storage or SDK snapshot behavior. Those boundaries
require separate real-provider verification.

### Regenerating journey goldens

`-update-goldens` also covers journey `golden.http` and `verify.json` files but
never creates a missing file, so add empty placeholders before recording a new
journey.
