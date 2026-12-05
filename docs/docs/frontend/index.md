---
title: Frontend overview
description: The applications and shared packages in the frontend pnpm workspace, which design system each uses, and how to run them.
sidebar_position: 1
---

# Frontend overview

Read this when you start frontend work and need to find the right application, package or command.

Each application has its own page: [webv2](webv2.md), [webv3](webv3.md), [authv2](authv2.md), [paper-styleguide](paper-styleguide.md) and [styleguide](styleguide.md). `frontend/paper-boundaries.json` marks which design system each uses: legacy applications build on `frontend/packages/ui` and follow [Frontend conventions](conventions.md); Paper applications build on `frontend/packages/paper-ui` and follow [Paper composition](paper-composition.md) and [Paper styling](paper-styling.md).

`frontend/package.json` and each application's `package.json` hold the commands; each application page lists its own. To run webv2, webv3 or authv2 against the shared development backend, use dev-cli as described in [Development environment](../develop/environment.md).
