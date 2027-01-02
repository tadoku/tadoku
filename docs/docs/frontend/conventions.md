---
title: Frontend conventions
description: The binding rules for frontend code in Tadoku, covering forms, cross-app URLs, authentication flows and Paper boundaries.
---

# Frontend conventions

Read this before you change code in `frontend/`.

Apply [Module design](../architecture/module-design.md) to components and hooks.
Hide interaction mechanics in controls; screens own product state and effects.

Oxlint treats violations of the [hook rules](linting.md#effects-and-timers)
as errors, including `react/rules-of-hooks`, `react/exhaustive-deps` and all
enabled `hooks-compat` rules. The hot reload rule `react/only-export-components`
only warns.

## Type safety

Run `pnpm lint:types` in `frontend/`. In Webv3, Authv2 and Paper UI source,
Oxlint rejects new casts (`consistent-type-assertions`), non-null assertions
(`no-non-null-assertion`) and incomplete union switches
(`switch-exhaustiveness-check`). A default branch does not cover a missing
union member. Use a type annotation, narrow the value or handle the missing
case. Const assertions are allowed. In a `withPaperForm` field group,
`defaultValues: {} as Draft` can be the first property for type inference.

When you fix a cast or non-null assertion, remove its line from
`frontend/packages/lint/type-escapes.txt`. When you handle a missing case,
remove just that case from `frontend/packages/lint/incomplete-switches.txt`.
Each line names the file, switch ID, expression and missing case. Keep the
`// incomplete-switches: <id>` comment on the original switch even if you
rename the function. Remove it when you handle the last missing case.
CI rejects additions to either file.

Webv3, Authv2 and Paper UI enable `noUncheckedIndexedAccess` in application
and library code. Check for a missing array element or record entry before
using it.

## Forms

Paper forms are described in [Paper composition](paper-composition.md#form-composition).
Never keep form fields in plain `useState`.

Use `form.reset(values, { keepDefaultValues: true })` to load another draft
without replacing the hook's default values on the next render.

## Cross-app URLs

Use `requestUrls()` or `urlsForHost()` from
`frontend/apps/webv3/src/lib/urls.server.ts` for web, API and account URLs.

## Authentication flows

Webv3 sessions are described in
[Account sessions](webv3.md#account-sessions).

## Paper applications

webv3, authv2, paper-styleguide and `paper-ui` follow
[Paper composition](paper-composition.md). `pnpm check:paper-boundaries`
(`frontend/scripts/check-paper-boundaries.mjs`, configured by
`frontend/paper-boundaries.json`) enforces their import, dependency and
stylesheet boundaries.
