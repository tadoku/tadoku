---
title: Webv3 data reads and mutations
description: How Webv3 parses API responses, shares read and outcome types, owns query keys per module, resets per-viewer reads when the viewer changes, and settles every mutation hook through one helper.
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

## Query keys and the viewer

Query keys never name the viewer. A read whose answer depends on who is signed
in, while its key doesn't name them, spreads `perViewer` from
`frontend/apps/webv3/src/lib/session.ts` into its options; the server answers it
from the request's own session. `resetReadsOnViewerChange` in the same file,
which `frontend/apps/webv3/src/router.tsx` installs on each QueryClient, resets
every `perViewer` read when the viewer read names a different account, state or
role than before. A read in flight then drops its data at once and resets
again once it settles, so a loader awaiting it is not cancelled. Mounted pages then read again, and no page shows the previous
viewer's data after signing in or out in another tab, switching accounts or a
mutation's `switched` or `signed-out` refusal.

A read keyed by an account ID, such as a draft's options or a draft's copy of
the log it edits, is not `perViewer`: it stays with the account it names, so a
draft survives an account change and is never saved for the new account.

Server rendering cannot mix viewers. The server creates a QueryClient per
request, so its dehydrated cache holds only that request's viewer, and the
browser hydrates only on a document load, into a QueryClient created for that
page.

`frontend/apps/webv3/e2e/viewer-change.spec.ts` loads per-viewer pages as two
learners and checks that pages read before an account change never show the
previous account's data.
