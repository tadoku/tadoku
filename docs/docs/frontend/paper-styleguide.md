---
title: paper-styleguide
description: The static catalogue that documents paper-ui foundations, controls and product patterns.
sidebar_position: 5
---

# paper-styleguide

Read this when you document, review or preview `paper-ui` foundations, controls or product patterns.

Source: `frontend/apps/paper-styleguide`. Published at https://paper.tadoku.app.

## What it is

Catalogue entries, examples and pattern guidance live in `paper-ui`, in `frontend/packages/paper-ui/src/catalog/`; the styleguide only renders them. A document's long-form section, such as a pattern's composition table or the Contributing steps, is its `guide`. Each example renders in an iframe so its media queries are real; a fixture that opens a dialog, menu or toast sets `minHeight` so its open state has room. [Paper composition](paper-composition.md) explains what belongs in a control, a product pattern or a screen.

## Catalogue prose

`parseCatalogText` in `frontend/packages/paper-ui/src/catalog/catalog-text.ts` defines the prose syntax, and `frontend/packages/paper-ui/src/catalog/link-validation.ts` rejects bad links. Links are explicit; link a page at its first mention in a section, not on every repeat. Prose the styleguide writes itself links pages with `DocumentLink` from `frontend/apps/paper-styleguide/src/documentation/CatalogText.tsx`; do not hand-write catalogue routes.

## Development

dev-cli has no overlay for this app, so run `pnpm paper-styleguide` from `frontend/`. The app imports the built `paper-ui` from `dist/`: after you change `frontend/packages/paper-ui`, run `pnpm --filter paper-ui build` or restart the dev server.
