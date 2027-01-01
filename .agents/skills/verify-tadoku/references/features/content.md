# Public content and navigation

## Verify

- In a fresh anonymous context, open the homepage and follow the affected
  navigation link. Check loaded content and relevant API responses, not just the
  page shell. Exercise desktop and narrow viewports when layout changes.
  At 390 and 768 px, check that a five-digit Points logged total and its decimal
  stay together above the standings, including with the phone menu open.
- At 640 × 360, open the phone menu with Enter. Tab past Guide as a guest or
  Log out as Dev Reader. The menu closes and the next page control keeps
  focus. Escape inside the menu returns focus to Open menu. Follow Blog,
  reopen the menu and go Back. The menu closes and the home heading has focus.
- On desktop, save a new learner's first log. Hold the log detail read and
  open the account menu with Enter. Release the read. The page announces
  its title and Profile keeps focus. Press Enter to open the profile and
  check that its heading receives focus. Repeat with the menu closed and
  check that Log detail receives focus.
- In the newest post on Blog, check that the excerpt keeps `C# and C++` and
  `5 - 3 > 1` intact. Check that nested bullets disappear from the excerpt
  and that a Markdown image appears only in the full post.
- Read a blog post and a CMS page, reload and navigate back. Test missing slugs or
  empty lists in an owned branch fixture when affected; an API error must never
  render as content.
- In the Guide's Ebooks example, check that こころ has `lang="ja"` and
  the surrounding paragraph still inherits English.
- Before a live edit on the Guide, use a fresh anonymous Chromium context
  at 768 × 1024 with HTTP/2 disabled. The suite's login fixtures disable traces,
  so call `await context.tracing.start({ snapshots: true })` before navigating
  to `/pages/manual`. Record the document status and `X-Dev-Backend`. Confirm the
  overlay returned 200 and the **Open menu** button attached. On failure, call
  `await context.tracing.stop({ path: 'guide.zip' })` before closing the context.
- At 640 × 360 on the Guide, scroll into the article, open **On this page**
  and Tab through it. Every link and its focus outline should come into view.
  At 300 px wide, the summary should clear the wrapped header. In print
  preview the open list should show every link without scrolling.
- For announcement changes, verify visibility, style and destination for the
  relevant active or inactive window using an owned fixture; absence alone does
  not prove a renderer bug. Dismiss with Enter and check focus moves to the
  next dismiss button, or the previous one at the end. Skip announcements
  already dismissed in another tab. After dismissing the last announcement,
  Tab from the main region into the page content.
  Follow Learn more to a filter or section on the same page. Check that the
  banner stays visible and its link disappears at the exact destination.
  For publication changes, follow the
  [admin journey](admin.md) and check the public result against the same API.
- Don't use CMS copy edits as a source-sync demonstration.

## Retrying a failed page

From Home, interrupt the Blog read in the browser and follow Blog. Tab to
**Try again** and press Enter while the read still fails, then restore it and
retry. Each time, the address stays the same, focus moves to the resulting
heading and the live region announces the title again, even if it is unchanged.
Hold the retry and press Enter again, then separately change the hash.
Each recovery should announce once. Open the phone menu by keyboard and tap
during a retry. It should stay open without focus moving behind it, even if
the browser leaves focus on the body.
See `frontend/apps/webv3/e2e/navigation.spec.ts`.

## Webv3 member path

Generate its link with `dev url --owner <owner> --host next.tadoku.lab '/'`.
`frontend/apps/webv3/e2e/navigation.spec.ts` covers navigation staying on the
`next.` host, and `frontend/apps/webv3/e2e/member-journey.spec.ts`, run with the
logging fixture environment, walks the member's main path and writes one log in
the branch tenant. Compare two branch hosts in one browser profile to detect
selection leaks. Content pages are covered in
[Webv3 content pages](../../../../../docs/docs/frontend/webv3-content.md).

Check the unavailable-data state and `/healthz` when the configured API fails.
CI's container smoke uses synthetic read-only data; live ingress, tenant
selection and login need development verification.

## Traps

Missing FAQ, About or Contact seed content does not mean the branch failed;
start with a known seeded page. Home combines backend content and leaderboards,
so API-only overlays must work with the base frontend, including server
rendering. Reject accidental requests to production hosts.

## Keyboard focus and fragment links

At 320px and desktop widths, use **Skip to content** on the leaderboard and
account registration page. The main region should start below the sticky header.
Shift+Tab back through participants and form fields to check that focus stays
visible. Follow a Guide section link and check that its heading clears both the
header and the collapsed **On this page** menu.

## Display cutouts

Run Webv3’s `e2e/safe-area.spec.ts` with both branch frontends and
the logging fixture environment. Check the full-width header and Log in on both
sites, the confirmation after saving a draft post, and Show logs in Profile →
Overview → Filters. Chromium supplies simulated insets. On a phone, rotate with the sheet
open and check that its controls clear the cutout and home indicator.
