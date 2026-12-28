---
title: Frontend linting
description: Rule ownership, swallowed errors, effect exceptions, module mocks and the CLI acceptance checks.
---

# Frontend linting

Read this when changing frontend lint policy or investigating a lint failure.

`frontend/.oxlintrc.json` and the configs it extends own fast linting. `frontend/packages/lint/plugin.mjs` holds Tadoku's own rules under the `tadoku` prefix.

## Effects and timers

A necessary synchronization with the DOM, browser storage or a clock needs
review: keep it with its owning hook or component, give the
`oxlint-disable-next-line paper/no-effect -- <reason>` exception a specific
reason. A timer, observer or subscription started
outside an effect, such as in an event handler, says in a comment where it is
stopped; `paper/effect-cleanup` checks only effects.

Hook rules fail lint: `react/rules-of-hooks`, `react/exhaustive-deps` and every
enabled `hooks-compat` rule. `react/only-export-components` only warns, because it
protects hot reload during development and nothing in production.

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
storage, gets a warning toast: Paper's `useToast`. Report that failure too, so
the server logs it as a `handled` browser error: Webv3 calls
`reportClientError('handled', …)` and Authv2 `reportHandledFailure(webUrl, …)`,
each from its app's `src/lib/client-errors.ts`, with a fixed message that names
what failed followed by the error. A read of a stored preference
may fall back to its default when the write that stores it tells the user.
Otherwise rethrow, or let the error reach a caller that handles it.
`tadoku-lint` rejects any directive that disables this rule.
`eslint/no-empty` covers other empty blocks.

## Module mocks

`eslint/no-restricted-properties` rejects `vi.mock` and `vi.doMock`: test the
real modules, end to end in an app's `e2e/` or through a package's exports.
`vi.stubGlobal` stays allowed for fakes at the network boundary, such as
`fetch`.

## Changing policy

Before changing a rule, add a failing source and a valid control to the CLI
acceptance checks, and run the actual pinned CLI; testing only a config object
does not establish enforcement. The stock type-aware rules in
`frontend/.oxlintrc.types.json` need no such cases: `pnpm lint:types` runs them.
After changing config paths or dependencies, check the editor integration.
