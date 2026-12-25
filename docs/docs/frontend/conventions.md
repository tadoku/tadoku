---
title: Frontend conventions
description: The binding rules for frontend code in Tadoku, covering forms, cross-app URLs, authentication flows and Paper boundaries.
---

# Frontend conventions

Read this before you change code in `frontend/`.

Apply [Module design](../architecture/module-design.md) to components and hooks.
Hide interaction mechanics in controls; screens own product state and effects.

## Forms

Paper forms are described in [Paper composition](paper-composition.md#form-composition).
Never keep form fields in plain `useState`.

Use `form.reset(values, { keepDefaultValues: true })` to load another draft
without replacing the hook's default values on the next render.

Give `withPaperForm` its types with `typed<Fields>()` from
`frontend/apps/webv3/src/lib/typed.ts`, not `{} as Fields`: the lint rule
`typescript/consistent-type-assertions` rejects [type assertions](linting.md#type-assertions).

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
