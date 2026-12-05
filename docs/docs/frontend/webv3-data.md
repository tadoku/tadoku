---
title: Webv3 data reads and mutations
description: How Webv3 parses API responses, shares read and outcome types, owns query keys per module, resets per-viewer reads when the viewer changes, settles every mutation hook through one helper, and how screens report a failed change.
---

# Webv3 data reads and mutations

Read this when you add or change a read, query key or mutation hook in
`frontend/apps/webv3/src/lib/`.

Missing contests, standings and future rounds have explicit interface states;
no sample scores or invented schedule replace unavailable API data.

`frontend/apps/webv3/src/lib/result.ts` holds the shared read and outcome types;
each module names its own failure reasons, which always include `forbidden` and
`unavailable`. An adapter maps the API's own 403 to a refusal, never to
`unavailable`.

Each read module exports its query key prefixes; other modules invalidate its
reads only through them, never through a literal key. Every mutation hook
settles through `settleMutation` in `frontend/apps/webv3/src/lib/mutation.ts`.

## Failed changes

Every change tells the user when it fails, beside the action that sent it: the
form's alert or `Flash`, or the message a confirm `Modal` shows. The screen
maps each of its hook's reasons to its own message, keeps what the user entered
and leaves the action enabled, so trying again is the same action. A refusal
says nothing changed and why; `unavailable` says the outcome is unknown and
whether retrying is safe. Admin screens show the message in
`frontend/apps/webv3/src/components/admin-refused.ts` for `forbidden`.

## Query keys and the viewer

Query keys never name the viewer. A read whose answer depends on who is signed
in spreads `perViewer` from `frontend/apps/webv3/src/lib/session.ts` into its
options, so it resets when the viewer changes.

A read keyed by an account ID, such as a draft's options, is not `perViewer`: it
stays with the account it names, so a draft survives an account change and is
never saved for the new account.
