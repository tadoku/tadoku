---
title: Frontend conventions
description: The binding rules for frontend code in Tadoku, covering the legacy ui design system, TanStack Form and React Hook Form, cross-app URLs, calling Tadoku API and Paper boundaries.
---

# Frontend conventions

Read this before you change code in `frontend/`.

Apply [Module design](../architecture/module-design.md) to components and hooks.
Hide interaction mechanics in controls and request, parsing and cache mechanics
in data hooks; screens own product state and effects.

## Legacy applications

webv2 and styleguide use the `ui` package; never write custom button or form
styles there. [styleguide](styleguide.md) shows the components and button classes.

Wrap every table in `.table-container`. Keep the table and its rows transparent
(translucent tints are fine) so its scroll shadows show. When the table has no
focusable content, give the wrapper `role="region"`, `tabIndex={0}` and
`aria-labelledby` (or `aria-label`) so keyboard users can scroll it.

## Forms

Legacy applications use `react-hook-form`; Paper applications use TanStack Form
through `usePaperForm`, as [Paper composition](paper-composition.md#form-composition)
describes. Never keep form fields in plain `useState`, and never bridge the two
libraries.

In Paper forms, use `form.reset(values, { keepDefaultValues: true })` to load
another draft without replacing the hook's default values on the next render.

In legacy forms, wrap custom inputs such as the code editor with
`useController()`, and submit with `methods.handleSubmit()` so validation runs.

## Cross-app URLs

Use `useAppUrls()`, `browserAppUrls()` or `appUrlsForHost()` from
`frontend/packages/ui/app-urls.tsx` for home, account, admin and browser API
URLs. Resolve them per request or browser call so branch hosts keep their
sibling origins; never hold them in module-level constants.

## Authentication flows

Webv2 protected pages use `useSessionOrRedirect()` from
`frontend/apps/webv2/app/common/session.ts`. Webv3 sessions are described in
[Account sessions](webv3.md#account-sessions).

## Calling Tadoku API

Every frontend calls Tadoku API through the generated client. Never write an API
URL, request or response type, or response schema by hand; see
[Tadoku API client](api-client.md).

## Paper applications

webv3, authv2, paper-styleguide and `paper-ui` follow
[Paper composition](paper-composition.md), which also describes
`pnpm check:paper-boundaries`. Keep application services and routers out of
`paper-ui`.

## Lint policy

[Frontend linting](linting.md) defines the shared Oxlint configuration, effect
and timer exceptions, separate type-aware checks and rule acceptance gates.
