# Tadoku feature map

Webv3 serves the main site, `authv2` hosts accounts and Webv3's `/admin` manages
content and moderation. Read only the area your task affects, after
[the verification skill](../../SKILL.md). These are development journeys, not
deployment metadata or a record of passed checks. Generate branch links with
`dev url`; bare links below target the base. Never use production `tadoku.app`
for these checks.

| User goal | Entry point | Read |
| --- | --- | --- |
| Sign in, register, recover access, change account settings | Main-site Log in/Sign up; account site | [Accounts](accounts.md) |
| Record learning, edit logs, inspect a learner's progress | Log activity; Profile → Overview/Activity | [Activity and profiles](activity.md) |
| Join/create contests, compare scores and rankings | Contests; Leaderboard | [Contests and leaderboards](contests.md) |
| Read the homepage, blog, manual and announcements | Home; Blog; footer links | [Public content](content.md) |
| Walk a member's main path on Webv3 without leaving its host | Webv3 home → contest → participant → Log activity | [Public content](content.md#webv3-member-path) |
| Publish content, manage languages, moderate users | User menu → Admin | [Administration](admin.md) |

## Fixtures and test boundaries

“Main”, “Webv3” and “account” host mean `tadoku.lab`, `next.tadoku.lab`
and `account.tadoku.lab`. The main and Webv3 hosts serve the same base
Webv3; branch links use the Webv3 host, because a branch's bare host serves
only `/api/internal`. Use the Dev Reader and Dev Admin
[fixture accounts](../../../../../docs/docs/develop/development-data.md#seed-data);
their `@tadoku.app` email strings are **not** test destination hosts. Don't
change their credentials, profile or roles for an unrelated test. Read actual
account IDs from the session or profile.

Fixtures come from [the seed sources](../../../../../scripts/dev/seed/): the
official contest “Dev Tadoku Round”, a private contest owned by Dev Reader, the
page `/pages/dev-welcome`, the post `/blog/posts/dev-round-open`, and Reader and
Admin logs. Branch contest, registration and log IDs differ from canonical ones,
so discover them through the branch's UI or API before opening a deep link.

Don't assert fixed scores, timestamps, registration windows or ordering against
a previously used database; discover the actual values. Record starting values
and create uniquely named records when testing writes. Re-seeding is not a reset.

## Static assets on Webv3 and Authv2

Request `/assets/missing.js` on each host. Expect a short `text/plain` 404 with
`Cache-Control: no-store`. The bare `/assets` path should still show the HTML
404 page. In each built app, check that a script and stylesheet linked by the
page load with status 200 and immutable caching.

## Undecodable Webv3 paths

Run `e2e/malformed-path.spec.ts` against Vite and the built server. Opening
`/pages/%FF`, `/assets/%E0%A4` or `/%` should return 400 with plain text
`Bad Request\n` and `Cache-Control: no-store`. An invalid escape in the query
alone (`/healthz?value=%FF`) should still return 200.

## Sweep and maintenance

Open suggestions in Log activity (Tags), Create contest (Allowed languages)
and New language (Search ISO 639-3 languages). Check that each focused input keeps its name while open, each listbox has
the field's accessible name and Escape dismisses it.

For broad application changes, cover anonymous home/content → real login/return →
contest leaderboard → owned log write/read/profile/leaderboard → admin authorization
and affected content → logout. For isolated edits, cover just relevant journeys and
adjacent permission/persistence states. Repeat with separate selected/base contexts
when routing or isolation changes. Never mutate shared fixtures for a broad sweep.

When behavior changes, update its entry: entry point, prerequisites, observable
outcome, failure/empty/permission states and traps.
