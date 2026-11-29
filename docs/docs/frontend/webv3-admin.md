---
title: Webv3 admin
description: The administration pages Webv3 serves at /admin, who can reach them, the full-width admin frame and how they run beside the admin app until it is retired.
sidebar_position: 3
---

# Webv3 admin

Read this when you change a Webv3 page under `/admin`, the admin frame or the
admin access check.

Webv3 serves administration pages at `/admin` on its own host, ported one area
at a time from the [admin app](admin.md). Until every area is ported and the
admin host redirects here, both run against the same API and tenant, so each
ported page can be compared with the admin app's page side by side. Webv3's
account menu still opens the admin app.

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
  answers 403 unless the session belongs to an administrator. The route check
  only decides what renders; a server function can be called without the page.
  Tadoku API enforces its own authorization on top.

Name each new admin server function in `adminServerFunctions` in
`frontend/apps/webv3/e2e/admin-shell.spec.ts`, which calls every one without a
session and as Dev Reader and expects 403.

## Frame

`frontend/apps/webv3/src/components/AdminShell.tsx` renders admin pages in
paper-ui's `adminFrame()` instead of the site shell: a full-width header with
the brand, an Admin label and the account menu; the admin sections in a sidebar
beside a content column without the site's maximum width; no footer and no
announcements. Below the `lg` breakpoint the sidebar hides and a Sections
button opens the same navigation in a drawer. Tables and editors fill the
column; give forms and other reading content their own measure. Add each
area's sidebar link in `adminSections` when its pages land.

Admin code stays out of member pages' scripts: admin routes are code-split, and
admin modules are imported only from them and from other admin modules.

## Pages

- **Dashboard** (`/admin`): the account count, the latest official round's
  participants, languages and score, and the top five of that round and of the
  current year. Each card shows its own failure state.

## Checks

`frontend/apps/webv3/e2e/admin-shell.spec.ts` covers the login redirect for a
visitor, the 404 for Dev Reader on admin paths, the 403 from every admin server
function without a session and as Dev Reader, admin pages closing after the
session switches to Dev Reader, and the frame for Dev Admin: the
dashboard, the absence of the site navigation and footer, the full-width
content column and the drawer at phone width.
