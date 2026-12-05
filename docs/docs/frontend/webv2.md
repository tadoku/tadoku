---
title: webv2
description: The main Tadoku web application for logging, contests, leaderboards, profiles, the blog and CMS pages.
sidebar_position: 2
---

# webv2

Read this when you change the main Tadoku site at https://tadoku.app.

Source: `frontend/apps/webv2`. Development host: `tadoku.dev.lab`.

## Configuration

Frontend code never clears cookies on an API 401; the API owns session revocation and cookie clearing.
