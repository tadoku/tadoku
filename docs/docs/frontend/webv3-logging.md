---
title: Webv3 activity logging
description: Native Webv3 activity creation, tags and their suggestions, remembered choices, saved detail, edits, deletion, contest submissions and the score estimate, session safety and the draft owner gate.
sidebar_position: 3
---

# Webv3 activity logging

Read this when you change a Webv3 log page, the log form or its data.

The API owns contest eligibility, authorization and persistence.

`frontend/apps/webv3/src/components/DraftOwnerGate.tsx` fixes the account that
owns a draft; every write checks the current session against it before calling
the API.

A log tagged `nsfw`, in any case, never shows its description as a link label,
and every place that shows the description masks it with
`frontend/apps/webv3/src/components/LogDescription.tsx`;
`frontend/apps/webv3/src/lib/format.ts` owns the tag rule.

`frontend/apps/webv3/src/components/LogForm.tsx` makes one idempotency key for
each new draft and sends it with every save of that draft. When a save's answer
is lost, saving again is safe: the API returns the log the first save made. If
the draft changed in between, the API refuses the save, and the form says the
first save stands and the changes were not saved. The next draft makes its own
key.

A saved log's language and activity are remembered in the browser's `last_logged`
cookie through `frontend/apps/webv3/src/lib/log-preferences.ts`, so the server
renders the next draft with them.
