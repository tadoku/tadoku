import type { APIRequestContext, Locator, Page } from '@playwright/test'
import { watchLiveRegions } from './live-status'
import { admin, api, expect, joinedContest, logDescription, reader, test, webv3 } from './logging-fixtures'

const adminHydrated = (page: Page) =>
  expect(page.locator('header [aria-haspopup="menu"]')).toBeAttached({ timeout: 15_000 })

const tabBar = (page: Page) => page.getByRole('navigation', { name: 'User sections' })
const tab = (page: Page, name: string) => tabBar(page).getByRole('link', { name, exact: true })
const tabNames = ['Contests', 'Logs', 'Sign-ins', 'Audit log']
const tabPaths = ['/contests', '/logs', '/sign-ins', '/audit']
const inspector = (page: Page) => page.getByRole('complementary', { name: 'Account' })

/** Finds Dev Reader's ID through the list's search, as an administrator would. */
async function readerId(page: Page) {
  await page.goto(`/admin/users?q=${encodeURIComponent(reader.email!)}`)
  await adminHydrated(page)
  const link = page.getByRole('list', { name: /^Users/ }).getByRole('link', { name: /^Dev Reader/ })
  return new URL((await link.getAttribute('href'))!, webv3).pathname.split('/').pop()!
}

test('a user opens on Contests with their profile in the inspector, and each tab opens at its own address beside it', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email || !reader.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1440, height: 900 })
  const id = await readerId(page)
  // The user's own address, which the Profile tab had, opens Contests and keeps the list's search.
  await page.goto(`/admin/users/${id}?q=${encodeURIComponent(reader.email!)}`)
  await adminHydrated(page)

  await expect(page).toHaveURL(url => url.pathname === `/admin/users/${id}/contests` && url.searchParams.get('q') === reader.email)
  await expect(tabBar(page).getByRole('link')).toHaveText(tabNames)
  await expect(tab(page, 'Contests')).toHaveAttribute('aria-current', 'page')
  await expect(inspector(page).getByRole('region', { name: 'Display name' })).toContainText('Dev Reader')
  await expect(inspector(page).getByRole('region', { name: 'Email' })).toContainText(reader.email!)
  await expect(inspector(page).getByRole('region', { name: 'Created' })).toContainText(/\d{4}/)
  await expect(inspector(page).getByRole('region', { name: 'ID' }).getByText(id, { exact: true })).toBeVisible()
  await expect(inspector(page).getByRole('region', { name: 'Access' })).toContainText('Active')
  await expect(page.getByRole('region', { name: 'Profile' })).toHaveCount(0)

  // Copy puts the ID on the clipboard.
  await adminContext.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: webv3 })
  await inspector(page).getByRole('region', { name: 'ID' }).getByRole('button', { name: 'Copy' }).click()
  await expect(inspector(page).getByRole('region', { name: 'ID' }).getByRole('button', { name: 'Copied' })).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(id)

  for (const [index, name] of tabNames.entries()) {
    await tab(page, name).click()
    await expect(page).toHaveURL(url =>
      url.pathname === `/admin/users/${id}${tabPaths[index]}` && url.searchParams.get('q') === reader.email)
    await expect(tab(page, name)).toHaveAttribute('aria-current', 'page')
    await expect(tabBar(page).locator('[aria-current="page"]')).toHaveCount(1)
    await expect(page.getByRole('heading', { level: 1, name: 'Dev Reader' })).toBeVisible()
    await expect(inspector(page).getByRole('region', { name: 'Access' })).toBeVisible()
    await expect(page.getByRole('heading', { level: 2, name })).toBeVisible()
  }

  // A tab opened by its address, as after a reload, is the current one.
  await page.goto(`/admin/users/${id}/sign-ins`)
  await adminHydrated(page)
  await expect(tab(page, 'Sign-ins')).toHaveAttribute('aria-current', 'page')
  await page.goBack()
  await expect(page).toHaveURL(url => url.pathname === `/admin/users/${id}/audit`)
  await expect(tab(page, 'Audit log')).toHaveAttribute('aria-current', 'page')
  await expect(tabBar(page).locator('[aria-current="page"]')).toHaveCount(1)
})

test('every tab link keeps the list’s search and page and drops the open tab’s filter and page', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email || !reader.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1440, height: 900 })
  const id = await readerId(page)
  // The list's second page, which a search for Dev Reader wouldn't have, and the Audit log tab's own parameters.
  await page.goto(`/admin/users/${id}/audit?page=2&filter=bans&tabPage=3`)
  await adminHydrated(page)

  await expect(tab(page, 'Audit log')).toHaveAttribute('aria-current', 'page')
  for (const [index, name] of tabNames.entries()) {
    const href = new URL((await tab(page, name).getAttribute('href'))!, webv3)
    expect(href.pathname, name).toBe(`/admin/users/${id}${tabPaths[index]}`)
    expect(href.search, name).toBe('?page=2')
  }

  await tab(page, 'Logs').click()
  await expect(page).toHaveURL(url => url.pathname === `/admin/users/${id}/logs` && url.search === '?page=2')
  await expect(page.getByRole('navigation', { name: 'User pages' }).getByText(/^Page 2 of \d+$/)).toBeVisible()
  await tab(page, 'Contests').click()
  await expect(page).toHaveURL(url => url.pathname === `/admin/users/${id}/contests` && url.search === '?page=2')
})

test('on a phone the tab bar stays inside the page with the open tab in view, and the back link keeps the list’s search', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email || !reader.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 390, height: 844 })
  const id = await readerId(page)
  await page.goto(`/admin/users/${id}/audit?q=${encodeURIComponent(reader.email!)}`)
  await adminHydrated(page)

  await expect(tab(page, 'Audit log')).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the user fits 390px').toBe(true)

  await page.getByRole('link', { name: 'Users', exact: true }).filter({ visible: true }).first().click()
  await expect(page).toHaveURL(url => url.pathname === '/admin/users' && url.searchParams.get('q') === reader.email)
})

/** Saves a ten-minute Japanese listening log through the API, with any tags and contest registrations, and returns it. */
async function saveLog(request: APIRequestContext, description: string, { tags = [], registrationIds = [] }: {
  tags?: string[]
  registrationIds?: string[]
} = {}) {
  const response = await request.post(`${api}/immersion/logs`, {
    data: { language_code: 'jpn', activity_id: 2, duration_seconds: 600, tags, description, registration_ids: registrationIds },
  })
  expect(response.status(), await response.text()).toBe(200)
  return await response.json() as { id: string; score: number; created_at: string }
}

const logsTab = (page: Page) => page.getByRole('region', { name: 'Logs' })
// Each log's own item, not the tag chips listed inside it.
const logEntries = (page: Page) => logsTab(page).getByRole('list', { name: 'Log entries' }).locator(':scope > li')
const color = (locator: Locator) => locator.evaluate(element => getComputedStyle(element).color)
const scoreText = (score: number) => new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(score)

test('the Logs tab lists a user’s logs newest first with their details and links, deleted ones muted in place, and pages across a reload', async ({ adminContext, returningLearner: learner }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development URLs and fixture credentials')
  test.setTimeout(120_000)
  const logCount = async () => {
    const response = await adminContext.request.get(`${api}/immersion/users/${learner.id}/logs?include_deleted=true&page_size=1&page=0`)
    expect(response.status()).toBe(200)
    return (await response.json() as { total_size: number }).total_size
  }

  // The stored learner keeps earlier runs' logs. Fill a first page, then this run's two are the newest: a deleted spam
  // link above a tagged log submitted to a contest.
  for (let index = await logCount(); index < 19; index++) await saveLog(learner.context.request, `webv3 tab log ${index}`)
  const contest = await joinedContest(adminContext, learner.context)
  const keptName = `Shirokuma Café vol. 3 ${Date.now()}`
  const tags = ['manga', 'webv3-tab']
  const kept = await saveLog(learner.context.request, keptName, { tags, registrationIds: [contest.registrationId] })
  const spam = `https://cheap-deals.example.biz/${Date.now()}`
  const { id: spamId } = await saveLog(learner.context.request, spam)
  expect((await learner.context.request.delete(`${api}/immersion/logs/${spamId}`)).ok()).toBe(true)
  const total = await logCount()
  const totalLabel = `${total.toLocaleString('en')} logs`
  const pages = Math.ceil(total / 20)

  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1920, height: 1000 })
  const tabPath = `/admin/users/${learner.id}/logs`
  await page.goto(`${tabPath}?page=2`)
  await adminHydrated(page)
  await expect(logEntries(page)).toHaveCount(20)
  const [deleted, live] = [logEntries(page).nth(0), logEntries(page).nth(1)]

  // A deleted log is muted and tagged, and named without a link: not to its page, which the website no longer shows, and
  // not to the URL it describes.
  await expect(deleted.getByText('Deleted', { exact: true })).toBeVisible()
  await expect(deleted.getByText(spam, { exact: true })).toBeVisible()
  await expect(deleted.getByRole('link', { name: spam })).toHaveCount(0)
  const deletedHrefs = await deleted.getByRole('link').evaluateAll(links => links.map(link => link.getAttribute('href')))
  expect(deletedHrefs, 'no link to the deleted log').not.toContain(`/logs/${spamId}`)
  expect(await color(deleted), 'a deleted log is muted').not.toBe(await color(live))
  expect(await color(deleted.getByText(spam, { exact: true })), 'its name is muted too').toBe(await color(deleted))

  await expect(live.getByRole('link', { name: keptName })).toHaveAttribute('href', `/logs/${kept.id}`)
  await expect(live.getByText('Deleted', { exact: true })).toHaveCount(0)
  const logged = new Date(kept.created_at)
  const day = logged.toLocaleDateString('en-GB', { dateStyle: 'medium', timeZone: 'UTC' })
  await expect(live.getByText(day, { exact: true })).toHaveAttribute('datetime', logged.toISOString().slice(0, 10))
  await expect(live).toContainText('Japanese')
  await expect(live).toContainText('Listening')
  await expect(live).toContainText('10 min')
  for (const tag of tags) await expect(live.getByRole('list', { name: 'Tags' }).getByText(tag, { exact: true })).toBeVisible()
  await expect(live.getByText(new RegExp(`^${scoreText(kept.score)} points?$`))).toBeVisible()
  await expect(live).toContainText(`Submitted to ${contest.title}`)
  await expect(live.getByRole('link', { name: contest.title })).toHaveAttribute('href', `/contests/${contest.id}/leaderboard/1`)
  await expect(logsTab(page).getByText(`1–20 of ${totalLabel}`)).toBeVisible()

  // The same rows on a phone, and at 1280px beside the users list and the inspector.
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(logEntries(page)).toHaveCount(20)
  await expect(live.getByRole('link', { name: keptName })).toBeVisible()
  await expect(live.getByRole('link', { name: contest.title })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the tab fits 390px').toBe(true)
  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(logEntries(page)).toHaveCount(20)
  await expect(live.getByRole('link', { name: keptName })).toBeVisible()

  // The next page keeps the list's page, and survives a reload.
  await logsTab(page).getByRole('link', { name: 'Next page' }).click()
  await expect(page).toHaveURL(url => url.pathname === tabPath && url.search === '?page=2&tabPage=2')
  await expect(logsTab(page).getByText(`21–${Math.min(40, total).toLocaleString('en')} of ${totalLabel}`)).toBeVisible()
  await page.reload()
  await adminHydrated(page)
  await expect(logEntries(page)).toHaveCount(Math.min(20, total - 20))
  await expect(logsTab(page).getByText(`21–${Math.min(40, total).toLocaleString('en')} of ${totalLabel}`)).toBeVisible()
  await expect(tab(page, 'Logs')).toHaveAttribute('aria-current', 'page')

  // A page past the end keeps the count and leads back to the first page.
  await page.goto(`${tabPath}?page=2&tabPage=${pages + 1}`)
  await adminHydrated(page)
  await expect(logsTab(page).getByRole('heading', { level: 3, name: 'This page is past the end of the logs' })).toBeVisible()
  await expect(logsTab(page).getByText(`This user has ${totalLabel}.`)).toBeVisible()
  await logsTab(page).getByRole('link', { name: 'Back to first page' }).click()
  await expect(page).toHaveURL(url => url.pathname === tabPath && url.search === '?page=2')
  await expect(logEntries(page)).toHaveCount(20)

  // A log's link opens its public page.
  await logEntries(page).nth(1).getByRole('link', { name: keptName }).click()
  await expect(page).toHaveURL(url => url.pathname === `/logs/${kept.id}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Log detail' })).toBeVisible()
  await expect(logDescription(page)).toHaveText(keptName)
  await expect(page.getByRole('main').getByRole('link', { name: contest.title })).toBeVisible()
})

test('the Logs tab shows three loading rows, then an inline error whose Try again reads the logs', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email || !reader.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1280, height: 900 })
  const id = await readerId(page)
  await page.goto(`/admin/users/${id}`)
  await adminHydrated(page)

  // The tab's read is the server function call that carries the user's ID and a page.
  const logsRead = (url: URL) => url.pathname.includes('/_serverFn/') && decodeURIComponent(url.search).includes(id)
    && decodeURIComponent(url.search).includes('page')
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  await page.route(logsRead, async route => {
    await held
    await route.fulfill({ status: 500, body: 'outage' })
  })
  const logsLive = await watchLiveRegions(page.getByRole('main'))
  await tab(page, 'Logs').click()
  await expect(logsTab(page).getByRole('status').filter({ hasText: 'Loading logs' })).toBeAttached()
  expect(await logsLive.result()).toEqual({ updated: ['Loading logs'], insertedWithText: [] })
  await logsLive.stop()
  await expect(logEntries(page)).toHaveCount(3)
  await expect(page.getByRole('complementary', { name: 'Account' }).getByRole('region', { name: 'Access' })).toBeVisible()
  release()

  const alert = logsTab(page).getByRole('alert')
  await expect(alert).toContainText('Couldn’t load this user’s logs.')
  await page.unroute(logsRead)
  await alert.getByRole('button', { name: 'Try again' }).click()
  await expect(logsTab(page).getByRole('alert')).toHaveCount(0)
  await expect(logEntries(page).first().or(logsTab(page).getByRole('heading', { name: 'No logs yet.' }))).toBeVisible()
  await expect(logsTab(page).getByRole('status')).toHaveCount(1)
  await expect(logsTab(page).getByRole('status')).toHaveText('')

  // The rest of the page kept working.
  await tab(page, 'Sign-ins').click()
  await expect(page.getByRole('heading', { level: 2, name: 'Sign-ins' })).toBeVisible()
  await expect(inspector(page).getByRole('region', { name: 'ID' }).getByText(id, { exact: true })).toBeVisible()
})
