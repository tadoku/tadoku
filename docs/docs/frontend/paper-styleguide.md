---
title: paper-styleguide
description: The static catalogue that documents paper-ui foundations, controls and product patterns.
sidebar_position: 5
---

# paper-styleguide

Read this when you document, review or preview `paper-ui` foundations, controls or product patterns.

Source: `frontend/apps/paper-styleguide`. Published at https://ui.tadoku.app; https://paper.tadoku.app serves the same catalogue as an alias.

## What it is

A document's long-form section, such as a pattern's composition table or the Contributing steps, is its `guide`. Each example renders in an iframe so its media queries are real. [Paper composition](paper-composition.md) explains what belongs in a control, a product pattern or a screen.

In catalogue prose, link a page at its first mention in a section; catalogue validation rejects a repeated link but cannot see an unlinked first mention.

## Development

dev-cli has no overlay for this app, so run `pnpm paper-styleguide` from `frontend/`. The app imports the built `paper-ui` from `dist/`: after you change `frontend/packages/paper-ui`, run `pnpm --filter paper-ui build` or restart the dev server.
