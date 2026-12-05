---
title: Frontend linting
description: Oxlint commands, rule ownership, swallowed errors, type-aware coverage, effect exceptions and the CLI acceptance checks.
---

# Frontend linting

Read this when changing frontend lint policy or investigating a lint failure.

`frontend/package.json` defines `lint`, the type-aware `lint:types` and the CLI acceptance checks in `check:lint`. `frontend/.oxlintrc.json` owns fast linting and lists explicit rules rather than an evolving all-rules preset. TypeScript compilation remains the authority for type errors; lint does not replace package typechecks. `frontend/packages/lint/plugin.mjs` holds Tadoku's own rules under the `tadoku` prefix.

## Effects and timers

Product code in webv3, authv2 and `paper-ui` rejects React effects and raw
timers through `paper/no-effect`. A necessary synchronization with the DOM,
browser storage or a clock needs review: keep it with its owning hook or
component, give the `oxlint-disable-next-line paper/no-effect -- <reason>`
exception a specific reason, document timer, observer and subscription cleanup
with the implementation and verify the affected journey.

The editor's language server reports rule violations only; `pnpm lint` also
enforces the suppression policy in `frontend/packages/lint/lint.mjs`.

## Swallowed errors

`tadoku/no-swallowed-errors`, from `frontend/packages/lint/plugin.mjs`, rejects
code that drops an error unseen in every handwritten frontend file except tests:

- a `catch` block with no statements other than `console` calls and a bare
  `return`, counting a block of only comments as empty;
- an inline promise rejection handler, in `.catch` or as `.then`'s second
  argument, that does nothing, only calls `console`, or returns `undefined`,
  `void 0`, `null` or `{}`.

Logging to the console is not handling: visitors don't read it and nothing
collects it. When something the user did fails or doesn't stick, tell them in
plain words what happened and what it means for them, without error codes or
jargon. A failure the page shows as unavailable belongs in the state the page
renders. A failure that only loses part of an action, such as blocked browser
storage, gets a warning toast: Paper's `useToast` in Paper applications, or
`react-toastify` in webv2. A read of a stored preference may fall back to its
default when the write that stores it tells the user. Otherwise rethrow, or let
the error reach a caller that handles it.
`tadoku-lint` rejects any directive that disables this rule.
`eslint/no-empty` covers other empty blocks.

## Type-aware checks

`oxlint-tsgolint` is the pinned type-aware backend; do not also install `tsrs`.
Expand typed lint to a package only after its findings are fixed or explicitly
scoped; never disable unsafe-value checks for a whole application.

## Changing policy

Before changing a rule, add a failing source and a valid control to the CLI
acceptance checks, and run the actual pinned CLI; testing only a config object
does not establish enforcement. After changing config paths or dependencies,
check package and root commands, generated exclusions, filtered fresh installs
and the editor.
