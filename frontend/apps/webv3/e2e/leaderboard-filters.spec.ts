import { randomUUID } from 'node:crypto'
import type { APIRequestContext, Page } from '@playwright/test'
import { createContest, createLog, filterQuery, register, type Contest, type Filters } from './contest-profile'
import { accountId, admin, api, expect, hydrated, reader, test as base, webv3 } from './logging-fixtures'
import { finishedRound } from './seeded'
import { apiJson, expectRows, standingRows, type Board } from './standings'

interface Seeded { contest: Contest; readerId: string; adminId: string }
interface Facets { languages: { code: string; participants: number }[]; activities: { id: number; participants: number }[]; tags: { tag: string; participants: number }[] }

const year = new Date().getUTCFullYear()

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
const notice = (page: Page) => page.getByRole('status').filter({ hasText: 'the overall ranking' })
const appliedFilters = (page: Page) => page.getByRole('group', { name: 'Applied filters' })

/**
 * The four filtered-rank markers: the Filtered label in the board's bar, the notice naming the filters with its link to
 * the unfiltered board, the filtered column headings and caption, and outlined ranks without podium colours. The page
 * title says it too, and the page stays out of search results.
 */
async function expectFilteredMarkers(page: Page, { board, names, overall, title }: { board: string; names: string[]; overall: string; title: string }) {
  await expect(page).toHaveTitle(`${title} (filtered) · Tadoku`)
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex')
  await expect(page.getByRole('region', { name: board }).getByText('Filtered', { exact: true })).toBeVisible()
  await expect(notice(page)).toHaveAttribute('aria-live', 'polite')
  await expect(notice(page).locator('strong')).toHaveText('This is not the overall ranking.', { useInnerText: true })
  for (const name of names) await expect(notice(page)).toContainText(name)
  await expect(notice(page).getByRole('link', { name: /Overall standings/ })).toHaveAttribute('href', overall)
  const table = page.getByRole('table')
  await expect(table.getByRole('columnheader')).toHaveText(['Rank in filter', 'Participant', 'Filtered score'])
  await expect(table).toHaveAccessibleName(/rank in filter and filtered score/i)
  await expect(table.locator('[data-podium]')).toHaveCount(0)
  await expect(table.locator('[data-rank="filtered"]')).toHaveCount(await standingRows(page).count())
}

/** None of the markers remain on an unfiltered board. */
async function expectUnfiltered(page: Page, board: string, title: string) {
  await expect(page).toHaveTitle(`${title} · Tadoku`)
  await expect(page.getByRole('region', { name: board }).getByText('Filtered', { exact: true })).toHaveCount(0)
  await expect(notice(page)).toHaveCount(0)
  await expect(page.getByRole('table').getByRole('columnheader')).toHaveText(['Rank', 'Participant', 'Score'])
  await expect(appliedFilters(page)).toHaveCount(0)
  await expect(page.locator('meta[name="robots"]')).toHaveCount(0)
}

// Every journey reads the development seed and the real API's filtering; the container's synthetic API has neither.
test.beforeEach(() => {
  test.skip(!webv3 || !api || !reader.email || !admin.email, 'Set development URLs and both fixture identities')
})

test('a filtered contest board carries all four markers, the API\'s filtered ranks and filtered profile links', async ({ page, request, seeded }, testInfo) => {
  const { contest } = seeded
  const filters = { activity: [2] }
  const [filtered, whole] = await Promise.all([filteredBoard(request, contestBoard(contest.id), filters), filteredBoard(request, contestBoard(contest.id))])
  expect(filtered.entries.map(entry => entry.is_tie)).toEqual([true, true])

  await page.goto(`/contests/${contest.id}/leaderboard?activity=listening`)
  await expectFilteredMarkers(page, { board: 'Standings', names: ['Listening'], overall: `/contests/${contest.id}/leaderboard/1`, title: contest.title })
  await expectRows(page, filtered.entries, userId => `/contests/${contest.id}/profile/${userId}/1?activity=listening`)
  // Ties keep their T, drawn outlined like every other filtered rank.
  await expect(standingRows(page).first().getByRole('cell').first()).toHaveText('T1')
  await expect(appliedFilters(page)).toContainText(`${filtered.total_size} of ${whole.total_size} participants`)
  await expect(page.getByText(/counts in full on both boards/)).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath('contest-filtered-desktop.png'), fullPage: true })

  // On phones the notice is one pinned line, and rows scroll clear of it.
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(notice(page)).toHaveCSS('position', 'sticky')
  const line = await notice(page).evaluate(element => element.getBoundingClientRect().height)
  expect(line).toBeLessThan(60)
  // The pinned line always says it isn't the overall ranking, in full and inside the screen, before its link.
  await expect(notice(page).locator('strong')).toHaveText('Not the overall ranking.', { useInnerText: true })
  expect(await notice(page).evaluate(element => {
    const marker = element.querySelector('strong')!.getBoundingClientRect()
    const link = element.querySelector('a')!.getBoundingClientRect()
    return marker.left >= element.getBoundingClientRect().left && marker.right <= link.left && link.right <= innerWidth
  })).toBe(true)
  expect(await standingRows(page).first().evaluate(row => Number.parseFloat(getComputedStyle(row).scrollMarginTop))).toBeGreaterThan(0)
  await page.screenshot({ path: testInfo.outputPath('contest-filtered-phone.png'), fullPage: true })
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
  await expect(notice(page)).toContainText('Japanese')
  await expect(notice(page)).toContainText('Reading')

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

  await notice(page).getByRole('link', { name: /Overall standings/ }).click()
  await expect(page).toHaveURL(new RegExp(`/contests/${contest.id}/leaderboard/1$`))
  await expect(filtersButton(page)).toBeFocused()
})

test('Clear all restores the unfiltered contest board, and a filter nothing matches offers Clear filters', async ({ page, request, seeded }) => {
  const { contest } = seeded
  const whole = await filteredBoard(request, contestBoard(contest.id))

  await page.goto(`/contests/${contest.id}/leaderboard?tag=podcast`)
  await hydrated(page)
  await expect(appliedFilters(page)).toBeVisible()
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

test('an ended contest drops tag filters from the address, says why and offers no tag section', async ({ page, request }) => {
  const round = finishedRound()
  await page.goto(`/contests/${round.contestId}/leaderboard?language=jpn&tag=Manga`)
  await expect(page).toHaveURL(url => url.searchParams.getAll('language').join() === 'jpn' && !url.searchParams.has('tag'))
  await expect(page.getByText('Tag filters on finished contests arrive later.')).toBeVisible()
  const filtered = await filteredBoard(request, contestBoard(round.contestId), { language: ['jpn'] })
  await expectRows(page, filtered.entries, userId => `/contests/${round.contestId}/profile/${userId}/1?language=jpn`)

  await hydrated(page)
  await filtersButton(page).click()
  await expect(page.getByRole('menuitemcheckbox', { name: /^Japanese/ })).toBeVisible()
  await expect(page.getByRole('menu').getByText('Tag', { exact: true })).toHaveCount(0)
})

test('a filtered yearly board carries the markers, counts people and returns to page 1 on a filter change', async ({ page, request }, testInfo) => {
  const path = `/immersion/leaderboard/yearly/${year}`
  const filtered = await filteredBoard(request, path, { activity: [1] }, 2)
  test.skip(filtered.total_size <= 50, 'The seeded field gives the year more than one page of readers')

  await page.goto(`/leaderboard/yearly/${year}/2?activity=reading`)
  await expectFilteredMarkers(page, { board: `${year} official standings`, names: ['Reading'], overall: `/leaderboard/yearly/${year}/1`, title: `${year} leaderboard` })
  await expectRows(page, filtered.entries, userId => `/profile/${userId}/statistics/${year}?activity=reading`)
  await expect(appliedFilters(page)).toContainText(`${filtered.total_size} people`)
  await page.screenshot({ path: testInfo.outputPath('yearly-filtered-desktop.png'), fullPage: true })

  await hydrated(page)
  await filtersButton(page).click()
  await page.getByRole('menuitemcheckbox', { name: /^Japanese/ }).click()
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(new RegExp(`/leaderboard/yearly/${year}/1\\?language=jpn&activity=reading$`))
  const first = await filteredBoard(request, path, { language: ['jpn'], activity: [1] })
  await expectRows(page, first.entries, userId => `/profile/${userId}/statistics/${year}?language=jpn&activity=reading`)
})

test('an all-time board nothing matches offers Clear filters, which restores the unfiltered board', async ({ page, request }, testInfo) => {
  const whole = await filteredBoard(request, '/immersion/leaderboard/global')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/leaderboard/all-time?tag=nothing-${randomUUID().slice(0, 8)}`)
  await expect(page).toHaveTitle('All time leaderboard (filtered) · Tadoku')
  await expect(page.getByRole('region', { name: 'All-time official standings' }).getByText('Filtered', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'No one matches these filters' })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('all-time-empty-phone.png'), fullPage: true })

  await hydrated(page)
  await page.getByRole('link', { name: 'Clear filters' }).click()
  await expect(page).toHaveURL(/\/leaderboard\/all-time\/1$/)
  await expectUnfiltered(page, 'All-time official standings', 'All time leaderboard')
  await expectRows(page, whole.entries, userId => `/profile/${userId}/statistics`)
})
