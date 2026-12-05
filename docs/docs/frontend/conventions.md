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

When a legacy table has no
focusable content, give the wrapper `role="region"`, `tabIndex={0}` and
`aria-labelledby` (or `aria-label`) so keyboard users can scroll it.

## Forms

Paper forms are described in [Paper composition](paper-composition.md#form-composition).
Never keep form fields in plain `useState`.

In Paper forms, use `form.reset(values, { keepDefaultValues: true })` to load
another draft without replacing the hook's default values on the next render.

In legacy forms, wrap custom inputs such as the code editor with
`useController()`.

## Cross-app URLs

Use `useAppUrls()`, `browserAppUrls()` or `appUrlsForHost()` from
`frontend/packages/ui/app-urls.tsx` for home, account, admin and browser API
URLs. Resolve them per request or browser call so branch hosts keep their
sibling origins; never hold them in module-level constants.

## Authentication flows

Webv3 sessions are described in
[Account sessions](webv3.md#account-sessions).

## Calling Tadoku API

Every frontend calls Tadoku API through the generated client. Never write an API
URL, request or response type, or response schema by hand; see
[Tadoku API client](api-client.md).

## Paper applications

webv3, authv2, paper-styleguide and `paper-ui` follow
[Paper composition](paper-composition.md), which also describes
`pnpm check:paper-boundaries`.
