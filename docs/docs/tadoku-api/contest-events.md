---
title: Contest event feeds
description: Poll contest submission events with event-ID cursors and fetch current contest log contents for previews.
---

# Contest event feeds

Read this when building an integration that follows a contest's submissions.

The request, response, cursor and access rules are in the API reference:
[list events](../api/immersion/contest-list-events.api.mdx) and
[find a contest log](../api/immersion/contest-find-log.api.mdx). Events carry no
log contents; fetch the contest log, not the personal log, for a preview.

Across logs, a late commit can produce an event before the saved cursor.
Replaying earlier history and deduplicating by event ID recovers such events,
but no bounded replay window guarantees every one.

The feed describes recorded changes, not an initial snapshot. The page-number
contest log list can shift under concurrent changes, so enumerating it and then
replaying events does not guarantee a complete replica. Personal feeds,
historical content snapshots and a consistent full-state bootstrap are outside
this API.

## Enrich previews with current contents

A board consumer can refresh a log for any event:

1. Fetch the current contest log.
2. On 200, create or replace the preview with the returned contents.
3. On 404, remove the preview or mark it withdrawn.
4. On a retryable failure, keep the saved cursor and retry. Do not interpret an
   authentication failure as a withdrawal.
5. Save the page cursor after every event has been processed successfully.

Process refreshes for one log in order. The content read returns current
state, so a log may have changed, been withdrawn or been resubmitted since its
event. Do not keep requesting `cursor=now`; it skips intervening changes.
