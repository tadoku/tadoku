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

The sidebar collapses to an icon rail through paper-ui's `Sidebar` `rail`: icons
keep their place, section titles become dividers, the current page shows as a
soft tile and each icon names itself in a tooltip. The browser remembers the
choice in the `admin_sidebar` cookie, which the admin route's loader reads
through `frontend/apps/webv3/src/lib/admin-sidebar.ts`, so the server renders
the frame at the width it keeps. While the admin route checks access and loads,
an account already known as an administrator sees the admin frame with the
header's loading rail, and anyone else the site's frame.

### List and detail pages

A section whose records are browsed one at a time lays out as a list beside
the selected record with `AdminListDetail` and `AdminDetail` in
`frontend/apps/webv3/src/components/AdminListDetail.tsx`, and names its path in
`listDetailSections` in `AdminShell`. There the sidebar stays on its icon rail
without its collapse control, and the `admin_sidebar` cookie keeps the choice
made on other pages. From `lg` a list column sits beside the record, whose
route is a child of the list's. The record has a tab bar only when it has more
than one view, and its optional inspector of actions sits beside it from `xl`
and below it under `xl`. A `flush` record, such as the CMS editor, fills its
column edge to edge and brings its own tabs, and its inspector's sections use
`InspectorSection`. Below `lg` the list is the page, the record opens as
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
  administrators' and banned accounts tagged. A user's page
  (`/admin/users/<id>`) shows their profile: display name, email, creation day,
  role and ID. Its inspector bans the account or lifts its ban, with a reason
  the audit log keeps, and files its deletion once the administrator retypes
  its email address and gives a reason, as
  [Account deletion](../tadoku-api/account-deletion.md#file-a-deletion)
  describes. Administrators get neither. `frontend/apps/webv3/src/lib/admin-users.ts`
  owns the reads and writes.
- **Languages** (`/admin/languages`): the languages learners can log, filtered
  by name or code in the browser. Adding one picks it from ISO 639-3 or takes a
  typed code, which can't change afterwards; editing renames it. Every tenant
  shares the language list, so only production administrators can change it,
  and any other tenant's change is refused with that explanation; see
  [Shared data](../architecture/authorization.md#shared-data). The ISO 639-3 list in
  `frontend/apps/webv3/src/lib/iso639-3.ts` is generated, and the dialog that uses
  it loads only when it opens.
- **Posts and pages** (`/admin/posts/<namespace>`, `/admin/pages/<namespace>`):
  list and detail pages. The list holds a namespace's documents, drafts
  included, 20 to a page, each with its slug, when it was last saved and its
  status: a draft, a scheduled document whose publication time is ahead, or a
  published one. Above it a namespace picker lists every namespace that holds
  that kind of document with how many it holds, read from `GET /content/posts`
  and `GET /content/pages`, marks the current one, and opens one that isn't
  listed by name. A document opens in its editor at
  `/admin/<kind>/<namespace>/<id>`, a new one at `/admin/<kind>/<namespace>/new`;
  the old `/<id>/edit` address redirects to the editor. The editor is one flat
  surface: a borderless title and the body in CodeMirror, formatted on request
  with Prettier. While the editor is at least 900px wide, measured on the editor
  itself rather than the viewport, the preview sits beside the body under a
  Write tab; below that, Edit and Preview are tabs of their own. The preview
  sanitizes page HTML with DOMPurify's defaults and renders post Markdown as
  the blog does. A saved document's Versions tab lists its versions; an earlier
  one can be viewed, and restoring it saves its title and body as the current
  ones at once, after asking when the editor holds unsaved changes. The
  inspector's Publishing section holds the saved status, the slug, made from
  the title for a new document, and the optional publication time in UTC; why
  the last change failed or that a save succeeded; the save button; Publish,
  Cancel schedule or Unpublish; when it was last saved; and View on site for a
  published document in the `tadoku` namespace, which the site shows. Its
  Danger zone deletes the document. The save button writes the form and names
  what that does to the public site: Save draft, Schedule, Publish or Update
  published, and Unpublish and save draft or Unpublish and schedule for a
  published document. Publish, Cancel schedule and Unpublish change only the
  saved document's publication, Publish at the server's current time, and leave
  unsaved changes in the form. Every save, publication change, restore and
  delete replaces the whole document, so the editor runs one at a time: while
  one is pending, the others are disabled and the title, body and inspector
  fields are read-only. After a save the form holds the document as the
  API returned it, and a newer read of the document fills every field without
  unsaved changes. Leaving the document with unsaved changes, including a
  half-typed publication time, through the list, the namespace picker, the back
  link or by closing the tab, asks first; a read that fails or never answers
  while the editor is open keeps it open and says so. Saving with an
  empty title or body opens the tab that shows it. A new document's save lands
  on its editor. The editor's statuses and save labels compare times against
  the server's clock, read by its loader and carried forward by elapsed time,
  so a browser clock set wrong doesn't change them; the list's statuses compare
  against the server's time at each read of the list, which a write rereads. `frontend/apps/webv3/src/lib/admin-content.ts` owns both kinds' reads
  and writes.
- **Announcements** (`/admin/announcements/<namespace>`): every announcement with
  whether it is active, scheduled or ended. The editor writes the title members
  never see, an optional link and the Markdown content. Its publishing panel, as
  in the CMS editor, holds the saved status, the style, the UTC window, which
  must end after it starts, the save button and Delete, above the banner members
  will see. `frontend/apps/webv3/src/lib/admin-announcements.ts` owns them.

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
and the list and a user as separate pages on a phone. `frontend/apps/webv3/e2e/admin-languages.spec.ts`
covers filtering, the ISO 639-3 picker, field validation and the refusal of
adding and renaming in a branch tenant. A successful change can only run
against production. `frontend/apps/webv3/e2e/admin-content.spec.ts` covers a page
from draft to published and public, in the editor and its list row at once, its versions, a restore and its deletion,
HTML sanitizing, a formatted and scheduled post, a duplicate slug, the old edit
address, the editor's split and tabs at a wide and a narrower width, the
namespace picker's counts, opening a namespace that isn't listed, editing a
post opened from the list across a reload, and the list and a post as separate
pages on a phone. `frontend/apps/webv3/e2e/admin-content-drafts.spec.ts` covers
a save from the Preview tab opening the empty title, leaving unsaved changes
through the list, the namespace picker and closing the tab, restoring a version
over them, a half-typed publication time counting as one, discarding them, a
read after a save that fails or never answers keeping the editor open, and
every other write and field waiting while Publish is pending. `frontend/apps/webv3/e2e/admin-announcements.spec.ts` covers an
announcement showing to members until it is deleted.
`frontend/apps/webv3/e2e/admin-write-failures.spec.ts` fails a
page's save, publish and delete, an announcement's save and delete, a ban and
an account deletion once as an outage and once after the session ends behind
the open page, checks that each names the difference and keeps what was
entered, then retries each to success.
