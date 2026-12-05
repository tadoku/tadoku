---
title: Webv3 activity logging
description: Native Webv3 activity creation, tags and their suggestions, remembered choices, saved detail, edits, deletion, contest submissions and the score estimate, their draft owners, session safety and browser journeys.
sidebar_position: 3
---

# Webv3 activity logging

Read this when you change a Webv3 log page, the log form or its data.

The API owns scoring, contest eligibility, authorization and persistence;
Webv3 never calculates a score itself.

`frontend/apps/webv3/src/components/DraftOwnerGate.tsx` fixes the account that
owns a draft; every write checks the current session against it before calling
the API.

A log tagged `nsfw`, in any case, never shows its description as a link label,
and every place that shows the description masks it with
`frontend/apps/webv3/src/components/LogDescription.tsx`;
`frontend/apps/webv3/src/lib/format.ts` owns the tag rule.

The API has no idempotency key for log creation, so an ambiguous transport
failure must ask the user to check their activity before retrying.
