---
title: Webv3 admin
description: The administration pages Webv3 serves at /admin, who can reach them, the full-width admin frame and its list and detail pages, and how the admin.tadoku.app host redirects to them.
sidebar_position: 3
---

# Webv3 admin

Read this when you change a Webv3 page under `/admin`, the admin frame or the
admin access check.

Webv3 serves Tadoku's administration pages at `/admin` on its own host. Its
account menu opens them, and Webv2's Admin link points at `/admin` on Webv3's
host. `admin.tadoku.app` is a permanent redirect to `next.tadoku.app/admin`
that keeps the path. `/admin/posts`, `/admin/pages` and `/admin/announcements`
redirect to the default namespace, `tadoku`.

## Access

Only administrators reach the admin pages, and the check happens twice.

- `frontend/apps/webv3/src/routes/admin/route.tsx` reads the viewer afresh on
  every admin navigation, before any admin page or loader runs. A visitor who
  isn't signed in is sent to authv2's login page, which returns to the requested
  admin page. Every other account gets status 404 and the site's not-found page,
  or the suspended screen for a suspended account, as on every page, so the
  admin pages are not advertised. An unavailable account service fails the page
  with 503. An open admin page closes the same way when a refresh of the viewer,
  such as on returning to the tab, ends admin access.
- Every admin server function takes `adminOnly` from
  `frontend/apps/webv3/src/lib/admin-access.ts` as its first middleware, which
  answers 403 unless the session belongs to an administrator, or 503 when the
  account service can't say. An admin change refused this way shows that the
  session no longer has admin access and keeps the page open with what was
  entered. The route check
  only decides what renders; a server function can be called without the page.
  Tadoku API enforces its own authorization on top.

Name each new admin server function in `adminServerFunctions` in
`frontend/apps/webv3/e2e/admin-shell.spec.ts`, which calls every one without a
session and as Dev Reader and expects 403.

## Frame

`frontend/apps/webv3/src/components/AdminShell.tsx` renders admin pages in
paper-ui's `adminFrame()` instead of the site shell: the site's header band at
full width, with the brand linking to the site's home and the account menu,
whose Admin link reads Home inside the admin; the admin sections in a sidebar
beside a content column without the site's maximum width; no footer and no
announcements. Below the `lg` breakpoint the sidebar and account menu hide, and
the header's menu offers the sections and the account's links, as the site's
header does. The sidebar is a paper band like the header, and admin tables sit
on a paper surface, as the leaderboard does. Tables and editors fill the column;
give forms and other reading content their own measure. Add each area's sidebar
link, with its icon, in `adminSections` when its pages land.

The sidebar starts collapsed to an icon rail through paper-ui's `Sidebar` `rail`: icons
keep their place, section titles become dividers, the current page shows as a
soft tile and each icon names itself in a tooltip. The browser remembers the
choice to expand or collapse it in the `admin_sidebar` cookie, the same on every
admin page, which the admin route's loader reads
through `frontend/apps/webv3/src/lib/admin-sidebar.ts`, so the server renders
the frame at the width it keeps. While the admin route checks access and loads,
an account already known as an administrator sees the admin frame with the
header's loading rail, and anyone else the site's frame.

### List and detail pages

A section whose records are browsed one at a time lays out as a list beside
the selected record with `AdminListDetail` and `AdminDetail` in
`frontend/apps/webv3/src/components/AdminListDetail.tsx`. From `lg` a list column sits beside the record, whose
route is a child of the list's. The record has a tab bar, under its optional
header, only when it has more than one view, and its optional inspector sits
beside it from `xl` and below it under `xl`. A `flush` record, such as the CMS editor, fills its column edge
to edge and brings its own tabs. The inspector is a named landmark of
`InspectorRow`s, each a small label with the `InspectorAction`s that change it
on the same line and its value below, and an optional foot held at its bottom
edge for the record's destructive action. That action is a `destructive-ghost`
button ending in an ellipsis, such as Delete page…, that opens a dialog naming
the record; only the dialog's committing button is filled red. Below `lg` the list is the page, the record opens as
its own page and its header links back to the list. Keep the list's search and
page in the address of every record link.

Admin code stays out of member pages' scripts. Admin modules are imported only
from admin routes and other admin modules, and every admin route with a loader
sets `codeSplitGroupings: [['loader', 'component']]`: TanStack Router keeps loaders
in the entry script by default, which would carry the admin queries to every
page. The CMS editor's CodeMirror and Prettier load only when an editor opens.

## Pages

- **Dashboard** (`/admin`): the account count, the latest official round's
  participants, languages and score, and the top five of that round and of the
  current year. Each card shows its own failure state.
- **Users** (`/admin/users`): a list and detail page. The list holds every
  account, 20 to a page, searchable by name or email through `?q=`, with
  administrators' and banned accounts tagged. A user's page keeps their name,
  email and role above a tab bar of Profile (`/admin/users/<id>`), Contests
  (`…/contests`), Logs (`…/logs`), Sign-ins (`…/sign-ins`) and Audit log
  (`…/audit`), each a child route that marks itself current from the path. Tab
  links keep the list's `?q=` and `?page=` and drop the open tab's own
  `?filter=` and `?tabPage=`. A tab with filters shows them as pills under the
  tab bar through `UserTabFilters` in
  `frontend/apps/webv3/src/components/AdminUserFilters.tsx`, each labelled with
  its count. A tab's route spreads `userTabSearch` from
  `frontend/apps/webv3/src/lib/admin-user-tabs.ts`, which parses
  `?filter=`, whose first filter is the default, and `?tabPage=`, falls back to
  the defaults on unknown values and leaves defaults out of the address.
  Contests, Sign-ins and Audit log show a placeholder. Profile shows
  display name, email, creation day, role and ID. Logs lists the user's logs,
  newest first, 20 to a page through `?tabPage=`, with each one's UTC date,
  activity, description as plain text, language and amount; deleted logs stay
  in place, muted and tagged Deleted. When the tab is narrower than the `panel`
  container, as beside both the list and the inspector or on a phone, each log
  stacks as two lines. While it loads, three placeholder rows show; a failed
  read shows an inline error with Try again, and a page past the end links back
  to the first. The inspector stays beside
  every tab. Its Access row shows Active, Banned or
  Administrator, with Ban… or Unban…, which opens a dialog that asks for a
  reason the audit log keeps. Its foot's Delete account… opens a dialog that
  files the deletion once the administrator retypes the account's email address
  and gives a reason, as
  [Account deletion](../tadoku-api/account-deletion.md#file-a-deletion)
  describes. Administrators get neither action. `frontend/apps/webv3/src/lib/admin-users.ts`
  owns the reads and writes.
- **Languages** (`/admin/languages`): a list and detail page of the languages
  learners can log. The list holds every language with its code, searched by
  name or code in the browser as the search changes, which the address keeps
  through `?q=`. A language's page (`/admin/languages/<code>`) shows its display
  name, code, ISO 639-3 name, or that the code is not in the ISO
  639-3 list, and a link to its ISO 639 page. Its inspector's Display name row
  has Rename, which edits the name in place: Enter saves, Escape puts it back.
  A rename confirms with a toast whose Undo writes the earlier name back; the
  code never changes, so that undoes the whole change. Only the latest rename's
  Undo works, once, and it closes when the language does. Add in the
  list's header opens a form at `/admin/languages/new-language`, an address no
  code can take, that picks the language from ISO 639-3 or takes a typed code,
  other than `.` or `..`, which can't change afterwards; Add language tops its
  inspector, and the added language opens with a toast, outside any search. Languages have no deletion. Every tenant shares
  the language list, so only production administrators can change it, and any
  other tenant's change is refused with that explanation beside what was
  entered; see [Shared data](../architecture/authorization.md#shared-data). The
  ISO 639-3 list in `frontend/apps/webv3/src/lib/iso639-3.ts` is generated, and
  only a language's page and the new-language form load it.
- **Posts and pages** (`/admin/posts/<namespace>`, `/admin/pages/<namespace>`):
  list and detail pages. The list holds a namespace's documents, drafts
  included, 20 to a page, each with its slug, when it was last saved and its
  status as a coloured dot, named by its tooltip and the end of the row's
  accessible name: a draft, a scheduled document whose publication time is
  ahead, or a published one. The list reads no document bodies. Above it a
  namespace picker lists every namespace that holds that kind of document with
  how many it holds, read from `GET /content/posts` and `GET /content/pages`
  without holding up the list, marks the current one, and opens one that isn't
  listed by name. A document opens in its editor at
  `/admin/<kind>/<namespace>/<id>`, a new one at `/admin/<kind>/<namespace>/new`;
  the old `/<id>/edit` address redirects to the editor. The editor is one flat
  surface: a borderless title and the body in CodeMirror, formatted with
  Prettier by an icon button at the right of the write pane's header. While the editor is at least 900px wide, measured on the editor
  itself rather than the viewport, the preview sits beside the body under a
  Write tab; below that, Edit and Preview are tabs of their own. The preview
  sanitizes page HTML with DOMPurify's defaults and renders post Markdown as
  the blog does. A saved document's Versions tab lists its versions beside the
  one chosen, the newest at first, shown as the site would; on a narrow editor
  the chosen one follows the list. Restoring an earlier one saves its title and
  body as the current ones at once, after asking when the editor holds unsaved
  changes. The
  inspector, the Publishing landmark, starts with the save buttons: a draft,
  new or saved, has Save draft and Publish, which saves the form and publishes
  it; a scheduled or published document has Save changes, which keeps its
  publication. Below them comes why the last change failed; what it did shows
  as a toast, one at a time. The
  Status row shows Draft, Scheduled with Goes live and its UTC time, or
  Published with Since and its day, and on its label line the changes that
  status allows: Schedule… for a saved draft, Publish now and Unschedule for a
  scheduled document, and Unpublish for a published one. A publication time is
  never edited in place; to move it, the document goes back to a draft and is
  scheduled again. Schedule… opens a UTC time field with Cancel and Schedule,
  which takes only a future time.
  These changes write only the saved document's publication, Publish now at the
  server's current time, and leave unsaved changes in the form. Their toast, and
  that of Publish on a saved draft, has an Undo that writes the previous
  publication back onto the document as it is then; it closes with the editor. The Address
  row shows the slug as the document's public address, a link to the page for
  a published document in the `tadoku` namespace, which the site shows. Its
  Edit turns it into an input with a button that makes it from the title, and
  Enter or Escape closes it. A new document's slug follows its title until it
  is edited by hand. A saved document's foot has Delete page… or Delete
  post…, which deletes it after a dialog that names it. Every save, publication change, restore and delete replaces the
  whole document, so the editor runs one at a time: while one is pending, the
  others are disabled and the title, body and inspector fields are read-only. After a save the form holds the document as the
  API returned it, and a newer read of the document fills every field without
  unsaved changes. Leaving the document with unsaved changes, including a
  half-typed publication time, through the list, the namespace picker, the back
  link or by closing the tab, asks first; a read that fails or never answers
  while the editor is open keeps it open and says so. Saving with an
  empty title or body opens the tab that shows it, and an empty slug opens its
  input. A new document's save lands
  on its editor. The editor's status compares times against the server's clock,
  read by its loader alongside the document and carried forward by elapsed time,
  so a browser clock set wrong doesn't change them; the list's statuses compare
  against the server's time at each read of the list, which a write rereads. `frontend/apps/webv3/src/lib/admin-content.ts` owns both kinds' reads
  and writes.
- **Announcements** (`/admin/announcements/<namespace>`): a list and detail
  page. The list holds a namespace's announcements, ended ones included, 20 to
  a page, each with its window as a coloured dot, named by its tooltip and the
  end of the row's accessible name: active, scheduled while its start is ahead,
  or ended; and when it starts, ends or ended. Windows compare against the
  server's time at each read of the list. The namespace picker opens another
  namespace by name; there is no list of namespaces that hold announcements. An
  announcement opens in its editor at `/admin/announcements/<namespace>/<id>`, a
  new one at `/admin/announcements/<namespace>/new`; the old `/<id>/edit`
  address redirects to the editor. The editor holds a borderless title, which
  members never see, and the Markdown content in CodeMirror, above a preview of
  the banner members will see. The inspector, the Publishing landmark, starts
  with Create announcement or Save changes, then why the last save failed; what
  it did shows as a toast. The Status row shows Active, Scheduled or Ended with
  the window's UTC start and end, and its Edit opens both times as fields with
  Cancel; a new announcement's fields are open from the start. The window must
  end after it starts. The Banner row holds the style and the optional link,
  which shows Learn more for an HTTPS address or a path on Tadoku. The foot's
  Delete announcement… deletes it after a dialog that names it. Leaving it with
  unsaved changes asks first, and a new announcement's save lands on its
  editor. `frontend/apps/webv3/src/lib/admin-announcements.ts` owns the reads
  and writes.

## Checks

`frontend/apps/webv3/e2e/admin-shell.spec.ts` covers the login redirect for a
visitor, the 404 for Dev Reader on admin paths, the 403 from every admin server
function without a session and as Dev Reader, admin pages closing after the
session switches to Dev Reader, the bare section addresses opening the default
namespace, and the frame for Dev Admin: the
dashboard, the absence of the site navigation and footer, the full-width
content column and the header menu at phone width. `frontend/apps/webv3/e2e/admin-users.spec.ts`
covers listing, search and paging, the rail the users pages keep without
changing the stored choice, opening a user with the list's search and page kept,
an unknown user, the administrator's own account, a ban and its lifting on a
newly registered account, whose pages show the suspended screen in between, the
deletion form refusing another address and then filing that account's deletion,
and the list and a user as separate pages on a phone. `frontend/apps/webv3/e2e/admin-user-tabs.spec.ts`
covers a user's tabs: each at its own address under the same header and
inspector, the current tab after a reload and the browser's Back, tab links
keeping the list's search and page without the open tab's filter and page,
and the tab bar at phone width; and the Logs tab's rows with a deleted log as a
table and stacked, a page across a reload, a page past the end, and its
loading rows and failed read. The ban journey in `admin-users.spec.ts` checks
the Logs tab's empty state on its new account. `frontend/apps/webv3/e2e/admin-languages.spec.ts`
covers searching, a language at its own address and the browser's Back, the
ISO 639-3 picker, field validation, the refusal of adding and renaming in a
branch tenant with what was typed kept, and the list and a language as separate
pages on a phone. Only production accepts a change, so its successful rename
with Undo, add and duplicate code run a local Webv3 whose language writes and
list get stand-in answers. `frontend/apps/webv3/e2e/admin-content.spec.ts` covers a page
from draft to published and public, in the editor and its list row at once, its versions, a restore and its deletion,
HTML sanitizing, a new document's slug following its title until it is edited,
a formatted post, scheduling, rescheduling and unscheduling, a duplicate slug, the old edit
address, the editor's split and tabs at a wide and a narrower width, the
namespace picker's counts, opening a namespace that isn't listed, editing a
post opened from the list across a reload, and the list and a post as separate
pages on a phone. `frontend/apps/webv3/e2e/admin-content-drafts.spec.ts` covers
a save from the Preview tab opening the empty title, leaving unsaved changes
through the list, the namespace picker and closing the tab, restoring a version
over them, a half-typed publication time counting as one, discarding them, a
read after a save that fails or never answers keeping the editor open, and
every other write and field waiting while Publish is pending. `frontend/apps/webv3/e2e/admin-announcements.spec.ts` covers an
announcement from creation to showing to members, its window validation, link
preview and an edit kept across a reload and the old edit address, until its
deletion hides it; leaving unsaved changes; and the list and an announcement as
separate pages on a phone.
`frontend/apps/webv3/e2e/admin-write-failures.spec.ts` fails a
page's save, publish and delete, an announcement's save and delete, a ban and
an account deletion once as an outage and once after the session ends behind
the open page, checks that each names the difference and keeps what was
entered, then retries each to success.
