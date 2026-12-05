---
title: Webv3 contest creation and scoring
description: Webv3's contest creation form and administrator scoring page, their viewer gates, validation, writes, failure states and browser journeys.
sidebar_position: 3
---

# Webv3 contest creation and scoring

Read this when you change Webv3's contest creation form or contest scoring page.

## Contest creation

`frontend/apps/webv3/src/lib/contest-form.ts` owns the form's values and the
`NewContest` the create server function accepts;
`frontend/apps/webv3/src/components/ContestForm.tsx` composes the form. An
ambiguous failure asks the user to check the contests they organize before
trying again, because the API has no idempotency key. The API golden cases in
`services/tadoku-api/e2e/testdata/ContestCreatePermissionCheck/` own the
account-age and yearly quota rules.

## Contest scoring

The API also lets a contest's organizer change its scoring; the page offers it
to administrators only. The server functions refuse scoring writes unless the
session still belongs to the administrator who opened the page. The page lives
in `frontend/apps/webv3/src/lib/scoring.ts` and
`frontend/apps/webv3/src/components/ContestScoring.tsx`.
