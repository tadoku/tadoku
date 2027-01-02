---
title: Webv3 admin users
description: The Users admin pages Webv3 serves at /admin/users, a user's Contests, Logs, Sign-ins and Audit log tabs, the inspector with their details and the rename, ban and deletion actions, a deleted user's read-only page, and their browser journeys.
sidebar_position: 3
---

# Webv3 admin users

Read this when you change the Users pages under `/admin/users`, a user's tabs or
their rename, ban and deletion actions.

The Users pages are a list and detail page in the admin frame that
[Webv3 admin](webv3-admin.md) describes, with its access rules.
`frontend/apps/webv3/src/lib/admin-users.ts` owns their reads and writes.

## List

`/admin/users` holds every account, newest first, 20 to a page, searchable by
name or email through `?q=`, with administrators' and banned accounts tagged.
The database orders every matching account before it takes the page, so a
search keeps the order across pages.

## A user's page

A user's page keeps their name, email and role above a tab bar of Contests
(`…/contests`), Logs (`…/logs`), Sign-ins (`…/sign-ins`) and Audit log
(`…/audit`), each a child route that marks itself current from the path.
`/admin/users/<id>`, which the list links to and which the retired Profile tab
used, redirects to Contests with the list's search. Tab links keep the list's `?q=` and `?page=` and drop the
open tab's own `?filter=` and `?tabPage=`. A tab with filters shows them as
pills under the tab bar through `UserTabFilters` in
`frontend/apps/webv3/src/components/AdminUserFilters.tsx`, each labelled with
its count once it is read, and touch-sized below `sm`. A tab's route
spreads `userTabSearch` from `frontend/apps/webv3/src/lib/admin-user-tabs.ts`,
which parses `?filter=`, whose first filter is the default, and `?tabPage=`,
falls back to the defaults on unknown values and leaves defaults out of the
address. Each tab that lists rows pages them 20 at a time through `?tabPage=`. While it loads,
three placeholder rows show and filters have no count yet; a failed read shows an inline error with Try
again, and a page past the end links back to the first. Times are UTC and say
so.

- **Contests** lists, newest start first, the contests the user joined, with
  languages, score and rank (`=` marks a tie), or under Organizing those they
  own, with visibility, registrations and UTC dates; private ones are included
  and titles link to the contest. A refused read reads the viewer again, which
  closes the admin pages once the session isn't an administrator's. Narrower
  than the `panel` container each contest stacks as two lines.
- **Logs** lists the user's logs, newest first, as one list at every width.
  Each row shows the log's UTC date and its name, as the public
  lists name it, linking to its page at `/logs/<id>`; its language, activity
  and amount; its tags; an NSFW log's description behind its spoiler; the
  contests it was submitted to, each linking to the contest, including
  withdrawn registrations and deleted contests; and its score. Descriptions
  are plain text, so a link in one never opens. Deleted logs stay in place,
  muted and tagged Deleted, named in full without a link to their page, since
  the website no longer shows them.
- **Sign-ins** lists the user's sign-ins in the last 90 days, newest first,
  from `GET /profile/users/{id}/sign-ins`, with each one's UTC minute, browser
  and major version, OS, method and IP address, and a User agent disclosure
  with the raw header in monospace. A sign-in through authv2's form without
  JavaScript records authv2's address as its IP. Narrower than
  the `panel` container each sign-in stacks as two lines, its address on the
  second.
- **Audit log** is one timeline of the moderation actions on the user and by
  them, newest first, from `GET /profile/users/{id}/audit-events`: bans,
  unbans, account deletion requests, log detachments, contest log corrections,
  display name changes with the old and new name, and an administrator's email
  reads. Each entry shows the action's icon, what happened, who did it
  and when, and the reason as a quote. An action on another user names them
  and links to their page; a user whose deletion has completed shows as a
  deleted user. Its filters are All, Bans for bans and unbans, and Deletion for
  deletion requests, each with its count of the user's events. A refused read
  reads the viewer again, as the Contests read does.

The inspector stays beside every tab and holds the user's details: the display
name, email, creation day, ID with Copy, and Access, whose Active, Banned or
Administrator is the role. The display name's Rename… opens a dialog for the
new name, under the rules of a name users choose, and an optional reason; it
calls `PUT /profile/users/{id}/display-name`, which changes the name everywhere
it shows and records the old and new name in the audit log until the account
is deleted. Access has Ban… or Unban…, which opens a dialog that asks for a
reason the audit log keeps. Its foot's Delete account… opens a dialog that files the
deletion once the administrator retypes the account's email address and gives a
reason, as [Account deletion](../tadoku-api/account-deletion.md#file-a-deletion)
describes. Administrators can be renamed but get neither of the others.
Filing the deletion locks the account: until the worker completes it, the foot
says "Deletion filed. The account is locked." and the display name offers no
Rename… and Access no Ban… or Unban…, also after a reload, since the admin user
read marks the account `deletion_filed`. The API refuses a rename or a role
change of a locked account with `409`, which a dialog opened before the filing
names.

## A deleted user's page

Once a deletion completes, the user's page still opens, read-only. The header
shows the deleted-user label that replaced the name, a Deleted tag and the
deletion day instead of the email address. The inspector holds the label,
deletion day and ID, with no rename, ban or deletion action. The tabs are
Sign-ins and Audit log, plus Logs and Contests once their first page shows the
deletion kept some there, or while one is open, as Contests is at first.

## Checks

`frontend/apps/webv3/e2e/admin-users.spec.ts` covers listing, search and
paging, the admin sections starting on the icon rail and keeping an expanded
or collapsed choice, opening a user with the list's search and page kept, an unknown user, the
administrator's own account, and the list and a user as separate pages on a
phone.

`frontend/apps/webv3/e2e/admin-user-tabs.spec.ts` covers a user's tabs: the
user's address opening Contests with the details and a working Copy in the
inspector, each tab at its own address under the same header and inspector, the current tab after a
reload and the browser's Back, tab links keeping the list's search and page
without the open tab's filter and page, and the tab bar at phone width; the
Logs tab's rows: a deleted log muted and tagged, without a link to its page,
and a tagged log submitted to a contest with its score, logged time and contest
link, still linked at 1280px and without sideways scrolling at phone width; a
page across a reload; a page past the end; the row's link opening the log's
public page; and its loading rows and failed read.

`frontend/apps/webv3/e2e/admin-user-contests.spec.ts` covers the Contests tab:
its rows under both filters, a filter and page across a reload, the phone
layout, a page past the end, its loading rows and failed read, and a refused
read closing the admin pages.

`frontend/apps/webv3/e2e/admin-user-sign-ins.spec.ts` covers the Sign-ins tab:
a sign-in through authv2's form without JavaScript and with a set user agent,
listed with that browser, OS and raw user agent as a table and stacked; a page
past the end across a reload; the second page of Field Reader 2's seeded
sign-ins with the list's search kept across a reload, including one without an
address or user agent; an empty tab; and its loading rows and failed read.

`frontend/apps/webv3/e2e/admin-user-audit.spec.ts` covers the ban, rename and
deletion journey. On a newly registered account it checks the Logs and
Contests tabs' and every audit filter's empty state, a ban,
whose pages then show the suspended screen, joining the Audit log tab read
before it, and its lifting from the inspector joining the open tab, both
without a reload, with Dev Admin, the UTC minute and the quoted reason,
also on a phone; Dev Admin's own log linking to the account, two pages of
further bans with the second across a reload, a page past the end of a full and
of an empty filter, a rename showing the
new name in the header, inspector, Audit log entry with both names and reason,
and the account's public profile, and then the deletion form refusing another
address and filing that account's deletion, which takes away the rename and the ban, after
which the rename entry keeps neither name. Once the worker completes it,
`frontend/apps/webv3/e2e/admin-deleted-user.ts` checks that account's read-only
page, and its Logs and Contests tabs while Field Reader 1's reads stand in for
its own. `frontend/apps/webv3/e2e/admin-user-audit-tab.spec.ts` covers the Audit
log tab itself: on Dev Reader it checks an unknown filter, a
picked filter opening at its first page across a reload, the pills on a phone,
the loading rows and failed read, loading rows while another filter loads, also
after a read the API failed, and a refused read closing the admin pages.
