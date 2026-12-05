---
title: Frontend linting
description: Oxlint commands, rule ownership, swallowed errors, type-aware coverage, effect exceptions and the CLI acceptance checks.
---

# Frontend linting

Read this when changing frontend lint policy or investigating a lint failure.

Run commands from `frontend/` after `pnpm install --frozen-lockfile`.

| Command | Coverage |
| --- | --- |
| `pnpm lint` | Handwritten frontend applications, packages and scripts |
| `pnpm --filter <package> lint` | That package, with the same shared configuration |
| `pnpm lint:types` | Type-aware checks of API-client integration code and tests |
| `pnpm check:lint` | Real CLI acceptance checks with rejected and accepted source fixtures |

`frontend/.oxlintrc.json` owns fast linting. It uses explicit rules, rather than
an evolving all-rules preset. Generated API sources, generated route trees,
dependency trees, build outputs and coverage are excluded. Handwritten files
beside generated code remain checked. TypeScript compilation remains the
authority for type errors; lint does not replace package typechecks.

## Rule ownership

Native rules cover JavaScript correctness, TypeScript syntax, React hooks,
refresh exports, accessibility and Next.js. Paper's token, literal-style and
motion rules run through Oxlint's JavaScript plugin API using
`frontend/packages/paper-ui/eslint-plugin.mjs`. Its package export stays available
to consumers. `frontend/.oxlintrc.json` extends `frontend/.oxlintrc.paper.json`,
which configures the `@shadcn/lint` class rules described in
[Paper styling](paper-styling.md#guard-rails).

The React Hooks plugin supplies the compiler diagnostics from its recommended
preset, preserving the upstream implementation and severity. The React plugin
supplies the deprecated React API rule. These plugins run inside Oxlint; ESLint
is not a second lint command. Plugin peer dependencies may still install ESLint.
`frontend/scripts/lint-compat.mjs` preserves legacy octal and duplicate-parameter
checks in CommonJS, where the parser permits syntax that modules reject.
`frontend/packages/lint/plugin.mjs` holds Tadoku's own rules, under the `tadoku`
prefix.
Next's duplicate Head rule applies to custom document files, where Next owns
that constraint. Route files retain their framework export exemption from the
refresh rule. Webv3 imports Zod through its configured adapter.

Next.js builds run the package lint command before the build and disable
Next's built-in ESLint invocation. `frontend/scripts/check-paper-boundaries.mjs`
continues to enforce package and stylesheet boundaries.

## Effects and timers

Product code in webv3, authv2 and `paper-ui` (their `src/` trees) rejects React
effects and raw timers through `paper/no-effect`.
Prefer a route loader or Query for data, an event handler for actions,
render-time derivation, a keyed reset, or an external-store subscription.
Renaming an imported hook, exporting it through a wrapper, using a React
namespace or substituting a layout effect does not bypass this policy.

A necessary synchronization with the DOM, browser storage or a clock needs
review. Keep the behavior with its owning hook or component and record a
specific reason immediately above the permitted call with
`oxlint-disable-next-line paper/no-effect -- <reason>`.
The exception covers that call only; it does not exempt the file or import.
Hook ordering and dependencies remain checked. Document timer, observer and
subscription cleanup with the implementation and verify the affected journey.
Tests and catalog fixtures use the same explicit exception mechanism.

Suppressions need concrete reasons. Unused directives fail lint.
`frontend/packages/lint/lint.mjs`, exposed as `tadoku-lint` by the private
`@tadoku/lint` workspace package, checks the actual comments in the files selected by
Oxlint before running the rules. This separate check rejects blanket disables
and file-level effect exceptions even when a directive disables lint rules.
The language server reports rule violations; the package command additionally
enforces this suppression policy.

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

`frontend/.oxlintrc.types.json` selects the promise, unsafe-value and exhaustive
switch rules. `oxlint-tsgolint` is the pinned backend; do not also install `tsrs`
and let backend selection change implicitly. The separate command keeps type
analysis out of default lint and the editor's fast checks.

The enforced scope is API-client integration code and its tests. Generated
validators still participate in type resolution but are not lint targets.
A `void` prefix does not excuse a floating promise. Await, return or handle its
failure. Exhaustive union switches require explicit cases even with a default.

Application expansion requires a separate coverage gate: build workspace types,
compare diagnostics with the package's TypeScript version, verify framework
promise ownership, and fix or explicitly scope legitimate findings. Legacy
TypeScript resolution settings must pass the backend compatibility check first.
Do not broaden coverage by disabling unsafe-value checks for entire applications.

## Changing policy

Before changing a rule, add a failing source and a valid control to the CLI
acceptance checks. Run the actual pinned CLI; testing only a config object does
not establish enforcement. Check package and root commands, generated exclusions,
filtered fresh installs and the editor after changing config paths or dependencies.

Use the Oxlint editor extension with the frontend workspace configuration.
Keep type-aware lint in its explicit command. Formatting is a separate concern.

`verify-frontend-lint.yaml` runs on every frontend change, including shared config
changes, and runs fast lint, typed lint and the acceptance checks. Retain the
revision, tool versions, commands and output when comparing performance. Compare
the same source and rule coverage before removing old checks; report added rules
and scope separately from any timing claim.
