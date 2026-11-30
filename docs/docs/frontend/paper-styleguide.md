---
title: paper-styleguide
description: The static catalogue that documents paper-ui foundations, controls and product patterns.
sidebar_position: 5
---

# paper-styleguide

Read this when you document, review or preview `paper-ui` foundations, controls or product patterns.

Source: `frontend/apps/paper-styleguide`. Published at https://paper.tadoku.app.

## What it is

The Paper catalogue is a static Vite, React 18 and React Router app. It renders the registry exported by `paper-ui/catalog` from `frontend/packages/paper-ui/src/catalog/`. Catalogue entries, examples and pattern guidance live in `paper-ui`. A document's long-form section, such as a pattern's composition table or the Contributing steps, is its `guide`: headings, paragraphs, steps, tables and code blocks that the styleguide renders in order. Governance pages, Contributing and Changelog, consist of their guide alone. Each example renders in an iframe so its media queries are real. Fit sizes the frame to the example's content; a fixture that opens a dialog, menu or toast sets `minHeight` so its open state has room. Phone, Tablet and Desktop use the viewport's width and height and scroll inside the canvas. The styleguide owns the documentation shell, search, routing and display preferences in `src/app/` and `src/documentation/`.

## Catalogue prose

`parseCatalogText` in `frontend/packages/paper-ui/src/catalog/catalog-text.ts` defines the syntax of catalogue prose, and `CatalogText` in `frontend/apps/paper-styleguide/src/documentation/CatalogText.tsx` renders it:

- Wrap identifiers such as props, attributes and function calls in backticks; they render as code, and link syntax inside them stays code.
- Link another catalogue page by its document ID: `[Modal](component.modal)`. Link a section with `[examples](component.modal#examples)`. The styleguide resolves the ID to the page's canonical route, so links follow route changes.
- Link pages outside the catalogue with an https URL: `[label](https://…)`.

Links are explicit; a component name in prose is not linked automatically. Link a page at its first mention in a section, not on every repeat, and never link a page to itself.

Registry validation in `frontend/packages/paper-ui/src/catalog/link-validation.ts` checks every rendered prose field and fixture description. It fails when a link names an unregistered document, links its own page, links the same page twice in one text block, uses a target that is neither a document ID nor an https URL, or names a section the target does not render. A component page's linkable sections are its `pageSections` keys, and `relatedPatterns` when present. A guide's are `usage`, for the guide itself, and each guide heading's `catalogSectionId`, the heading text in lowercase with hyphens. Prose the styleguide writes itself, in foundation specimens, Setup and the index, links pages with `DocumentLink` from the same file, which resolves the document ID and throws when it is not registered; do not hand-write catalogue routes.

Together with `paper-ui`, it forms the Paper design system. It must not depend on Next.js, Headless UI or the legacy `ui` package, and `pnpm check:paper-boundaries` enforces this. [Paper composition](paper-composition.md) explains what belongs in a control, a product pattern or a screen.

## Development

dev-cli has no overlay for this app, so run it locally from `frontend/`:

```sh
pnpm paper-styleguide        # builds paper-ui, then serves Vite on port 5173
pnpm --filter paper-styleguide lint
pnpm --filter paper-styleguide typecheck
pnpm --filter paper-styleguide test
pnpm --filter paper-styleguide build
pnpm check:paper-boundaries
```

The app imports the built `paper-ui` from `dist/`. After you change `frontend/packages/paper-ui`, run `pnpm --filter paper-ui build` or restart the dev server. `paper-ui` has the same `lint`, `typecheck`, `test` and `build` scripts, plus `pack:check`, `examples:check` and `consumer:typecheck`.
