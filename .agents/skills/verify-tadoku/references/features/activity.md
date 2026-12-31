# Activity logging and learner profiles

## Find it

After login, **Log activity** opens `/logs/new`. The user menu's Profile opens
Overview and Activity; a leaderboard participant is another route to a profile.
The **Export logs** CSV and JSON links show only on your own profile, once the account has a log.

## Verify

Check the API response's `X-Dev-Selected` before writing, and verify the
persisted tenant when proving isolation. Record the starting profile and
leaderboard values; don't edit seed logs or another run's records.

1. Create an owned log with a unique description, language and activity. Exercise
   the applicable amount/unit or time fields, tags and contest selection. Check
   invalid or missing input before a successful submission.
   Enter 12345678.9 for Reading and submit. Amount should show that it would
   round to 12345679. Save 17.1, then edit it to 16777217. Check that the
   form refuses the edit and that 16777218 saves unchanged.
   Check that 1048576.25 rounds to 1048576.2. Save a Reading log with
   6.2038205e29 pages through the API, then change only its description in
   the form. The estimate should match the API and the amount should stay unchanged.
   Enter an amount and 30 minutes for Reading, then choose Writing: the amount
   clears and the time stays. Choose Listening, which requires a time: it clears.
   After a save refused for 0 minutes, choose Writing: the time keeps its error.
   Type `30e` as the time and choose Writing: the text stays, and saving with an
   amount focuses the time and shows “Enter minutes.” Listening clears it.
   A tag with 49 Japanese characters and one emoji should save and survive a
   description-only edit. Adding one more character should focus Tags on submit
   and leave the saved log unchanged.
   Enter `İ`, `i`, `ΟΣ` and `οσ` as tags. Check for two chips before saving and
   two tags, `i` and `οσ`, on the reloaded log. Open the learner's all-time
   profile with `?tag=İ` and then `?tag=ΟΣ`. Both must count that log.
   On touch, hold the suggestions response while typing `bo` in Tags. Release
   it and tap where Add “bo” was. Check for the `bo` chip with the menu both
   above and below the field. Repeat on edit and with `book`, where the
   exact match replaces Add in the same spot.
   Type `pod` and press ArrowUp before suggestions load. When `podcast`
   appears, Add “pod” stays highlighted and Enter creates the `pod` chip.
   For 100 pages of Reading, type `manga` and press Tab. Check the chip and
   the 20-point estimate. Repeat in a fresh draft, clicking **Log activity**
   directly after typing. Also click the matching sidebar tag while the
   popup is open. It should stay selected until clicked again. Compare each
   estimate with Enter. The saved logs should show `manga` and the same
   score as a log confirmed with Enter: the 20-point estimate.
   Pressing Escape before leaving the field should discard the pending tag.
   Add two tags with Enter, then Tab away and Shift+Tab back. The field description
   should include both tags. Press Backspace twice in the empty input and check
   the same live status and field description for the remaining tag, then
   "None chosen". Add one tag back before saving and check the Tags row on the saved log.
   Check that the estimate's paragraph is a polite, atomic live region. Clear
   the amount and type a different one. The dash should stay until the new
   estimate arrives, with no repeat of the old score.
   At 1280 and 900 px, check that the title and form, with the tag sidebar when
   it is beside the form, sit together in the middle of the page.
   At 320 and 390 px, check that a long Description wraps on create and edit.
   Press Enter to add a line break. Save 255 code points including an emoji,
   verify the lines after reload and check that a 256th character blocks saving.
   Interrupt a save submitted with Enter from Log activity or Amount.
   Check that the draft and focus stay in place and Enter retries the save.
   On create, edit and Save submissions, replace a refusal reason with an
   unknown one. Check the unconfirmed save message for that action and the
   unchanged draft or contest choices. On create, check that both the unknown
   reason and `unavailable` offer **Check your activity**. It should open the
   learner's Activity in a new tab and leave the draft in place.
   Retry with the original refusal.
2. Follow the result to the log details, confirm every field and reload. Check
   the same log in Profile → Activity, including its tag chips, and the
   applicable Overview year, and compare a fresh API read. The detail shows
   the UTC date alone, even when the API includes a time. Inspect real API errors.
   Under Score, check the saved score divided by the amount. For 20 manga
   pages worth 4 points, expect `20 pages × 0.2 modifier`. For 600,000 English
   characters worth 500 points, expect
   `600,000 characters × 0.0008333 modifier`. A timed log has no multiplier.
   For a log tagged `nsfw`, use harmless sample text. Check that the accessibility
   tree omits it until reveal, shows it as text beside the Hide button after
   Enter, and omits it again after Space. On the log page, reveal a multiline
   description. The badge fades out and the rendered text preserves blank
   lines without a trailing NSFW line. In Activity, click to reveal it, drag
   to select the whole description, then click again and move away to hide it.
3. If editing is affected, edit that log and verify the detail and profile again.
   Cancel on the edit page and on the contest step, and "Show all activity" on
   a profile day, should not be exposed as the current page.
   For Reading and Writing, create a log through the API with only a duration.
   Detail should omit Amount. Edit the description with Amount blank, check
   that zero minutes fails, then enter positive minutes. Type `1e` in Amount
   and verify Save focuses the error. Clear Amount, save, reload and verify
   the duration and absent unit through the API. New Reading logs still need
   an amount even with minutes filled in.
   For a Reading log with an amount and 30 minutes, append `e` to the time and save. Check
   that the field has focus, “Enter minutes.” appears and the API still reports
   1,800 seconds. Clear the field, save and reload. The time should be gone.
   For contest submission, check the chosen contest's Activity and ranking after
   a reload; no fixed sleep or worker wait is needed.
   Only a language mismatch should suggest updating the registration.
4. Open Delete log as the owner. Check that Keep log has focus and the dialog's
   accessible description includes the warning that deletion can't be undone.
   Interrupt the deletion. Check that Delete log keeps focus and Enter retries.
   Test another user and anonymous access for the changed action. Delete
   only this run's log through the supported UI and verify its removal from the
   relevant lists and scores; otherwise record retained IDs.
5. Check an empty account with JavaScript off and the profile ID in capitals.
   Check the empty summary for the current year and for all time with a
   language filter. Sign in from another tab and hold the log count read. Downloads should
   stay hidden while it loads, and appear if it fails or after the first log.
   For export changes, download both formats from your own profile and compare
   the exported count with the unfiltered Activity total across all pages.
   Exports are native attachment downloads; inspect the file, not the page.

The Webv3 specs `frontend/apps/webv3/e2e/logging.spec.ts`,
`frontend/apps/webv3/e2e/logging-form.spec.ts`, `frontend/apps/webv3/e2e/logging-activity-time.spec.ts`,
`frontend/apps/webv3/e2e/logging-layout.spec.ts`,
`frontend/apps/webv3/e2e/logging-tags.spec.ts`, `frontend/apps/webv3/e2e/logging-edit.spec.ts`,
`frontend/apps/webv3/e2e/logging-amount-precision.spec.ts`,
`frontend/apps/webv3/e2e/logging-optional-amount.spec.ts`,
`frontend/apps/webv3/e2e/logging-contests.spec.ts`, `frontend/apps/webv3/e2e/logging-session.spec.ts`,
`frontend/apps/webv3/e2e/profile.spec.ts`, `frontend/apps/webv3/e2e/current-link.spec.ts`,
`frontend/apps/webv3/e2e/activity-colours.spec.ts` and `frontend/apps/webv3/e2e/exports.spec.ts`
cover these journeys; run them with the logging fixture environment and Lab CA
trust. Their delay and abort cases intercept only the browser transport; name
that boundary in evidence.

## Avatar initials

Run Webv3’s `e2e/avatar.spec.ts` with the logging fixture environment. For a
disposable learner without a Gravatar, check the large avatar in Profile and
Settings and the small one on a log viewed by someone else. Expect FO/F for
🦊 Fox, 김민/김 for decomposed 김민 and only the first complete emoji for
👨‍👩‍👧🌻 and 🇯🇵🌻 in both sizes.

## Title language

Save a Japanese log titled “読書日記”, an Arabic one titled “كتاب ٣” and a
Japanese one titled “Café ☕”. Also check “Book ℹ️” and “Hawaiʻi” on Japanese
logs. Check Profile → Activity, the log detail,
the edit and contest back links and the administrator's Logs tab. The first
two titles use `ja` and `ar` with isolated direction. The Arabic title reads
right to left. The Latin titles and surrounding controls inherit English.
An invalid or missing code leaves the title isolated without a `lang` attribute.
For a hidden description, check the language after revealing it and confirm
the link still uses the English activity label.

## Profile Overview

On a phone, scroll until Score by tag is just below the header and Score by
activity is visible. Expand a list longer than the screen. The first six tags
stay in place and the seventh appears below them. Show fewer
stays at the bottom until it reaches the last row, then scrolls away with the
list. Collapse midway and at the end. Check that the six tags return to view.

On the yearly Profile at 390px, scroll Daily activity to January. Widen the
window to 1440px and check that all twelve month labels appear.

On Dev Reader’s Home and yearly Profile, Tab into Daily activity. Focus starts on
the latest logged day. Use the arrows to cross gaps in date order, Tab out and
Shift+Tab back, then press Enter to open that date’s logs. Check that the
accessibility tree skips unlogged days and keeps zero-point logs.

For a learner with Listening and Writing in one month, the two parts of that
month's bar under All time should differ in lightness in the light and the dark
theme, not only in hue.

On a year with registrations, add `?contests=99&language=jpn`. Follow Go to
the first page and check that the contests return with Japanese still selected.

In a year with over 50 contests, follow Next and Previous in Contests.
Check the title and one announcement per page, with focus on Contests.
Compare a direct visit to page 2. See `profile-contests.spec.ts`.

Open All time beside the years, or use `/profile/<id>/statistics/all`. Compare
the score, logs, active days and best day with `/immersion/users/<id>/summary`
without a year and with `?year=<year>`. Include a personal log outside contests.
For an account opened on 2 January, check that December logs have a year
tab and count towards Get started on home. `home.spec.ts` supplies those dates.
Select activity, language and tag, change periods and reload. Check the URL,
filtered calendar, monthly bars on desktop, annual bars and filter sheet on
mobile. In a long Tag section, press Enter on Show all. Focus stays on the last
previously visible value. Press Enter on Clear and check focus moves to the
first checked value. ArrowDown in the menu or Tab in the sheet reaches the next
value after each action. With a missing tag, press Enter on Clear filters and
check focus returns to Filters. Each breakdown ignores its own
filter and a log counts toward every one of its tags. Values the other filters
rule out stay in place, disabled at 0; no value moves when one is chosen. Contest history stays
on individual years and keeps the viewer’s usual visibility. With more than 50
contests in one year, use Next and Previous under Contests. Check that the rows
change without a document reload, the contests stay in view and the year and
filters stay selected.

## Traps

When the catalog offers a code such as `en` or `yue-hk`, verify the score
estimate, save and edit with that language. Reopen Log activity and reload it.
Both the language and activity should stay selected. Branch administrators
cannot add shared languages.

Logging and contest submission are separate steps, so creating a log does not
prove it reached a contest leaderboard. Years, dates and eligible contests
affect where a log appears. Check both amount-based and duration-based logs when
editing changes. Language-specific units must override the generic unit with the
same name.

Contest end dates include the whole UTC day; editing a log on that day keeps its
contest scoring, and scores in finished contests stay unchanged. Heatmap days and
the `?date=` filter use UTC days, so a filtered Activity list can show rows with
the neighbouring local date.
Click a day in the profile's year calendar and in the home page's activity map.
Each opens that day's Activity list without loading the app again.

Don't reload a draft when testing session recovery: drafts are intentionally
in-memory. So is a draft's idempotency key: saving the same open draft again
returns the log its first save made, and a reloaded form is a new draft.
