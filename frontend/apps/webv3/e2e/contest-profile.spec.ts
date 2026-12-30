import { randomUUID } from 'node:crypto'
import type { APIRequestContext, Page, Route } from '@playwright/test'
import {
  contestLogs,
  createContest,
  createLog,
  expectBreakdowns,
  expectSummary,
  expectTagList,
  filterQuery,
  fitsViewport,
  profilePath,
  profileSummary,
  register,
  type Contest,
  type Filters,
  type NewLog,
} from './contest-profile'
import { accountId, activityEntries, admin, api, expect, hydrated, logLinks, reader, statValue, test as base, webv3 } from './logging-fixtures'
import { serverFunctionIds } from './server-function-ids'

interface Seeded { contest: Contest; userId: string; total: number }

/**
 * Dev Reader's profile in a contest Dev Admin creates once per worker: two languages, both activities, overlapping tags,
 * eight tags in all, and enough listening logs for a second page, unfiltered and filtered by listening.
 */
const seeded: NewLog[] = [
  { language: 'jpn', activity: 2, minutes: 50, tags: ['audiobook'] },
  { language: 'jpn', activity: 2, minutes: 20, tags: ['podcast'] },
  { language: 'jpn', activity: 1, pages: 30, tags: ['manga'] },
  { language: 'kor', activity: 1, pages: 10, tags: ['audiobook', 'manga'] },
  ...['novel', 'news', 'drama', 'radio', 'vlog'].map((tag, index): NewLog => ({ language: 'jpn', activity: 2, minutes: 6 - index, tags: [tag] })),
  ...Array.from({ length: 21 }, (): NewLog => ({ language: 'jpn', activity: 2, minutes: 1, tags: [] })),
]

const test = base.extend<{ profile: Seeded }, { seededProfile: Seeded | undefined }>({
  seededProfile: [async ({ browser, readerCookies, adminCookies }, provide) => {
    if (!webv3 || !api || !readerCookies.length || !adminCookies.length) return provide(undefined)
    const [readerContext, adminContext] = await Promise.all([browser.newContext({ baseURL: webv3 }), browser.newContext({ baseURL: webv3 })])
    await readerContext.addCookies(readerCookies)
    await adminContext.addCookies(adminCookies)
    const contest = await createContest(adminContext, 30, `Webv3 profile filters ${randomUUID().slice(0, 8)}`)
    const registration = await register(readerContext, contest.id, ['jpn', 'kor'])
    for (const [index, log] of seeded.entries()) await createLog(readerContext, registration, log, `webv3-filters-${index}`)
    const userId = await accountId(readerContext)
    await Promise.all([readerContext.close(), adminContext.close()])
    await provide({ contest, userId, total: seeded.length })
  }, { scope: 'worker' }],
  profile: async ({ seededProfile }, provide) => {
    base.skip(!reader.email || !admin.email || !seededProfile, 'Set WEBV3_BASE_URL, TADOKU_API_URL and both development fixture identities')
    await provide(seededProfile!)
  },
})

const path = ({ contest, userId }: Seeded, page = 1, filters?: Filters) => {
  const query = filterQuery(filters).toString()
  return `${profilePath(contest.id, userId, page)}${query ? `?${query}` : ''}`
}
const filtersButton = (page: Page) => page.getByRole('button', { name: /^Filters/ }).filter({ visible: true })
const logCount = (page: Page) => page.getByRole('group', { name: 'Applied filters' }).getByText(/ logs? of \d+$/)

/** Ticks values in the desktop Filters menu, which stays open between choices, and closes it. */
async function choose(page: Page, values: string[]) {
  await filtersButton(page).click()
  for (const value of values) await page.getByRole('menuitemcheckbox', { name: new RegExp(`^${value}`) }).click()
  await page.keyboard.press('Escape')
}

/**
 * Every figure on the page follows the filters and equals the API's filtered summary and log list: the summary, the
 * applied filters' count, the listed logs and the activity and tag lists. The summary's totals are the log list's sums.
 */
async function expectFiltered(page: Page, request: APIRequestContext, profile: Seeded, filters: Filters) {
  const [summary, logs] = await Promise.all([
    profileSummary(request, profile.contest.id, profile.userId, filters),
    contestLogs(request, profile.contest.id, 1, profile.userId, filters),
  ])
  expect(summary.log_count).toBe(logs.total_size)
  if (logs.total_size <= 25) expect(summary.score).toBeCloseTo(logs.logs.reduce((sum, log) => sum + log.score, 0), 1)
  await expectSummary(page, summary)
  await expect(statValue(page, 'Score')).toContainText(' of ')
  await expect(logCount(page)).toHaveText(`${logs.total_size} ${logs.total_size === 1 ? 'log' : 'logs'} of ${profile.total}`)
  await expect.poll(() => logLinks(page).evaluateAll(links => links.map(link => link.getAttribute('href'))))
    .toEqual(logs.logs.map(log => `/logs/${log.id}`))
  await expectBreakdowns(page, summary)
  return summary
}

/** The unfiltered page: the API's whole summary, its place in the Score figure and no applied filters. */
async function expectUnfiltered(page: Page, request: APIRequestContext, profile: Seeded) {
  await expectSummary(page, await profileSummary(request, profile.contest.id, profile.userId))
  await expect(statValue(page, 'Score')).toContainText(' place')
  await expect(page.getByRole('group', { name: 'Applied filters' })).toHaveCount(0)
  await expect(activityEntries(page)).toHaveCount(25)
}

test.beforeEach(() => {
  test.skip(!webv3 || !api, 'Set WEBV3_BASE_URL and TADOKU_API_URL')
})

test('choosing an activity in Filters narrows the address, summary, logs and lists to the API\'s filtered answers', async ({ page, request, profile }, testInfo) => {
  await page.goto(path(profile))
  await expectUnfiltered(page, request, profile)
  await expect(page.getByRole('region', { name: 'Score by language' })).toBeVisible()
  await hydrated(page)

  await choose(page, ['Reading'])
  await expect(page).toHaveURL(new RegExp(`${profilePath(profile.contest.id, profile.userId)}\\?activity=reading$`))
  const summary = await expectFiltered(page, request, profile, { activity: [1] })
  // The activity list ignores its own filter, so listening stays listed beside reading.
  expect(summary.activities.map(activity => activity.id).sort()).toEqual([1, 2])
  await page.screenshot({ path: testInfo.outputPath('filtered-activity.png'), fullPage: true })
})

test('a filter change whose reads fail says the activity could not load, and Try again loads it', async ({ page, request, profile }) => {
  await page.goto(path(profile))
  await expectUnfiltered(page, request, profile)
  await hydrated(page)

  const reads = '**/_serverFn/**'
  await page.route(reads, route => route.request().method() === 'GET' ? route.abort() : route.continue())
  await choose(page, ['Reading'])
  await expect(page).toHaveURL(/\?activity=reading$/)
  await expect(page.getByRole('heading', { name: 'Could not load activity' })).toBeVisible()

  await page.unroute(reads)
  await page.getByRole('button', { name: 'Try again' }).click()
  const logs = await contestLogs(request, profile.contest.id, 1, profile.userId, { activity: [1] })
  await expect.poll(() => logLinks(page).evaluateAll(links => links.map(link => link.getAttribute('href'))))
    .toEqual(logs.logs.map(log => `/logs/${log.id}`))
})

const logReads = serverFunctionIds('src/lib/contest-activity.ts', 'getContestLogs')

async function holdLogRead(page: Page, action: () => Promise<void>) {
  let hold: (route: Route) => void
  const read = new Promise<Route>(resolve => { hold = resolve })
  await page.route(url => logReads.some(id => url.pathname.endsWith(`/_serverFn/${id}`)), route => hold(route), { times: 1 })
  await action()
  return read
}

test('paging keeps the range with the rows and retries a failed read inside Logs', async ({ page, request, profile }) => {
  await page.goto(path(profile))
  await hydrated(page)
  const first = await logLinks(page).allTextContents()
  const logs = page.getByRole('region', { name: 'Logs', exact: true })
  const next = logs.getByRole('link', { name: 'Next page' })
  const pending = await holdLogRead(page, async () => {
    await next.focus()
    // Stay focused past the router's intent delay. A preload would put this read in the route loader.
    await page.waitForTimeout(300)
    await next.press('Enter')
  })
  await expect(logs.getByText(`1–25 of ${profile.total} logs`)).toBeVisible()
  await expect(logs.getByLabel('Page 1 of 2')).toHaveAttribute('aria-current', 'page')
  await expect(logLinks(page)).toHaveText(first)
  await expect(logs.getByRole('status')).toBeInViewport()

  await pending.abort()
  await expect(logs.getByRole('heading', { name: 'Could not load activity' })).toBeVisible()
  await expect(statValue(page, 'Logs')).toHaveText(String(profile.total))
  await logs.getByRole('button', { name: 'Try again' }).click()
  await expect(logs.getByText(`26–${profile.total} of ${profile.total} logs`)).toBeVisible()
  await expect(logs.getByLabel('Page 2 of 2')).toHaveAttribute('aria-current', 'page')
  const second = await contestLogs(request, profile.contest.id, 2, profile.userId)
  await expect(logLinks(page)).toHaveText(second.logs.map(log => log.description ?? ''))
})

test('two tags match either, and an activity narrows them further', async ({ page, request, profile }) => {
  await page.goto(path(profile, 2))
  await hydrated(page)
  await filtersButton(page).click()
  const pending = await holdLogRead(page, () => page.getByRole('menuitemcheckbox', { name: /^audiobook/ }).click())
  await page.getByRole('menuitemcheckbox', { name: /^manga/ }).click()
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/\/1\?tag=audiobook&tag=manga$/)
  await pending.continue()
  const either = await expectFiltered(page, request, profile, { tag: ['audiobook', 'manga'] })
  expect(either.log_count).toBe(3)

  await choose(page, ['Reading'])
  await expect(page).toHaveURL(/\?activity=reading&tag=audiobook&tag=manga$/)
  const both = await expectFiltered(page, request, profile, { activity: [1], tag: ['audiobook', 'manga'] })
  expect(both.log_count).toBe(2)
})

test('clearing filters keeps the scroll position after opening Previous in another tab', async ({ page, request, profile }) => {
  await page.goto(path(profile, 2))
  await hydrated(page)
  const tab = page.context().waitForEvent('page')
  await page.getByRole('link', { name: 'Previous page' }).click({ modifiers: ['ControlOrMeta'] })
  await (await tab).close()

  await choose(page, ['Listening'])
  await expectFiltered(page, request, profile, { activity: [2] })
  await page.evaluate(() => window.scrollTo(0, 100))
  await page.getByRole('button', { name: 'Remove Listening' }).click()
  await expect(page).toHaveURL(path(profile))
  await expectUnfiltered(page, request, profile)
  await expect(page.getByText(`1–25 of ${profile.total} logs`)).toBeVisible()
  expect(await page.evaluate(() => window.scrollY)).toBe(100)
  await expect(filtersButton(page)).toBeFocused()

  await choose(page, ['Listening', 'podcast'])
  await expectFiltered(page, request, profile, { activity: [2], tag: ['podcast'] })
  await page.getByRole('group', { name: 'Applied filters' }).getByRole('button', { name: 'Clear all' }).click()
  await expect(page).toHaveURL(path(profile))
  await expectUnfiltered(page, request, profile)
  await expect(filtersButton(page)).toBeFocused()
})

test('a filtered address opens the filtered page, and nothing matching offers Clear filters', async ({ page, request, profile }) => {
  const filters = { language: ['kor'], tag: ['manga'] }
  const response = await page.goto(path(profile, 1, filters))
  expect(response?.status()).toBe(200)
  await expectFiltered(page, request, profile, filters)
  await expect(page.getByRole('button', { name: 'Remove Korean' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Remove manga' })).toBeVisible()
  await hydrated(page)
  await filtersButton(page).click()
  await expect(page.getByRole('menuitemcheckbox', { name: /^Korean/ })).toBeChecked()
  await expect(page.getByRole('menuitemcheckbox', { name: /^manga/ })).toBeChecked()
  await page.keyboard.press('Escape')

  await page.goto(path(profile, 1, { language: ['kor'], tag: ['podcast'] }))
  await expect(page.getByRole('heading', { name: 'No logs match these filters' })).toBeVisible()
  await hydrated(page)
  // It leads to this page without its filters, which is not the current page.
  await expect(page.getByRole('link', { name: 'Clear filters' })).not.toHaveAttribute('aria-current')
  await page.getByRole('link', { name: 'Clear filters' }).press('Enter')
  await expect(page).toHaveURL(new RegExp(`${profilePath(profile.contest.id, profile.userId)}$`))
  await expectUnfiltered(page, request, profile)
  await expect(filtersButton(page)).toBeFocused()
})

test('a filter change on page 2 returns to page 1, and page links keep the filters', async ({ page, request, profile }) => {
  await page.goto(path(profile, 2))
  await expect(statValue(page, 'Logs')).toHaveText(String(profile.total))
  await expect(activityEntries(page)).toHaveCount(profile.total - 25)
  await hydrated(page)

  await choose(page, ['Listening'])
  await expect(page).toHaveURL(new RegExp(`${profilePath(profile.contest.id, profile.userId, 1)}\\?activity=listening$`))
  await expectFiltered(page, request, profile, { activity: [2] })
  const next = page.getByRole('navigation', { name: 'Update pages', exact: true }).getByRole('link', { name: 'Next page' })
  await expect(next).toHaveAttribute('href', `${profilePath(profile.contest.id, profile.userId, 2)}?activity=listening`)
  await next.click()
  await expect(page).toHaveURL(new RegExp(`${profilePath(profile.contest.id, profile.userId, 2)}\\?activity=listening$`))
  const second = await contestLogs(request, profile.contest.id, 2, profile.userId, { activity: [2] })
  await expect.poll(() => logLinks(page).evaluateAll(links => links.map(link => link.getAttribute('href'))))
    .toEqual(second.logs.map(log => `/logs/${log.id}`))
  const heading = page.getByRole('heading', { level: 1 })
  await expect(heading).toBeFocused()
  await expect(heading).toBeInViewport()
})

test('page links keep every value of a filter with several', async ({ page, profile }) => {
  await page.goto(`${path(profile)}?language=jpn&language=kor`)
  await hydrated(page)

  await page.getByRole('navigation', { name: 'Update pages', exact: true }).getByRole('link', { name: 'Next page' }).click()
  await expect(page).toHaveURL(new RegExp(`${profilePath(profile.contest.id, profile.userId, 2)}\\?language=jpn&language=kor$`))
})

test('Score by tag shows six of eight tags, then all eight in place, with bars measured against the top tag', async ({ page, request, profile }) => {
  await page.goto(path(profile))
  await hydrated(page)
  const { tags } = await profileSummary(request, profile.contest.id, profile.userId)
  expect(tags).toHaveLength(8)
  await expectTagList(page, tags)
})

test('with reading chosen, its two tags are listed with no button to show more', async ({ page, request, profile }) => {
  await page.goto(`${path(profile)}?activity=reading`)
  await hydrated(page)
  const { tags } = await profileSummary(request, profile.contest.id, profile.userId, { activity: [1] })
  expect(tags.map(tag => tag.tag).sort()).toEqual(['audiobook', 'manga'])
  await expectTagList(page, tags)
})

test('with a low-scoring tag chosen, every tag bar stays inside its list', async ({ page, profile }) => {
  await page.goto(`${path(profile)}?tag=podcast`)

  const tags = page.getByRole('region', { name: 'Score by tag' }).first()
  const list = (await tags.boundingBox())!
  for (const bar of await tags.locator('li span[style*="width"]').all()) {
    const box = (await bar.boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(list.x + list.width + 1)
  }
})

test('a custom language code stays applied when another language is selected', async ({ page, request, profile }) => {
  const address = path(profile, 1, { language: ['zh.cn'] })
  await page.goto(address)
  await expect(page).toHaveURL(webv3 + address)
  await expect(page.getByRole('heading', { name: 'No logs match these filters' })).toBeVisible()
  await hydrated(page)
  await choose(page, ['Korean'])
  await expect(page.getByRole('button', { name: 'Remove zh.cn' })).toBeVisible()
  await expectFiltered(page, request, profile, { language: ['zh.cn', 'kor'] })
})

test('invalid filter values in the address are dropped before the API reads them', async ({ page, request, profile }) => {
  const long = 'x'.repeat(51)
  const query = `activity=flying&activity=reading&tag=%20&tag=${long}&tag=%20manga%20&language=far-too-long-code&language=%00`
  const response = await page.goto(`${profilePath(profile.contest.id, profile.userId)}?${query}`)
  expect(response?.status()).toBe(200)
  await expect(page).toHaveURL(new RegExp(`${profilePath(profile.contest.id, profile.userId)}\\?activity=reading&tag=manga$`))
  await expectFiltered(page, request, profile, { activity: [1], tag: ['manga'] })
})

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false })

  test('Clear filters is not the current page when no logs match', async ({ page, profile }) => {
    await page.goto(path(profile, 1, { language: ['kor'], tag: ['podcast'] }))
    await expect(page.getByRole('heading', { name: 'No logs match these filters' })).toBeVisible()
    const clear = page.getByRole('link', { name: 'Clear filters' })
    await expect(clear).toBeVisible()
    await expect(clear).not.toHaveAttribute('aria-current')
  })

  test('the Filters form submits and filters the page', async ({ page, request, profile }, testInfo) => {
    await page.goto(path(profile, 2))
    await expect(statValue(page, 'Logs')).toHaveText(String(profile.total))
    await page.getByText('Filters', { exact: true }).click()
    const form = page.getByRole('form', { name: 'Filters' })
    await form.getByRole('group', { name: 'Activity' }).getByRole('checkbox', { name: /^Reading/ }).check()
    await form.getByRole('group', { name: 'Tag' }).getByRole('checkbox', { name: /^manga/ }).check()
    await page.screenshot({ path: testInfo.outputPath('no-js-form.png'), fullPage: true })
    await form.getByRole('button', { name: 'Apply' }).click()
    await expect(page).toHaveURL(new RegExp(`${profilePath(profile.contest.id, profile.userId, 1)}\\?activity=reading&tag=manga$`))
    await expectFiltered(page, request, profile, { activity: [1], tag: ['manga'] })
  })
})

test('at 390px Filters opens a full-screen sheet whose button names the result, and the page fits', async ({ page, request, profile }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(path(profile))
  await expectUnfiltered(page, request, profile)
  await hydrated(page)
  await page.evaluate(() => document.fonts.ready)
  expect(await fitsViewport(page), 'the unfiltered page at 390px').toBe(true)
  const lists = page.getByText('Score by language, activity and tag')
  await expect(lists).toBeVisible()
  await expect(page.getByRole('region', { name: 'Score by tag' })).toBeHidden()
  await lists.click()
  await expect(page.getByRole('region', { name: 'Score by tag' })).toBeVisible()

  await filtersButton(page).click()
  const sheet = page.getByRole('dialog', { name: 'Filters' })
  await expect(sheet).toBeVisible()
  await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running'))
  expect(await sheet.boundingBox()).toMatchObject({ x: 0, y: 0, width: 390, height: 844 })
  await sheet.getByRole('checkbox', { name: /^Reading/ }).check()
  const { log_count: count } = await profileSummary(request, profile.contest.id, profile.userId, { activity: [1] })
  await page.screenshot({ path: testInfo.outputPath('sheet-390.png') })
  await sheet.getByRole('button', { name: `Show ${count} logs` }).click()
  await expect(sheet).toHaveCount(0)
  await expect(page).toHaveURL(/\?activity=reading$/)
  await expect(statValue(page, 'Logs')).toHaveText(String(count))
  expect(await fitsViewport(page), 'the filtered page at 390px').toBe(true)
  await page.screenshot({ path: testInfo.outputPath('filtered-390.png'), fullPage: true })
})

