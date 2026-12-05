---
title: Webv3 contest page and registration
description: Webv3's contest page with its standings, activity and viewer actions, participant contest profiles, log moderation, the registration form, their deadlines, permissions, failure states and checks.
sidebar_position: 3
---

# Webv3 contest page and registration

Read this when you change a Webv3 contest page, its activity or participant
profiles, log moderation or contest registration.

The contest routes live under `frontend/apps/webv3/src/routes/_site/contests/$id/`. The
board query in `frontend/apps/webv3/src/lib/leaderboard.ts` reads as the
visitor, because administrators can also open deleted contests. Registration
reads and saves live in `frontend/apps/webv3/src/lib/registration.ts`; the API
owns registration deadlines and language rules. The countdown starts from the
time the board was read, so the server and hydration render the same text, and
only then follows the browser's clock.

## Activity and participant profiles

`frontend/apps/webv3/src/lib/contest-activity.ts` owns the contest log,
participant and summary queries and log moderation. Filters are repeated search
parameters parsed at the route by `frontend/apps/webv3/src/lib/contest-filters.ts`,
and the server redirects to the cleaned address;
`frontend/apps/webv3/src/lib/search.ts` writes list parameters as repeated keys
so links and the no-JavaScript form give the same address. The filter UI
follows the [Paper filter pattern](paper-composition.md#filters).
