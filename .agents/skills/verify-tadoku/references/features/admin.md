# Administration

## Find it

Sign in as a development administrator on the Webv3 host, then user menu →
**Admin**, which opens `/admin`; see
[Webv3 admin](../../../../../docs/docs/frontend/webv3-admin.md). The sidebar's
sections are Overview (Dashboard at `/admin`), Content (Posts, Pages and
Announcements) and Platform (Languages, Users and, while `oauth-apps` is on for
the administrator, Applications). Content routes use namespace `tadoku`: `/admin/posts/tadoku`, `/admin/pages/tadoku`,
`/admin/announcements/tadoku`, each with `/new`; the bare
`/admin/posts`, `/admin/pages` and `/admin/announcements` open that namespace.
Posts and pages are list and detail pages: a document opens in its editor at
`/admin/posts/<namespace>/<id>` beside the list, with Write or Edit and
Preview, and Versions, as tabs, and Publishing in its inspector, with
Delete post… or Delete page… at its foot; the old `/<id>/edit` address
redirects there. The list's namespace picker counts each namespace's documents
and opens another by name.
Announcements are list and detail pages the same way, with their window,
style and link in the inspector and Delete announcement… at its foot.
Platform/moderation routes are `/admin/languages`, `/admin/users` and
`/admin/apps`, whose apps open at `/admin/apps/<id>`; a
language opens at `/admin/languages/<code>` and the new-language form at
`/admin/languages/new-language`, keeping the list's `?q=`, and a user
opens at `/admin/users/<id>`, keeping the list's `?q=` and `?page=`, with
Contests, Logs, Sign-ins and Audit log tabs at `…/contests`, `…/logs`,
`…/sign-ins` and `…/audit`; the bare address redirects to Contests. Its
inspector holds the account's details and renames it, until its deletion is
filed. Its Access section bans
or lifts the ban of a non-admin user, also until then, and its foot files the account's deletion;
administrators get neither of those two.

## Verify

- First open the branch's Webv3 host link and prove the API response's
  `X-Dev-Selected` names your route before any write. A frontend-only branch
  uses the base API with its branch tenant; require an API overlay only for
  changed API code. Check real administrator access: Dev Reader gets the
  not-found page on `/admin` paths, an anonymous visitor is sent to login, and
  neither gains management rights through a visible button.
- Check that the Dashboard's Round score, both leaderboards and the scores on
  a user's Contests tab show one decimal place even for whole scores. Check
  both the table and stacked rows. Counts and ranks stay whole.
- Content: create an owned draft with a unique slug/title, preview, edit, save
  and reload. Check the editor's split at 1920px and tabs at 1440px, and the
  list and editor as separate pages at phone width, and that leaving unsaved
  changes asks first. Exercise publish/unpublish/delete only when in task scope, and
  confirm the corresponding [public page/post](content.md) in that branch.
  Format a page containing a JSON example in `<pre>`. Check that escaped
  quotes survive in Preview. Posts use the editor's Markdown path. Exercise empty
  fields, cancel and publication state rather than only a success toast.
  Hold the saved post read after **Save draft**. Dismiss **Saved.** while the
  outgoing editor is inert, then release the read and check that the post opens for editing.
  Save a post or page titled `A!` with a body. Check that the generated slug
  `a` opens for editing with the two-character minimum. Correct it and save.
  Try 201 characters, `chapter/one`, `chapter\one` and `..`. Each save should
  focus the slug and explain the error. Save with 199 letters and an emoji,
  then reload and check the address, title and body.
  Submit a new post with a duplicate slug using Enter on Save draft. Check
  that the slug error appears and Save draft has focus. Change the slug to
  `chapter/one` and save again. Only the slash error should remain. Repeat
  with a distinct valid slug and a blank title. Only the title error should
  appear. Correct the title, save and reload to check the address and body.
  On a saved draft,
  Cancel or Escape returns focus to the Schedule… button. Press Enter in the time field
  or on Schedule. Focus moves to Publish now on success and stays on the
  original control on failure. Publish moves focus to Save changes.
  Publish now, Unschedule and Unpublish keep focus in the Status row,
  on the action that failed or on the one that replaced it.
  Publish a page with `#3` in its slug. View on site must open that page with
  `%233` in the path.
- In Users, Posts, Pages and Announcements with more than 20 records, follow
  Next and open page 2 directly. Check that the tab title includes page 2.
  Open a record and check its own title, then go Back to the list. Page 1
  should omit the number and no list title should include the search query.
  In Posts, Pages and Announcements, try a 51-letter mixed-case ASCII namespace. The picker
  should stay open with an error and a direct editor link should return 404.
  Remove one letter, open the namespace and save a record. Check that both
  the list and editor URLs preserve its case and the record survives a reload.
  Open a record in `study.notes` through the picker and directly. Check that
  the picker rejects `.` and `..` without navigating away.
  For Posts, Pages and Announcements, open a populated namespace with
  `?page=99` beyond its last page. Follow **Go to the first page** and check
  that the same namespace's records appear. An empty namespace has no such link.
- Announcements: verify title/body/style/link and start/end window, reload the
  edit form, then observe the matching public display. Save a title and link
  with surrounding spaces (use a nonbreaking space for the URL). Check both
  show the trimmed values. Change them through the API while the editor is
  open. The next read should update fields without unsaved edits, and saving
  just the style should keep the newer values. Keep an announcement open
  across its start and end with an unsaved title. The list and inspector
  should both switch to Active, then Ended, even if a save refreshed the
  list slowly. The title should keep the edit. Use owned records only.
- Languages: search by name/code, check no-match and clear, open a language and
  check its ISO 639-3 reference, then Rename and New language. A branch tenant
  refuses every language change inline, keeping what was typed; only
  production accepts one, so the spec's successful rename with Undo and add run
  against stand-in API answers. Existing language codes aren't editable.
  In both forms, paste 99 copies of `𠮷` followed by `語`. The branch refusal
  should keep all 100 characters, including the final `語`.
  Use the language test server for HTTP 400 responses with a message and
  `invalid_code` or `invalid_name`. Check New language and Rename keep the
  input, show the message beside the field and clear it on correction.
  For a stale tab, replace the rename refusal reason with an unknown one.
  Check that the save error appears and the typed name stays in the field.
- With contest moderation enabled, open `/contests/<id>/moderation` for an
  unfinished contest. **Back to site** returns to its public leaderboard.
  As Dev Organizer, expand the sidebar and reload. It stays expanded and
  offers only **Leaderboard** and **Audit log**. On a phone, switch between
  them from the header menu.
  Check that an unflagged account gets a 404 and that `/admin/contests` is gone.
  As Dev Admin, hold a participant search response and check that the current
  rows and logs stay visible, dimmed and marked busy with a loading status
  until the results arrive. Opening a visible row during a held search restores
  the displayed query. Repeat held responses for participant pages, logs and
  audit entries. Open a log from the
  list. The inspector should use that entry after both access checks finish.
  Choose **View original**. The current profile log opens at `/logs/<id>` in a
  new tab. Close it and check the contest entry is still selected and unchanged.
  Switch to Dev Reader in another tab. Opening a cached log must show the
  not-found page without revealing its details.
  As Dev Admin, open a reader’s log in two tabs. Choose **Edit contest log**.
  Change the amount and unit, check the contest score, then save. The new
  values should survive a reload, and one Back after cancel or save should
  close the inspector while direct editor links still cancel and save to the
  inspector. Check that the reader’s profile and a
  second contest still show the original. Change the amount in the older
  tab and try to save. The editor should refuse the stale draft and offer
  to reload. On a timed entry, cancel once, then save with the description
  cleared. See `frontend/apps/webv3/e2e/moderation-correction.spec.ts`.
  As Dev Admin, choose **Update registration**.
  Check that the address includes the participant and `registration` (the
  leaderboard page the editor opened from), and that pasting `registration`
  without `participant` does not carry it across pagination. Back returns to
  the participant, Forward and reload reopen the editor, and one Back after
  cancel or save leaves the participant without a duplicate default list or
  reopened editor entry even after paging. Change a language and page through
  the leaderboard. The unsaved selection stays with the same participant.
  From the editor, visit **Users → Logs** for the participant, then use
  browser history to return to the editor. Drop a language with a log and
  check the withdrawal preview. Add a matching
  log as the participant before saving. The first save should refresh the
  preview and keep both logs. Save again and go back to **Logs** without
  reloading. The log should remain without the withdrawn contest link.
  Repeat with the first Logs response held until after the save. Release it
  before going back and check that the contest link still stays off the log.
  Reopen the contest and check the leaderboard and participant audit log
  after a reload. Finished contests have no edit action.
- Users: the list and its search results put the newest account first, also on
  later pages. Search by name/email, clear and verify empty results, then open a
  user from the list and check the inspector's details, and below `lg` the way back. The Logs
  tab lists a learner's logs with their UTC date, tags, score and contests,
  each linking to its public page; deleted ones are muted and tagged Deleted in
  place, without that link.
  The Sign-ins tab shows the browser, OS and raw user agent of a sign-in
  through authv2 with JavaScript off; its IP is authv2's address by design.
  After a ban and its lifting, the Audit log tab lists both with their reasons
  under All and Bans; see
  [Webv3 admin users](../../../../../docs/docs/frontend/webv3-admin-users.md).
  For moderation changes, use a disposable identity, confirm/cancel the action,
  reload, and verify the affected user's real journey in another context. Record
  both UI state and API result. Do not ban shared fixture users or alter their roles.
  Open Rename… and check that the dialog's accessible description says where the new name appears.
  Open Ban…, Delete account… and an app's moderation dialogs. The first field
  should have focus and its accessible description should say what the action
  does; Approve… has no field, so Cancel has focus and says it.
  Replace a failed suspension's reason with an unknown one. Check that the
  dialog advises reloading and keeps the typed reason.
- In Moderation, use the fault proxy in `admin-write-failures.spec.ts` to return
  HTTP 409 with `account_deletion_in_progress` when saving a registration.
  Check that the editor reports nothing was saved, hides the preview and
  disables Languages and Save changes. Cancel should return to the original
  registration. Do not file a deletion.
- Delete only accounts you registered in the branch tenant, never fixture
  users. The worker deletes a filed account within seconds; the next list load
  no longer shows it, and filing again answers that it no longer exists. Its
  page at `/admin/users/<id>` still opens, read-only: tagged Deleted, with its
  label, deletion day and ID in the inspector and no rename, ban or deletion action.

## Traps

- In Moderation on desktop, edit the leader without selecting a row. Preview
  dropping a language, then delete its only log in the leader's session so
  they fall to second place. Save the stale preview. The editor should keep
  the same participant and draft, show the conflict and report no withdrawals.
  Check that both registrations still have their original languages.
  Repeat with 21 participants and select the reader in 20th place. When
  deleting the log moves them to page 2, the editor should still show the
  draft and updated impact, and reloading either the original registration URL
  or the original detail URL should reopen the moved participant at rank 21
  without substituting the new rank 20 occupant. Cancel and check their
  original languages on page 2.
- With 21 participants, edit a reader on page 1 and remove a language with
  one counted log. Click **Next page**, then **Previous page**. Both pages
  should keep the reader, proposed languages and withdrawal preview in the
  editor. Cancel and reload. The original languages and log should remain.

Content namespace and environment selection are different. Changing namespace
doesn't switch branches. Accounts, application records, roles and
named-user Flipt access use the selected branch tenant and its
`test/tadoku_<route>` namespace; roles in `tadoku/prod` do not apply there. Do
not change shared credentials or canonical roles through a branch test. Feature
access is distinct from global Flipt flag policy. Don't modify
global flags or expose its administration interface to make a UI test pass.
Webv3's `/admin` has no feature-access control. To grant fixture accounts a
gated feature in your branch, follow
[Development data](../../../../../docs/docs/develop/development-data.md#feature-flags-for-fixture-accounts).
Use the protected Flipt operator UI for rollout policy changes.
CMS copy-only requests are not application-code tasks; obey `AGENTS.md` rather
than checking those edits into Git. Record retained test records instead of
deleting data you did not create.

## Source anchors

[Admin routes](../../../../../frontend/apps/webv3/src/routes/admin/),
[sidebar](../../../../../frontend/apps/webv3/src/components/AdminShell.tsx),
[content list](../../../../../frontend/apps/webv3/src/components/AdminContentList.tsx),
[content editor](../../../../../frontend/apps/webv3/src/components/AdminContentEditor.tsx),
[admin server functions](../../../../../frontend/apps/webv3/src/lib/).

## Retained email API

Administrators can inspect their selected tenant with `GET /api/internal/emails`
and `GET /api/internal/emails/{id}` on its branch host once its email gateway
rule is installed. An unconfigured gateway returns 404 before the API; retain
that result as an unmet public-route prerequisite. An operator running
`tadoku-tenant access-token create` under `kubectl exec -it` can mint a branch
`email:read` token without a shared login; it refuses captured stdout and CI.
Never capture the token in agent output; without private token handling, use an
approved session or a disposable E2E fixture instead.
Confirm token list/detail reads, rejection on another business route and another
scoped API branch, and expiry/revocation. Retain only sanitized status/body
assertions and metadata; never retain the token or pass it through Job logs.
Cookie-admin verification needs an already approved session or owned provider
fixtures; disposable HTTP gateway E2Es complement the required live branch gate. There is no email UI or
public send endpoint. Verify a produced email becomes `held` in development,
read back its template/params as Dev Admin, and confirm Dev Reader and anonymous
requests are denied. Check `X-Dev-Selected` and the actual API overlay backend.
Production rows require an audit entry for each returned message; use disposable
HTTP E2Es for production-tenant audit and SMTP delivery cases, never production
email or shared account mutations. See the [email feature guide](../../../../../docs/docs/tadoku-api/email.md).
