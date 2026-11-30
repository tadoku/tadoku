---
title: paper-playground
description: An unpublished Paper application study with browser-local sample data and no API connection.
sidebar_position: 6
---

# paper-playground

Read this when you explore or change the Paper application study in `frontend/apps/paper-playground`.

## What it is

paper-playground is a Vite and React Router app that composes `paper-ui` into full Tadoku screens; its routes are in `src/App.tsx`. Forms use TanStack Form through Paper’s `usePaperForm` composition API.

All data is sample fixtures (`src/data.ts`), and every action changes only browser-local state (`src/state.tsx`, persisted in `localStorage`). There is no API connection, deployment image or publishing workflow. Do not connect its sample sign-in or administrative flows to live services.

Page headers, section headings, status tags, empty states, figures, facts and applied-filter summaries come from the `paper-ui` page structure controls described in [Paper composition](paper-composition.md#page-structure-controls). Pages lay themselves out with token utilities, as [Paper styling](paper-styling.md) describes; the app's only stylesheet is its Tailwind entry.

The screens illustrate composition; they are not a shared implementation. A production screen still owns its data, routing and permissions, as described in [Paper composition](paper-composition.md).

The footer's **Playground controls** switch between pages, page scenarios, the sample account, help navigation, theme and density. **Reset sample changes** restores the fixtures. The sample date is 5 September 2026; lifecycle scenarios supply their own dates.

## Development

From `frontend/`:

```sh
pnpm paper-playground        # builds paper-ui, then serves Vite on port 5174 (respects HOST and PORT)
pnpm --filter paper-playground lint
pnpm --filter paper-playground typecheck
pnpm --filter paper-playground test
pnpm --filter paper-playground build
```

`.github/workflows/check-paper-playground.yaml` runs the boundary check, lint, typecheck, tests and build in CI.
