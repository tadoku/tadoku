import type { APIRequestContext, BrowserContext, Page } from '@playwright/test'
import { watchLiveRegions } from './live-status'
import { accountId, admin, api, expect, joinedContest, reader, test, webv3 } from './logging-fixtures'
import { sessionChange } from './session-change'
import { score } from './standings'

interface ApiContest {
  id: string
  title: string
  official: boolean
  private: boolean
  contest_start: string
  contest_end: string
  standing?: { score: number; rank: number; is_tie: boolean } | null
  registered_count?: number
}

interface ApiContests { counts: { participating: number; organizing: number }; contests: ApiContest[] }

const adminHydrated = (page: Page) =>
  expect(page.locator('header [aria-haspopup="menu"]')).toBeAttached({ timeout: 15_000 })

const contestsTab = (page: Page) => page.getByRole('region', { name: 'Contests' })
const filters = (page: Page) => contestsTab(page).getByRole('navigation', { name: 'Contest filters' })
const contestRows = (page: Page) =>
  contestsTab(page).getByRole('table', { name: 'Contests' }).getByRole('row').filter({ has: page.getByRole('cell') })
const contestEntries = (page: Page) => contestsTab(page).getByRole('list', { name: 'Contests' }).getByRole('listitem')
const visibility = (contest: ApiContest) => (contest.official ? 'Official' : contest.private ? 'Private' : 'Public')
const fitsWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)

/** A page of the user's contests under `filter`, counted from 0 as the API counts, read as the administrator. */
async function apiContests(request: APIRequestContext, userId: string, filter: 'participating' | 'organizing', page = 0) {
  const response = await request.get(`${api}/profile/users/${userId}/contests/${filter}?page=${page}&page_size=20`)
  expect(response.status(), await response.text()).toBe(200)
  return await response.json() as ApiContests
}

async function openTab(context: BrowserContext, path: string, width: number) {
  const page = await context.newPage()
  await page.setViewportSize({ width, height: 1000 })
  await page.goto(path)
  await adminHydrated(page)
  return page
}

test('the Contests tab lists the contests a user joined, with their standing, as a table and stacked', async ({ adminContext, readerContext }) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  test.setTimeout(120_000)
  // Dev Admin organizes a new contest that Dev Reader joins in Japanese.
  const contest = await joinedContest(adminContext, readerContext)
  const readerUser = await accountId(readerContext)
  // Earlier runs' contests may start on the same day or later, so find the page that holds this one.
  let apiPage = 0
  let joined = await apiContests(adminContext.request, readerUser, 'participating')
  while (!joined.contests.some(item => item.id === contest.id) && (apiPage + 1) * 20 < joined.counts.participating) {
    joined = await apiContests(adminContext.request, readerUser, 'participating', ++apiPage)
  }
  const ours = joined.contests.find(item => item.id === contest.id)
  expect(ours, 'the API lists the joined contest').toBeTruthy()
  const standing = ours!.standing
    ? [score.format(ours!.standing.score), `${ours!.standing.is_tie ? '=' : ''}${ours!.standing.rank}`]
    : ['—', '—']

  // Wide enough for the table beside the users list and the inspector.
  const tabPage = apiPage > 0 ? `&tabPage=${apiPage + 1}` : ''
  const page = await openTab(adminContext, `/admin/users/${readerUser}/contests?page=2${tabPage}`, 1920)
  await expect(filters(page).getByRole('link')).toHaveText([
    `Participating · ${joined.counts.participating}`,
    `Organizing · ${joined.counts.organizing}`,
  ])
  await expect(filters(page).getByRole('link', { name: /^Participating/ })).toHaveAttribute('aria-current', 'page')
  await expect(contestsTab(page).getByRole('columnheader')).toHaveText(['Contest', 'Languages', 'Score', 'Rank'])
  await expect(contestRows(page)).toHaveCount(joined.contests.length)
  const row = contestRows(page).filter({ hasText: contest.title })
  await expect(row.getByRole('cell')).toHaveText([contest.title, 'Japanese', ...standing])
  const shown = `${apiPage * 20 + 1}–${apiPage * 20 + joined.contests.length} of ${joined.counts.participating.toLocaleString('en')} contest`
  await expect(contestsTab(page).getByText(shown)).toBeVisible()

  // On a phone, and at 1280px beside the users list and the inspector, each contest stacks as two lines.
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(contestsTab(page).getByRole('table')).toBeHidden()
  await expect(contestEntries(page)).toHaveCount(joined.contests.length)
  await expect(contestEntries(page).filter({ hasText: contest.title }))
    .toHaveText(`${contest.title}Japanese · Score ${standing[0]} · Rank ${standing[1]}`)
  for (const pill of await filters(page).getByRole('link').all()) {
    expect((await pill.boundingBox())!.height, 'a filter is a phone-sized target').toBeGreaterThanOrEqual(44)
  }
  expect(await fitsWidth(page), 'the tab fits 390px').toBe(true)
  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(contestsTab(page).getByRole('table')).toBeHidden()
  await expect(contestEntries(page)).toHaveCount(joined.contests.length)

  // The title opens the contest's public page.
  await contestEntries(page).getByRole('link', { name: contest.title }).click()
  await expect(page).toHaveURL(url => url.pathname === `/contests/${contest.id}/leaderboard/1`)
  await expect(page.getByRole('heading', { level: 1, name: contest.title })).toBeVisible()
})

test('the Contests tab’s Organizing filter lists a user’s own contests and keeps the filter and page across a reload', async ({ adminContext, readerContext }) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  test.setTimeout(120_000)
  // Dev Admin organizes at least this contest, which Dev Reader joins.
  await joinedContest(adminContext, readerContext)
  const adminUser = await accountId(adminContext)
  const organized = await apiContests(adminContext.request, adminUser, 'organizing')
  const [first] = organized.contests
  const tabPath = `/admin/users/${adminUser}/contests`

  const page = await openTab(adminContext, `${tabPath}?page=2`, 1920)
  // The shell and headers can render before the tab read finishes. The filter counts appear with the result.
  const expectLoaded = () => expect(filters(page).getByRole('link')).toHaveText([
    `Participating · ${organized.counts.participating}`,
    `Organizing · ${organized.counts.organizing}`,
  ], { timeout: 15_000 })
  await filters(page).getByRole('link', { name: /^Organizing/ }).click()
  await expect(page).toHaveURL(url => url.pathname === tabPath && url.search === '?page=2&filter=organizing')
  await expectLoaded()
  await expect(contestsTab(page).getByRole('columnheader')).toHaveText(['Contest', 'Visibility', 'Registered', 'Dates (UTC)'])
  await expect(contestRows(page)).toHaveCount(organized.contests.length)
  const dates = `${first!.contest_start} – ${first!.contest_end}`
  await expect(contestRows(page).first().getByRole('cell'))
    .toHaveText([first!.title, visibility(first!), first!.registered_count!.toLocaleString('en'), dates])
  await page.reload()
  await adminHydrated(page)
  await expectLoaded()
  await expect(filters(page).getByRole('link', { name: /^Organizing/ })).toHaveAttribute('aria-current', 'page')
  await expect(contestRows(page)).toHaveCount(organized.contests.length)

  // Stacked on a phone, with the visibility, registrations and dates on the second line.
  await page.setViewportSize({ width: 390, height: 844 })
  const registrations = `${first!.registered_count!.toLocaleString('en')} registration${first!.registered_count === 1 ? '' : 's'}`
  await expect(contestEntries(page).first()).toHaveText(`${first!.title}${visibility(first!)} · ${registrations} · ${dates} UTC`)
  expect(await fitsWidth(page), 'the tab fits 390px').toBe(true)

  // A page past the end keeps both counts and the filter, across a reload, and leads back to the first page.
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(`${tabPath}?page=2&filter=organizing&tabPage=999`)
  await adminHydrated(page)
  await expectLoaded()
  const pastEnd = contestsTab(page).getByRole('heading', { level: 3, name: 'This page is past the end of the contests' })
  await expect(pastEnd).toBeVisible()
  await page.reload()
  await adminHydrated(page)
  await expectLoaded()
  await expect(pastEnd).toBeVisible()
  const total = organized.counts.organizing.toLocaleString('en')
  await expect(contestsTab(page).getByText(new RegExp(`^This user organizes ${total} contests?\\.$`))).toBeVisible()
  await contestsTab(page).getByRole('link', { name: 'Back to first page' }).click()
  await expect(page).toHaveURL(url => url.pathname === tabPath && url.search === '?page=2&filter=organizing')
  await expectLoaded()
  await expect(contestEntries(page)).toHaveCount(organized.contests.length)
})

test('the Contests tab shows three loading rows under unnumbered filters, then an inline error whose Try again reads the contests', async ({ adminContext, readerContext }) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  const id = await accountId(readerContext)
  // Contests opens by default, so the page starts on another tab for the click to start the read.
  const page = await openTab(adminContext, `/admin/users/${id}/sign-ins`, 1280)

  // The tab's read is the server function call that carries the user's ID and the filter.
  const contestsRead = (url: URL) => url.pathname.includes('/_serverFn/') && decodeURIComponent(url.search).includes(id)
    && decodeURIComponent(url.search).includes('participating')
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  await page.route(contestsRead, async route => {
    await held
    await route.fulfill({ status: 500, body: 'outage' })
  })
  const contestsLive = await watchLiveRegions(page.getByRole('main'))
  await page.getByRole('navigation', { name: 'User sections' }).getByRole('link', { name: 'Contests', exact: true }).click()
  // At 1280px the tab is narrower than the table, so the loading rows stack as the contests will.
  await expect(contestsTab(page).getByRole('status').filter({ hasText: 'Loading contests' })).toBeAttached()
  expect(await contestsLive.result()).toEqual({ updated: ['Loading contests'], insertedWithText: [] })
  await contestsLive.stop()
  await expect(contestEntries(page)).toHaveCount(3)
  await expect(filters(page).getByRole('link')).toHaveText(['Participating', 'Organizing'])
  await expect(page.getByRole('complementary', { name: 'Account' }).getByRole('region', { name: 'Access' })).toBeVisible()
  release()

  const alert = contestsTab(page).getByRole('alert')
  await expect(alert).toContainText('Couldn’t load this user’s contests.')
  await page.unroute(contestsRead)
  await alert.getByRole('button', { name: 'Try again' }).click()
  await expect(contestsTab(page).getByRole('alert')).toHaveCount(0)
  await expect(filters(page).getByRole('link').first()).toHaveText(/^Participating · \d+$/)
  await expect(contestEntries(page).first().or(contestsTab(page).getByRole('heading', { name: 'Hasn’t joined a contest.' })))
    .toBeVisible()
  await expect(contestsTab(page).getByRole('status')).toHaveCount(1)
  await expect(contestsTab(page).getByRole('status')).toHaveText('')
})

test('a refused Contests read closes the admin pages once the session is no longer an administrator’s', async ({ browser, adminCookies, readerCookies }) => {
  test.skip(!webv3 || !admin.email || !reader.email, 'Set development fixture credentials')
  const context = await browser.newContext({ baseURL: webv3 })
  await context.addCookies(adminCookies)
  const id = await accountId(context)
  const page = await context.newPage()
  await page.setViewportSize({ width: 1280, height: 1000 })
  await page.clock.install()
  await page.goto(`/admin/users/${id}/sign-ins`)
  await adminHydrated(page)

  // The first read fails, so the tab offers Try again; by then Dev Reader is signed in instead.
  const contestsRead = (url: string) =>
    url.includes('/_serverFn/') && decodeURIComponent(new URL(url).search).includes('participating')
  await page.route(url => contestsRead(url.href), route => route.fulfill({ status: 500, body: 'outage' }))
  // Moving to the tab checks access alongside its read; that check answers as Dev Admin.
  const session = sessionChange(page)
  const sections = page.getByRole('navigation', { name: 'User sections' })
  await sections.getByRole('link', { name: 'Contests', exact: true }).click()
  const alert = contestsTab(page).getByRole('alert')
  await expect(alert).toContainText('Couldn’t load this user’s contests.')
  await page.unrouteAll()
  await session.switchTo(readerCookies)

  // Resting on an admin link past its preload delay preloads its page without checking access, so Try again's own
  // read is what closes the page.
  await sections.getByRole('link', { name: 'Audit log', exact: true }).hover()
  await page.clock.runFor(1_000)
  const retried = page.waitForResponse(response => contestsRead(response.url()))
  await alert.getByRole('button', { name: 'Try again' }).click()
  await retried
  expect(session.checksBefore(contestsRead), 'no viewer read before Try again').toEqual([])
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible({ timeout: 15_000 })
  await expect(contestsTab(page)).toHaveCount(0)
  await context.close()
})
