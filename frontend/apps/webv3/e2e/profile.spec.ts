import type { ImmersionProfileSummary } from 'api-client'
import { randomUUID } from 'node:crypto'
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import { captureFullPage } from './capture'
import {
  accountId,
  createLog,
  api,
  branch,
  expect,
  fillDraft,
  hydrated,
  linkTo,
  openForm,
  reader,
  statValue,
  statValues,
  test,
  webv3,
} from './logging-fixtures'
import { expectTagList } from './contest-profile'
import { apiJson } from './standings'

const year = new Date().getUTCFullYear()
const scoreFormat = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const dayFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' })
const barFormat = new Intl.NumberFormat('en', { maximumFractionDigits: 1 })

type Contest = { contest: { id: string; title: string; private: boolean } }

/** A profile's year as the API reports it to `request`'s account. */
async function apiYear(request: APIRequestContext, userId: string, target: number) {
  const read = async <T>(path: string) => {
    const response = await request.get(`${api}/immersion/users/${userId}/${path}`)
    expect(response.status()).toBe(200)
    // Development branches select their tenant by host; the container's synthetic API has no gateway.
    if (reader.email) expect(response.headers()['x-dev-selected']).toBe(branch)
    return await response.json() as T
  }
  const [summary, contests] = await Promise.all([
    read<ImmersionProfileSummary>(`summary?year=${target}`),
    read<{ registrations: Contest[] }>(`contest-registrations/${target}`),
  ])
  return { summary, contests: contests.registrations.map(registration => registration.contest) }
}

/** The page shows the year's totals, breakdowns and contests exactly as the API reports them. */
async function expectYear(page: Page, request: APIRequestContext, userId: string, target: number) {
  const expected = await apiYear(request, userId, target)
  await expect(page.getByRole('region', { name: new RegExp(`’s activity in ${target}$`) })).toBeVisible()
  const periods = page.getByRole('navigation', { name: 'Statistics period' })
  await expect(periods.locator('[aria-current="page"]')).toHaveText(String(target))

  if (expected.summary.log_count === 0) {
    await expect(page.getByRole('heading', { name: `No activity recorded in ${target}` })).toBeVisible()
    await expect(statValues(page)).toHaveCount(0)
  } else {
    await expect(statValue(page, 'Score')).toContainText(scoreFormat.format(expected.summary.score))
    await expect(statValue(page, 'Logs')).toContainText(String(expected.summary.log_count))
    await expect(statValue(page, 'Active days')).toContainText(String(expected.summary.active_days))
    await expect(statValue(page, 'Best day'))
      .toHaveText(new RegExp(`^${scoreFormat.format(expected.summary.best_day!.score).replace('.', '\\.')}`))
    const languages = page.getByRole('region', { name: 'Score by language' })
    for (const score of expected.summary.languages) {
      await expect(languages.getByRole('listitem').filter({ hasText: score.name }))
        .toContainText(`${scoreFormat.format(score.score)} points`)
    }
    const activities = page.getByRole('region', { name: 'Score by activity' })
    for (const activity of expected.summary.activities) {
      await expect(activities.getByRole('listitem').filter({ hasText: activity.name }))
        .toContainText(`${scoreFormat.format(activity.score)} points`)
    }
  }

  const contests = page.getByRole('region', { name: 'Contests' })
  await expect(contests.getByRole('link')).toHaveText(expected.contests.map(contest => contest.title))
  return expected
}

test('uppercase profile links show the summary before hydration', async ({ browser, newcomer }, testInfo) => {
  const page = await browser.newPage({ baseURL: webv3, javaScriptEnabled: false })
  try {
    const path = `/profile/${newcomer.id.toUpperCase()}/statistics`
    await page.goto(path)
    await page.screenshot({ path: testInfo.outputPath('uppercase-summary.png') })
    await expect(page.getByRole('heading', { name: `No activity recorded in ${year}` })).toBeVisible()
    await page.goto(`${path}/all?language=jpn`)
    await expect(page.getByRole('heading', { name: 'No logs match these filters' })).toBeVisible()
  } finally {
    await page.close()
  }
})

test('an owner sees API totals, switches years and gets the export and day links', async ({ readerContext }, testInfo) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  const page = await readerContext.newPage()
  await openForm(page)
  await fillDraft(page, '13', `webv3-profile-${Date.now()}`)
  await createLog(page)
  const userId = await accountId(readerContext)

  await page.goto(`/profile/${userId}/statistics/${year}`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Dev Reader')
  const current = await expectYear(page, readerContext.request, userId, year)
  await expect(statValue(page, 'Logs')).toBeVisible()
  for (const contest of current.contests.filter(contest => contest.private)) {
    await expect(page.getByRole('listitem').filter({ hasText: contest.title })).toContainText('Unlisted')
  }

  await expect(page.getByRole('link', { name: 'Download CSV' })).toHaveAttribute('href', /\/api\/internal\/immersion\/logs\/export\?format=csv$/)
  await expect(page.getByRole('link', { name: 'Download JSON' })).toHaveAttribute('href', /\/api\/internal\/immersion\/logs\/export\?format=json$/)
  const csv = await readerContext.request.get((await page.getByRole('link', { name: 'Download CSV' }).getAttribute('href'))!)
  expect(csv.status()).toBe(200)
  expect(csv.headers()['content-disposition']).toMatch(/attachment/)
  await expect(page.getByRole('link', { name: 'Activity', exact: true })).toHaveAttribute('href', new RegExp(`/profile/${userId}/updates/1$`))
  const today = new Date().toISOString().slice(0, 10)
  const day = linkTo(page, `/profile/${userId}/updates/1?date=${today}`)
  const score = current.summary.days.find(entry => entry.date === today)!.score
  await expect(day).toHaveAttribute('aria-label', `${scoreFormat.format(score)} points on ${dayFormat.format(new Date(`${today}T00:00:00Z`))}`)
  await page.screenshot({ path: testInfo.outputPath('owner-current-year.png'), fullPage: true })

  // Year switching: the previous year, then back through the year tabs without a reload.
  await page.goto(`/profile/${userId}/statistics/${year - 1}`)
  await expectYear(page, readerContext.request, userId, year - 1)
  await page.getByRole('navigation', { name: 'Statistics period' }).getByRole('link', { name: String(year), exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/profile/${userId}/statistics/${year}$`))
  await expectYear(page, readerContext.request, userId, year)
})

test('a visitor opens a standings profile, server-rendered without owner tools', async ({ browser }) => {
  test.skip(!webv3 || !api, 'Set development URLs')
  const context = await browser.newContext({ baseURL: webv3, javaScriptEnabled: false })
  const page = await context.newPage()
  await page.goto('/')
  const participant = page.getByRole('table').getByRole('rowheader').getByRole('link').first()
  const name = (await participant.textContent())!
  await participant.click()

  await expect(page).toHaveURL(/\/profile\/[0-9a-f-]{36}\/statistics$/)
  const userId = new URL(page.url()).pathname.split('/')[2]
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name)
  const visible = await expectYear(page, context.request, userId, year)
  expect(visible.contests.every(contest => !contest.private)).toBe(true)
  if (visible.summary.log_count > 0) await expect(page.getByRole('group', { name: /^Daily activity for / }).locator('rect[data-date]')).not.toHaveCount(0)
  await expect(page.getByRole('link', { name: /Download/ })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Activity', exact: true }))
    .toHaveAttribute('href', `/profile/${userId}/updates/1`)
  await context.close()
})

test('a year without activity shows the empty state', async ({ page, readerContext }) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  const userId = await accountId(readerContext)
  await page.goto(`/profile/${userId}/statistics/2000`)
  await expect(page.getByRole('heading', { name: 'No activity recorded in 2000' })).toBeVisible()
  await expect(statValues(page)).toHaveCount(0)
  await expect(page.getByText('No contests in 2000.')).toBeVisible()
})

test('the owner can export every log from a year or a day without any', async ({ page, readerContext }) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  const userId = await accountId(readerContext)
  for (const path of [`/profile/${userId}/statistics/2000`, `/profile/${userId}/updates/1?date=2000-01-01`]) {
    await page.goto(path)
    await expect(page.getByRole('link', { name: 'Download CSV' }), path).toBeVisible()
    await expect(page.getByRole('link', { name: 'Download JSON' }), path).toBeVisible()
  }
})

test('avatars load lazily at the size they are shown', async ({ page, readerContext }) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  await page.goto(`/profile/${await accountId(readerContext)}/statistics`)
  const header = page.getByRole('main').locator('header')
  const avatar = header.locator('img')
  await expect(avatar).toHaveAttribute('loading', 'lazy')
  await expect(avatar).toHaveAttribute('width', '64')
  await expect(avatar).toHaveAttribute('height', '64')
  await expect(avatar).toHaveAttribute('alt', '')
  // Dev Reader has no Gravatar: the initials show, not a broken image.
  await expect(avatar).toBeHidden()
  await expect(header.getByText('DR', { exact: true })).toBeVisible()

  // With a Gravatar the image covers the initials; the browser answers its request with a one-pixel PNG.
  const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  await page.route('**/avatar', route => route.fulfill({ contentType: 'image/png', body: pixel }))
  await page.reload()
  await expect(avatar).toBeVisible()
})

test('an unknown or malformed profile is not found', async ({ page }) => {
  test.skip(!webv3 || !api, 'Set development URLs')
  const unknown = randomUUID()
  expect((await page.request.get(`${api}/immersion/users/${unknown}/profile`)).status()).toBe(404)

  const paths = [
    `/profile/${unknown}/statistics`,
    '/profile/not-a-user/statistics',
    `/profile/${unknown}/statistics/20x6`,
    `/profile/${unknown}/statistics/0999`,
  ]
  for (const path of paths) {
    const response = await page.goto(path)
    expect(response?.status(), path).toBe(404)
  }
  await page.goto(`/profile/${unknown}/statistics/${year}`)
  await expect(page.getByRole('heading', { name: 'Profile not found' })).toBeVisible()
})

test('the profile fits at 390px and its calendar scrolls within its region', async ({ readerContext }, testInfo) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  const userId = await accountId(readerContext)
  const page = await readerContext.newPage()
  await page.setViewportSize({ width: 390, height: 900 })
  await page.goto(`/profile/${userId}/statistics/${year}`)

  const calendar = page.getByRole('region', { name: 'Daily activity' })
  await expect(calendar).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(await calendar.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true)
  // A swipe past the calendar's edge must not reach the browser's back gesture.
  await expect(calendar).toHaveCSS('overscroll-behavior-x', 'contain')
  await captureFullPage(page, testInfo.outputPath('owner-390.png'))
})

/** Resolves once `popup` has finished opening, so its boxes are final. */
const opened = (popup: Locator) =>
  popup.evaluate(element => Promise.all(element.getAnimations({ subtree: true }).map(animation => animation.finished)))

/** Each filter value's label and box in the open filter menu or sheet, in order, as if nothing had scrolled. */
const filterLayout = (values: Locator) => values.evaluateAll(items => items.map(item => {
  const { x, y, width, height } = item.getBoundingClientRect()
  let scrolled = 0
  for (let parent = item.parentElement; parent; parent = parent.parentElement) scrolled += parent.scrollTop
  return { label: item.closest('label, [role=menuitemcheckbox]')?.textContent?.replace(/[\d,.]+$/, ''), x, y: y + scrolled, width, height }
}))

test('personal logs count across periods and filters survive switching years and reloading', async ({ learner, page }, testInfo) => {
  for (const data of [
    { language_code: 'jpn', activity_id: 2, duration_seconds: 900, tags: ['podcast', 'jpn'] },
    { language_code: 'kor', activity_id: 2, duration_seconds: 600, tags: ['podcast', 'kor'] },
    { language_code: 'jpn', activity_id: 1, duration_seconds: 300, tags: ['novel'] },
  ]) {
    const response = await learner.context.request.post(`${api}/immersion/logs`, { data: { ...data, registration_ids: [] } })
    expect(response.status(), await response.text()).toBe(200)
  }
  const path = `/profile/${learner.id}/statistics`
  const summary = (query: string) => apiJson<ImmersionProfileSummary>(page.request, `/immersion/users/${learner.id}/summary?${query}`)
  const filters = 'language=jpn&activity=2&tag=podcast'
  const [all, matching, annual, matchingYear] = await Promise.all([
    summary(''), summary(filters), summary(`year=${year}`), summary(`year=${year}&${filters}`),
  ])
  await page.goto(path)
  await page.getByRole('link', { name: 'All time', exact: true }).click()
  await expect(statValue(page, 'Logs')).toHaveText(String(all.log_count))
  const monthly = page.getByRole('group', { name: /Points per month/ }).locator('svg')
  await expect(monthly).toHaveCount(1)
  await expect(monthly).toBeVisible()
  const stacked = ['Listening', 'Reading']
    .map(name => `${name} ${barFormat.format(all.activities.find(activity => activity.name === name)!.score)}`)
  await expect(page.getByRole('group', { name: /Points per month/ }).getByRole('img', { name: `(${stacked.join(', ')})` }))
    .toHaveCount(1)
  await page.getByRole('button', { name: 'Filters' }).click()
  await expect(page.getByRole('menuitemcheckbox')).toHaveCount(8)
  await opened(page.getByRole('menu'))
  const layout = await filterLayout(page.getByRole('menuitemcheckbox'))
  await page.screenshot({ path: testInfo.outputPath('filters-before.png'), animations: 'disabled' })
  // Values the choices rule out stay in place, disabled: novel is reading only, kor has no Japanese log, and Reading
  // has no podcast log.
  for (const [name, ruledOut] of [[/^Listening/, /^novel/], [/^Japanese/, /^kor/], [/^podcast/, /^Reading/]] as const) {
    const item = page.getByRole('menuitemcheckbox', { name })
    await item.click()
    await expect(item).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByRole('menuitemcheckbox', { name: ruledOut })).toHaveAttribute('aria-disabled', 'true')
    expect(await filterLayout(page.getByRole('menuitemcheckbox'))).toEqual(layout)
  }
  for (const name of [/^Korean/, /^jpn/]) await expect(page.getByRole('menuitemcheckbox', { name })).not.toHaveAttribute('aria-disabled')
  await page.screenshot({ path: testInfo.outputPath('filters-after.png'), animations: 'disabled' })
  await page.keyboard.press('Escape')
  await expect(statValue(page, 'Logs')).toContainText(`${matching.log_count} of ${all.log_count}`)
  await page.getByRole('link', { name: String(year), exact: true }).click()
  await expect(page).toHaveURL(`${webv3}${path}/${year}?language=jpn&activity=listening&tag=podcast`)
  await page.reload()
  await expect(statValue(page, 'Logs')).toContainText(`${matchingYear.log_count} of ${annual.log_count}`)
  await expect(page.getByRole('region', { name: 'Score by tag' })).toContainText('podcast')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: String(year), exact: true }).click()
  await page.getByRole('menuitem', { name: 'All time' }).click()
  const yearly = page.getByRole('group', { name: /Points per year/ }).locator('svg')
  await expect(yearly).toHaveCount(1)
  await expect(yearly).toBeVisible()
  await page.getByRole('button', { name: /Filters, 3 selected/ }).click()
  const sheet = page.getByRole('dialog', { name: /^Filters/ })
  await expect(sheet.getByRole('button', { name: `Show ${matching.log_count} log` })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('profile-sheet.png'), animations: 'disabled' })
  // Unticking the last tag removes the section's Clear and re-enables Reading, still without moving a value.
  await opened(sheet)
  const sheetLayout = await filterLayout(sheet.getByRole('checkbox'))
  await sheet.getByRole('checkbox', { name: /^podcast/ }).click()
  await expect(page).toHaveURL(`${webv3}${path}/all?language=jpn&activity=listening`, { timeout: 15_000 })
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 })
  await expect(sheet.getByRole('checkbox', { name: /^podcast/ })).not.toBeChecked()
  await expect(sheet.getByRole('checkbox', { name: /^Reading/ })).toBeEnabled()
  expect(await filterLayout(sheet.getByRole('checkbox'))).toEqual(sheetLayout)
  await page.getByRole('button', { name: 'Clear all' }).click()
  await expect(statValue(page, 'Logs')).toHaveText(String(all.log_count))
  await page.goto(`${path}/all?tag=missing`)
  await hydrated(page)
  await page.getByRole('link', { name: 'Clear filters' }).press('Enter')
  await expect(statValue(page, 'Logs')).toHaveText(String(all.log_count))
  await expect(page.getByRole('button', { name: 'Filters', exact: true })).toBeFocused()
})

test('quick filter ticks add up at once and the figures stay on screen until the filtered ones are ready', async ({ learner, page }) => {
  for (const activity_id of [1, 2, 2]) {
    const response = await learner.context.request.post(`${api}/immersion/logs`, {
      data: { language_code: 'jpn', activity_id, duration_seconds: 600, registration_ids: [] },
    })
    expect(response.status(), await response.text()).toBe(200)
  }
  await page.goto(`/profile/${learner.id}/statistics`)
  await hydrated(page)
  const filters = page.getByRole('button', { name: /^Filters/ })
  const option = (name: string) => page.getByRole('menuitemcheckbox', { name: new RegExp(`^${name}`) })
  await filters.click()
  // Slower than the skeleton's 400 ms, so every tick below is made before the first one's figures arrive.
  await page.route('**/_serverFn/**', async route => {
    await new Promise(resolve => setTimeout(resolve, 2_000))
    await route.continue()
  })
  await option('Reading').click()
  await expect(option('Reading'), 'a tick shows before its figures load').toBeChecked({ timeout: 1_000 })
  await option('Listening').click()
  await expect(option('Listening')).toBeChecked({ timeout: 1_000 })
  await expect(option('Reading'), 'the second tick keeps the first').toBeChecked()
  // Longer than the skeleton takes to appear.
  await page.waitForTimeout(600)
  await expect(page.getByRole('main')).toHaveAttribute('aria-busy', 'true')
  await expect(page.getByRole('status').filter({ hasText: 'Loading navigation' })).toBeVisible()
  await expect(statValue(page, 'Logs'), 'the figures on screen stay').toHaveText('3')
  await expect(page.getByRole('menu').getByRole('status'), 'the menu counts no logs until the filtered ones are read').toHaveText('2 selected · …')
  await expect(filters).toBeVisible()

  await expect(statValue(page, 'Logs')).toHaveText('3 of 3', { timeout: 15_000 })
  await expect(page).toHaveURL(/\/statistics(\/\d{4})?\?activity=reading&activity=listening$/)
  await expect(page.getByRole('menu').getByRole('status')).toHaveText('2 selected · 3 logs')
  await expect(option('Listening'), 'focus stays in the open menu').toBeFocused()
})

test('Score by tag shows six of ten tags, then all ten in place, and a language with two tags lists both', async ({ learner, page }) => {
  const logs = [
    ...['dense', 'audiobook', 'book', 'fiction', 'comic', 'ebook', 'manga', 'anime'].map((tag, index) => ({ language: 'jpn', minutes: 40 - index * 4, tags: [tag] })),
    { language: 'kor', minutes: 10, tags: ['podcast', 'kor'] },
  ]
  for (const log of logs) {
    const response = await learner.context.request.post(`${api}/immersion/logs`, {
      data: { language_code: log.language, activity_id: 2, duration_seconds: log.minutes * 60, tags: log.tags, registration_ids: [] },
    })
    expect(response.status(), await response.text()).toBe(200)
  }
  const tags = async (query: string) =>
    (await apiJson<ImmersionProfileSummary>(page.request, `/immersion/users/${learner.id}/summary?year=${year}${query}`)).tags

  await page.goto(`/profile/${learner.id}/statistics/${year}`)
  await hydrated(page)
  const all = await tags('')
  expect(all).toHaveLength(10)
  await expectTagList(page, all)

  await page.goto(`/profile/${learner.id}/statistics/${year}?language=kor`)
  await hydrated(page)
  const korean = await tags('&language=kor')
  expect(korean.map(tag => tag.tag).sort()).toEqual(['kor', 'podcast'])
  await expectTagList(page, korean)
})
