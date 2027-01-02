# Contests and leaderboards

## Find it

Main navigation **Contests** and **Leaderboard**; cover the yearly and all-time
leaderboards when aggregation changes. The Webv3 specs
`frontend/apps/webv3/e2e/leaderboard.spec.ts`, `frontend/apps/webv3/e2e/contests.spec.ts`,
`frontend/apps/webv3/e2e/contest.spec.ts`, `frontend/apps/webv3/e2e/contest-admin.spec.ts`,
`frontend/apps/webv3/e2e/contest-activity.spec.ts` and
`frontend/apps/webv3/e2e/contest-profile.spec.ts` compare these pages with the
API and write in the selected tenant.
`frontend/apps/webv3/e2e/long-content.spec.ts` checks from 320 to 1280 pixels
that a list of every language, a long title or description in a back link
and an unbreakable name don't break the layout.

## Verify

- As Dev Admin and then as Dev Organizer, open a contest you own. Follow
  **Moderation** from the leaderboard and from **Contest options** on the phone
  activity tab. **Back to site** returns to that contest's leaderboard. Dev
  Organizer should see no **Scoring rules** in either view. Check that Dev
  Admin sees **Moderation** on Dev Reader's community contest as well, Dev
  Organizer sees none on another user's contest, and Dev Reader sees none on
  their own contest while the flag is off.
- On Official, Community, Joined and Organizing, compare row order and paging
  with the API. Under each title, check the days until the start or end,
  "Live · ends today" on the final UTC day and the end date afterward.
  Unlisted contests show a crossed-out eye and "Unlisted" beside the status.
- Read-only starting point: open the seeded Dev Tadoku Round leaderboard and
  confirm real participant rows. Branch tenants seed sixty Field Readers who
  outscore the fixtures, and the board shows 50 participants a page, so Dev
  Reader is on page 2. On the contest page, open the **Leaderboard** and
  **Activity** tabs, then follow a participant to their contest profile;
  **Scoring rules** is a contest option for administrators only. Test pagination only if the data has multiple
  pages; don't manufacture a pagination pass from a single page.
- At 390px, open a contest with a 255-character title on **Leaderboard** and
  **Activity**. The full heading wraps at the smaller section size. At 768px
  it uses the normal page size again. Titles of 80 characters or fewer keep
  the page size at both widths.
- Every board's header counts who it ranks beside **Filters**. On filtered
  boards, check that the count reads as a share of the field on contest boards,
  **Filters (n)** counts the chosen values, the table's accessible name lists
  only the applied values, the column headings stay Rank, Participant and Score, and no rank has a
  podium mark. Nothing below the header repeats the filters: choose, remove and
  clear them in the Filters menu, or in its sheet on phones. Arrow through the
  menu values and tab to a section’s **Clear** in the sheet. Both show a focus
  ring in light and dark themes. Starting on page 2, toggle a value with
  Space. After the return to page 1, both presentations should keep focus
  on that value. **Clear all**
  returns to page 1 with focus on **Filters**. Repeat at 320px: the count and
  Filters share a line, and neither the headings wrap nor the table scrolls
  sideways. Without JavaScript, unticking a value and **Apply** removes it.
  Open a board with more than 21 distinct tags. The table names the first 20.
  Profile links and the plain form keep 21 so removing one clears the warning.
  On ended contests, verify the tag filter stays in the address and Filters lists the Tag section, counting the
  tags each log had when the contest ended.
- With 30 participant logs, hold the uncached **Next page** read. Logs shows
  progress, page 1 and 1–25 of 30 until the last five entries arrive with
  page 2 and 26–30. Repeat with an abort. Only Logs should fail, and
  **Try again** should load page 2 without reloading the profile. From page 2,
  select **audiobook**, hold its log read and select **manga** in the open
  menu. Both tags should stay selected on page 1. With two full pages of
  25 logs each, check that **Next page** and a cached **Previous page**
  each leave the profile heading focused and in view once the rows change.
- For participant activity charts, check a long contest at phone, tablet and
  desktop widths. The page never scrolls horizontally: the chart scales to show
  the full date range and both score axes, with a narrower drawing below tablet
  width. From tablet width the score lists sit beside the logs; on phones they
  fold into a disclosure above the logs. On a participant profile with no
  matching logs, press Enter on Clear filters. Check that the unfiltered logs
  return and Filters has focus. On a Japanese and Korean profile, open
  `?language=zh.cn`. Expect no matches. Add Korean and reload. Both filters
  should stay selected and only the Korean logs should appear.
- Open a participant profile with 21 distinct `tag` parameters. In the desktop
  menu and phone sheet, press Space on the first tag. It should become
  disabled and focus should move to the next selected tag. Uncheck that tag
  and choose the first again. Check that focus stays there and the live
  section label changes to “Tag, limit reached”.
- A new member sees the 28-day wait on **Organizing** and at `/contests/new`,
  with no create action. Check permission and submission just before and exactly
  28 days after signup, then across month-end, with `TestContestCreationAfter28Days`.
  Leave the refusal open at `/contests/new` until the member qualifies. Return
  to the tab and check that the form appears without reloading. Type a title,
  switch tabs again and check that the title stays put.
  Members can create up to 12 contests per year. Admins bypass both limits.
- For creation and registration changes, use a uniquely named contest in your
  branch tenant. Verify allowed languages and activities, dates and privacy;
  exercise invalid input, save, reload and visibility from another identity.
  Enter a three-character title with spaces around it and submit. Check that
  Title receives focus. A 255-character title with surrounding spaces should
  save without the spaces. As a member, submit yesterday as the sign-up
  deadline. Check the API's message beside the deadline, correct it and save.
  Check that both language lists reach Vietnamese without a search. Find
  Chinese (Mandarin) with `Chinese Mandarin` and `ChineseMandarin`. On the
  creation form, find `Chinese (Mandarin)` and `Japanese ` with a trailing space.
  Register an eligible user and check the registration state and joined list.
  For a soft-deleted contest still within its dates, check that Log activity
  omits it from contest choices while the registration stays in history.
  On the contest and registration forms, check that the language field describes
  the selected languages and its live status updates when you add or remove one,
  including when suggestions stay open.
  Choose a third registration language by keyboard. Focus stays on Languages
  and suggestions stay closed. Save, reopen and Tab to Languages, then use
  Backspace to remove a language and choose a replacement. Check it after reload.
  Cover closed or ineligible registration only with an owned fixture, never by
  rewriting shared dates.
  Replace a closed registration's refusal reason with an unknown one. Check
  the save error and selected languages, then retry for the specific refusal.
- As an administrator, remove two test logs in succession from **Activity**
  by keyboard. Dismiss the first toast. Each removal shows a new toast and
  focuses Activity, even when the list empties. On a participant profile,
  focus returns to **Logs**, or **Activity** if no logs match the filters.
  Check that both personal logs remain. Before a contest starts, activate
  a published scoring version. Check the toast, focus on that version's
  heading and the **Active** tag after reload.
- As an organizer, open **Remove** on Activity and a participant's contest
  profile. The button's accessible name includes the log. The dialog names the
  log and learner. Check a long title at 320px and a hidden description, which
  uses the language and activity instead. Cancel and verify the log remains.
  As an administrator before the contest starts, check that **Publish** and
  **Activate** name the version in each button's accessible name and dialog
  title. Cancel and check that the version's status stays the same.
- For scoring and leaderboard changes, create a qualifying log through the
  [activity journey](activity.md), submit it to the contest, and verify the
  participant score, contest score and profile agree after a reload. Contrast a
  separate base context to prove the branch write did not alter base.
- Verify the anonymous, participant and owner or admin boundaries relevant to
  the change, including the private contest when privacy is in scope.
- For contest integrations, repeat the contest event feed journeys from
  `services/tadoku-api/e2e/contest_event_journeys_test.go` live: poll with
  `cursor=now`, then submit, edit and withdraw an owned log. The feed orders by
  occurrence time and UUID, not commit time, so a late commit can appear before
  a saved cursor.

## Traps

“Latest” depends on current contest dates and is not a stable fixture ID; find
“Dev Tadoku Round” in the branch's contest list and use its returned ID. Time
windows, language restrictions, activity units, eligibility and registrations
affect scores; a log may need explicit contest submission. Leaderboards reflect
a committed write on the next read without the worker; see the
[freshness contract](../../../../../docs/docs/tadoku-api/jobs-operations.md#leaderboard-freshness-and-worker-health).
Don't compare exact shared seed totals after another test may have edited them.
