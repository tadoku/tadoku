import { randomUUID } from 'node:crypto'
import type { APIRequestContext, Page } from '@playwright/test'
import { createContest, createLog, filterQuery, register, type Contest, type Filters } from './contest-profile'
import { accountId, admin, api, expect, hydrated, reader, test as base, webv3 } from './logging-fixtures'
import { apiJson, expectRows, standingRows, type Board } from './standings'

interface Seeded { contest: Contest; readerId: string; adminId: string }
interface Facets { languages: { code: string; participants: number }[]; activities: { id: number; participants: number }[]; tags: { tag: string; participants: number }[] }

/**
 * A contest Dev Admin creates once per worker. Dev Reader and Dev Admin tie on one podcast listening log each; Dev Reader
 * also reads manga, so they lead overall, and Dev Admin reads a book.
 */
const test = base.extend<{ seeded: Seeded }, { seededBoard: Seeded | undefined }>({
  seededBoard: [async ({ browser, readerCookies, adminCookies }, provide) => {
    if (!webv3 || !api || !readerCookies.length || !adminCookies.length) return provide(undefined)
    const [readerContext, adminContext] = await Promise.all([browser.newContext({ baseURL: webv3 }), browser.newContext({ baseURL: webv3 })])
    await readerContext.addCookies(readerCookies)
    await adminContext.addCookies(adminCookies)
    const contest = await createContest(adminContext, 30, `Webv3 board filters ${randomUUID().slice(0, 8)}`)
    const readerRegistration = await register(readerContext, contest.id, ['jpn', 'kor'])
    const adminRegistration = await register(adminContext, contest.id, ['jpn'])
    await createLog(readerContext, readerRegistration, { language: 'jpn', activity: 2, minutes: 20, tags: ['podcast'] }, 'webv3-board-0')
    await createLog(readerContext, readerRegistration, { language: 'kor', activity: 1, pages: 30, tags: ['manga'] }, 'webv3-board-1')
    await createLog(adminContext, adminRegistration, { language: 'jpn', activity: 2, minutes: 20, tags: ['podcast'] }, 'webv3-board-2')
    await createLog(adminContext, adminRegistration, { language: 'jpn', activity: 1, pages: 10, tags: ['book'] }, 'webv3-board-3')
    const [readerId, adminId] = await Promise.all([accountId(readerContext), accountId(adminContext)])
    await Promise.all([readerContext.close(), adminContext.close()])
    await provide({ contest, readerId, adminId })
  }, { scope: 'worker' }],
  seeded: async ({ seededBoard }, provide) => {
    base.skip(!reader.email || !admin.email || !seededBoard, 'Set WEBV3_BASE_URL, TADOKU_API_URL and both development fixture identities')
    await provide(seededBoard!)
  },
})

/** One page of a board as the API ranks it under these filters. */
const filteredBoard = (request: APIRequestContext, path: string, filters: Filters = {}, page = 1) => {
  const query = filterQuery(filters)
  query.set('page_size', '50')
  query.set('page', String(page - 1))
  return apiJson<Board>(request, `${path}?${query}`)
}

const facets = (request: APIRequestContext, path: string, filters: Filters = {}) =>
  apiJson<Facets>(request, `${path}/facets?${filterQuery(filters)}`)

const contestBoard = (id: string) => `/immersion/contests/${id}/leaderboard`
const filtersButton = (page: Page) => page.getByRole('button', { name: /^Filters/ }).filter({ visible: true })
const appliedFilters = (page: Page) => page.getByRole('group', { name: 'Applied filters' })

/** The browser lays each column heading out on one line. */
const headingLines = (page: Page) => page.getByRole('table').getByRole('columnheader').evaluateAll(cells => cells.map(cell => {
  const text = document.createRange()
  text.selectNodeContents(cell)
  return text.getClientRects().length
}))

/** The chips, the table's name and ranks off the podium identify a filtered ranking, with one way to clear it. */
async function expectFilteredMarkers(page: Page, { board, names, title }: { board: string; names: string[]; title: string }) {
  await expect(page).toHaveTitle(`${title} (filtered) · Tadoku`)
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex')
  const region = page.getByRole('region', { name: board, exact: true })
  await expect(region.getByText('Filtered', { exact: true })).toHaveCount(0)
  const liveFilters = page.locator('[aria-live="polite"]').filter({ has: appliedFilters(page) })
  for (const name of names) await expect(liveFilters).toContainText(name)
  await expect(page.getByText(/Ranked by .* only\.|not the overall ranking/i)).toHaveCount(0)
  await expect(region.getByRole('link', { name: 'Overall standings' })).toHaveCount(0)
  await expect(region.getByRole('button', { name: 'Clear all' })).toHaveCount(1)
  const table = page.getByRole('table')
  await expect(table.getByRole('columnheader')).toHaveText(['Rank', 'Participant', 'Score'])
  await expect(table).toHaveAccessibleName(new RegExp(`, filtered by ${names.join(', ')}$`))
  await expect(table.locator('[data-podium]')).toHaveCount(0)
}

/** None of the markers remain on an unfiltered board. */
async function expectUnfiltered(page: Page, board: string, title: string) {
  await expect(page).toHaveTitle(`${title} · Tadoku`)
  await expect(page.getByRole('region', { name: board, exact: true })).toBeVisible()
  await expect(page.getByRole('table').getByRole('columnheader')).toHaveText(['Rank', 'Participant', 'Score'])
  await expect(page.getByRole('table')).not.toHaveAccessibleName(/filtered by/)
  await expect(appliedFilters(page)).toHaveCount(0)
  await expect(page.locator('meta[name="robots"]')).toHaveCount(0)
}

// Every journey reads the development seed and the real API's filtering; the container's synthetic API has neither.
test.beforeEach(() => {
  test.skip(!webv3 || !api || !reader.email || !admin.email, 'Set development URLs and both fixture identities')
})

test('a filtered contest board shows its filters, the API\'s filtered ranks and filtered profile links', async ({ page, request, seeded }, testInfo) => {
  const { contest } = seeded
  const filters = { activity: [2] }
  const [filtered, whole] = await Promise.all([filteredBoard(request, contestBoard(contest.id), filters), filteredBoard(request, contestBoard(contest.id))])
  expect(filtered.entries.map(entry => entry.is_tie)).toEqual([true, true])

  await page.goto(`/contests/${contest.id}/leaderboard?activity=listening`)
  await expectFilteredMarkers(page, { board: 'Standings', names: ['Listening'], title: contest.title })
  await expectRows(page, filtered.entries, userId => `/contests/${contest.id}/profile/${userId}/1?activity=listening`)
  // Ties keep their T.
  await expect(standingRows(page).first().getByRole('cell').first()).toHaveText('T1')
  const tally = page.getByText(`${filtered.total_size} of ${whole.total_size} participants`, { exact: true })
  await expect(tally).toBeVisible()
  await expect(page.getByText(/counts in full on both boards/)).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath('contest-filtered-desktop.png'), fullPage: true })

  // Hydration replaces the server's Filters control with a wider button, and fonts change text widths.
  await hydrated(page)
  await page.evaluate(() => document.fonts.ready)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    // The count shares a line with Filters, the chip with Clear all, and the table fits without scrolling sideways.
    for (const [start, end] of [
      [tally, filtersButton(page)],
      [appliedFilters(page).getByRole('button', { name: 'Remove Listening' }), appliedFilters(page).getByRole('button', { name: 'Clear all' })],
    ]) {
      await expect(start).toBeVisible()
      // The two boxes are separate reads, so measure again if the layout moved between them.
      await expect(async () => {
        const [left, right] = [(await start.boundingBox())!, (await end.boundingBox())!]
        expect(left.x + left.width).toBeLessThanOrEqual(right.x)
        expect(Math.abs(left.y + left.height / 2 - right.y - right.height / 2)).toBeLessThanOrEqual(2)
      }).toPass({ timeout: 5_000 })
    }
    expect(await headingLines(page)).toEqual([1, 1, 1])
    expect(await page.getByRole('region', { name: /filtered by Listening$/ }).evaluate(table => table.scrollWidth - table.clientWidth)).toBe(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
    await page.screenshot({ path: testInfo.outputPath(`contest-filtered-${width}.png`), fullPage: true })
  }
})

test('the Filters menu loads its counts when it opens, and a filter change returns to page 1', async ({ page, request, seeded }) => {
  const { contest } = seeded
  await page.goto(`/contests/${contest.id}/leaderboard/2?language=jpn`)
  await hydrated(page)
  const counts = await facets(request, contestBoard(contest.id), { language: ['jpn'] })
  const reading = counts.activities.find(activity => activity.id === 1)!

  await filtersButton(page).click()
  await expect(page.getByRole('menuitemcheckbox', { name: /^Reading/ })).toHaveText(new RegExp(`^Reading\\s*${reading.participants}$`))
  for (const tag of counts.tags) await expect(page.getByRole('menuitemcheckbox', { name: new RegExp(`^${tag.tag}`) })).toBeVisible()
  await page.getByRole('menuitemcheckbox', { name: /^Reading/ }).click()
  await page.keyboard.press('Escape')

  await expect(page).toHaveURL(new RegExp(`/contests/${contest.id}/leaderboard/1\\?language=jpn&activity=reading$`))
  const filtered = await filteredBoard(request, contestBoard(contest.id), { language: ['jpn'], activity: [1] })
  await expectRows(page, filtered.entries, userId => `/contests/${contest.id}/profile/${userId}/1?language=jpn&activity=reading`)
  await expect(appliedFilters(page)).toContainText('Japanese')
  await expect(appliedFilters(page)).toContainText('Reading')

  // A filtered page past the end leads back to the first page of the same filters.
  await page.goto(`/contests/${contest.id}/leaderboard/2?language=jpn&activity=reading`)
  await expect(page.getByRole('heading', { name: 'This page is past the end of the standings' })).toBeVisible()
  await hydrated(page)
  await page.getByRole('link', { name: 'Go to the first page' }).click()
  await expect(page).toHaveURL(new RegExp(`/contests/${contest.id}/leaderboard/1\\?language=jpn&activity=reading$`))
  await expectRows(page, filtered.entries, userId => `/contests/${contest.id}/profile/${userId}/1?language=jpn&activity=reading`)
})

test('while a filter change loads, the board shows no rows ranked under other filters, and leaving filters returns focus to Filters', async ({ page, request, seeded }) => {
  const { contest } = seeded
  await page.goto(`/contests/${contest.id}/leaderboard/1`)
  await hydrated(page)
  await expect(page.getByRole('table').locator('[data-podium]')).not.toHaveCount(0)
  await filtersButton(page).click()
  await expect(page.getByRole('menuitemcheckbox', { name: /^Listening/ })).toBeVisible()

  // Hold the standings read, so the page shows what it has while the filtered board loads.
  let release = () => {}
  const held = new Promise<void>(resolve => { release = resolve })
  await page.route('**/_serverFn/**', async route => {
    if (route.request().method() === 'GET') await held
    await route.continue()
  })
  await page.getByRole('menuitemcheckbox', { name: /^Listening/ }).click()
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/\?activity=listening$/)
  await expect(page.getByText('Loading standings…')).toBeVisible()
  await expect(page.getByRole('table')).toHaveCount(0)
  release()
  await page.unrouteAll({ behavior: 'wait' })
  const filtered = await filteredBoard(request, contestBoard(contest.id), { activity: [2] })
  await expectRows(page, filtered.entries, userId => `/contests/${contest.id}/profile/${userId}/1?activity=listening`)

  // No one listened in Korean, so Korean stays in the menu, disabled at 0, instead of disappearing.
  await filtersButton(page).click()
  const korean = page.getByRole('menuitemcheckbox', { name: /^Korean/ })
  await expect(korean).toHaveText(/^Korean\s*0$/)
  await expect(korean).toBeDisabled()
  await page.keyboard.press('Escape')

  await appliedFilters(page).getByRole('button', { name: 'Clear all' }).click()
  await expect(page).toHaveURL(new RegExp(`/contests/${contest.id}/leaderboard/1$`))
  await expect(filtersButton(page)).toBeFocused()
})

test('Clear all restores the unfiltered contest board, and a filter nothing matches offers Clear filters', async ({ page, request, seeded }) => {
  const { contest } = seeded
  const whole = await filteredBoard(request, contestBoard(contest.id))

  // Removing one of two chips leaves focus on the other, also when the first page's address replaces the bare one.
  await page.goto(`/contests/${contest.id}/leaderboard?language=jpn&tag=podcast`)
  await hydrated(page)
  await appliedFilters(page).getByRole('button', { name: 'Remove Japanese' }).click()
  await expect(page).toHaveURL(new RegExp(`/contests/${contest.id}/leaderboard/1\\?tag=podcast$`))
  const podcast = await filteredBoard(request, contestBoard(contest.id), { tag: ['podcast'] })
  await expectRows(page, podcast.entries, userId => `/contests/${contest.id}/profile/${userId}/1?tag=podcast`)
  await expect(appliedFilters(page).getByRole('button', { name: 'Remove podcast' })).toBeFocused()
  // Tag boards say how they overlap.
  await expect(page.getByText(/counts in full on both boards, and once on “manga or book”/)).toBeVisible()
  await appliedFilters(page).getByRole('button', { name: 'Clear all' }).click()
  await expect(page).toHaveURL(new RegExp(`/contests/${contest.id}/leaderboard/1$`))
  await expectUnfiltered(page, 'Standings', contest.title)
  await expectRows(page, whole.entries, userId => `/contests/${contest.id}/profile/${userId}/1`)

  await page.goto(`/contests/${contest.id}/leaderboard?tag=nothing-${randomUUID().slice(0, 8)}`)
  await expect(page.getByRole('heading', { name: 'No one matches these filters' })).toBeVisible()
  await hydrated(page)
  await page.getByRole('link', { name: 'Clear filters' }).click()
  await expect(page).toHaveURL(new RegExp(`/contests/${contest.id}/leaderboard/1$`))
  await expect(filtersButton(page)).toBeFocused()
  await expectUnfiltered(page, 'Standings', contest.title)
  await expectRows(page, whole.entries, userId => `/contests/${contest.id}/profile/${userId}/1`)
})

test('an all-time board nothing matches offers Clear filters, which restores the unfiltered board', async ({ page, request }, testInfo) => {
  const whole = await filteredBoard(request, '/immersion/leaderboard/global')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/leaderboard/all-time?tag=nothing-${randomUUID().slice(0, 8)}`)
  await expect(page).toHaveTitle('All time leaderboard (filtered) · Tadoku')
  await expect(page.getByRole('region', { name: 'All-time official standings' }).getByText('0 people', { exact: true })).toBeVisible()
  await expect(appliedFilters(page).getByRole('button', { name: 'Clear all' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'No one matches these filters' })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('all-time-empty-phone.png'), fullPage: true })

  await hydrated(page)
  await page.getByRole('link', { name: 'Clear filters' }).click()
  await expect(page).toHaveURL(/\/leaderboard\/all-time\/1$/)
  await expectUnfiltered(page, 'All-time official standings', 'All time leaderboard')
  await expectRows(page, whole.entries, userId => `/profile/${userId}/statistics`)
})
