---
title: Webv3 data reads and mutations
description: How Webv3 parses API responses, shares read and outcome types, owns query keys per module and settles every mutation hook through one helper.
---

# Webv3 data reads and mutations

Read this when you add or change a read, query key or mutation hook in
`frontend/apps/webv3/src/lib/`.

Server responses are parsed before the screen uses them. Production API null
language lists mean unrestricted languages and normalize to empty lists; missing
fields and malformed list members remain invalid. Missing contests,
standings and future rounds have explicit interface states; no sample scores or
invented schedule replace unavailable API data.

`frontend/apps/webv3/src/lib/result.ts` holds the read and outcome types every
module shares; each module names its own failure reasons.

Each read module builds its query keys from key prefixes it exports, and a
mutation in another module invalidates those reads only through them, never
through a literal key. Every mutation hook settles its request through
`settleMutation` in `frontend/apps/webv3/src/lib/mutation.ts`: a request that
fails is `unavailable`, a success marks stale, refetches or removes the reads
the hook names, and a `switched` or `signed-out` refusal reads the viewer again.
