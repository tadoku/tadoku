import type { APIRequestContext, Page } from '@playwright/test'
import { admin, api, expect, reader, test, webv3 } from './logging-fixtures'

const adminHydrated = (page: Page) =>
  expect(page.locator('header [aria-haspopup="menu"]')).toBeAttached({ timeout: 15_000 })

const tabBar = (page: Page) => page.getByRole('navigation', { name: 'User sections' })
const tab = (page: Page, name: string) => tabBar(page).getByRole('link', { name, exact: true })
const tabNames = ['Profile', 'Contests', 'Logs', 'Sign-ins', 'Audit log']
const tabPaths = ['', '/contests', '/logs', '/sign-ins', '/audit']

/** Finds Dev Reader's ID through the list's search, as an administrator would. */
async function readerId(page: Page) {
  await page.goto(`/admin/users?q=${encodeURIComponent(reader.email!)}`)
  await adminHydrated(page)
  const link = page.getByRole('list', { name: /^Users/ }).getByRole('link', { name: /^Dev Reader/ })
  return new URL((await link.getAttribute('href'))!, webv3).pathname.split('/').pop()!
}

test('a user’s tabs each open at their own address, under the same header and beside the same inspector', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email || !reader.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1440, height: 900 })
  const id = await readerId(page)
  await page.goto(`/admin/users/${id}?q=${encodeURIComponent(reader.email!)}`)
  await adminHydrated(page)

  await expect(tabBar(page).getByRole('link')).toHaveText(tabNames)
  await expect(tab(page, 'Profile')).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('region', { name: 'Profile' }).getByText(id, { exact: true })).toBeVisible()

  for (const [index, name] of tabNames.entries()) {
    await tab(page, name).click()
    await expect(page).toHaveURL(url =>
      url.pathname === `/admin/users/${id}${tabPaths[index]}` && url.searchParams.get('q') === reader.email)
    await expect(tab(page, name)).toHaveAttribute('aria-current', 'page')
    await expect(tabBar(page).locator('[aria-current="page"]')).toHaveCount(1)
    await expect(page.getByRole('heading', { level: 1, name: 'Dev Reader' })).toBeVisible()
    await expect(page.getByRole('complementary', { name: 'Account' }).getByRole('region', { name: 'Access' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Profile' })).toHaveCount(name === 'Profile' ? 1 : 0)
    if (name !== 'Profile') await expect(page.getByRole('heading', { level: 2, name })).toBeVisible()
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
  await tab(page, 'Profile').click()
  await expect(page).toHaveURL(url => url.pathname === `/admin/users/${id}` && url.search === '?page=2')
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

/** Saves a ten-minute Japanese listening log through the API and returns its ID. */
async function saveLog(request: APIRequestContext, description: string) {
  const response = await request.post(`${api}/immersion/logs`, {
    data: { language_code: 'jpn', activity_id: 2, duration_seconds: 600, tags: [], description },
  })
  expect(response.status(), await response.text()).toBe(200)
  return (await response.json() as { id: string }).id
}

const logsTab = (page: Page) => page.getByRole('region', { name: 'Logs' })
const logRows = (page: Page) => logsTab(page).getByRole('table', { name: 'Logs' }).locator('tbody tr')

test('the Logs tab lists a user’s logs newest first, deleted ones muted in place, and pages across a reload', async ({ adminContext, learner }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development URLs and fixture credentials')
  test.setTimeout(120_000)
  const page = await adminContext.newPage()
  // Wide enough for the table beside the users list and the inspector.
  await page.setViewportSize({ width: 1920, height: 1000 })
  const tabPath = `/admin/users/${learner.id}/logs`

  await page.goto(`${tabPath}?page=2`)
  await adminHydrated(page)
  await expect(logsTab(page).getByRole('heading', { level: 3, name: 'No logs yet.' })).toBeVisible()

  // 21 logs fill a page and start a second. The newest links nowhere and is deleted; the next one stays.
  for (let index = 1; index <= 19; index++) await saveLog(learner.context.request, `webv3 tab log ${index}`)
  const kept = 'Shirokuma Café vol. 3'
  await saveLog(learner.context.request, kept)
  const spam = 'https://cheap-deals.example.biz'
  const spamId = await saveLog(learner.context.request, spam)
  expect((await learner.context.request.delete(`${api}/immersion/logs/${spamId}`)).ok()).toBe(true)

  await page.reload()
  await adminHydrated(page)
  await expect(logsTab(page).getByRole('columnheader')).toHaveText(['Date (UTC)', 'Activity', 'Description', 'Language', 'Amount'])
  await expect(logRows(page)).toHaveCount(20)
  const deleted = logRows(page).first()
  await expect(deleted.getByRole('cell')).toHaveText([/^\d{4}-\d{2}-\d{2}$/, 'Listening', `${spam} Deleted`, 'Japanese', '10 min'])
  await expect(deleted).toHaveClass(/text-muted/)
  await expect(logsTab(page).getByRole('link', { name: spam })).toHaveCount(0)
  await expect(logRows(page).nth(1).getByRole('cell').nth(2)).toHaveText(kept)
  await expect(logRows(page).nth(1)).not.toHaveClass(/text-muted/)
  await expect(logsTab(page).getByText('1–20 of 21 logs')).toBeVisible()

  // The next page keeps the list's search and page, and survives a reload.
  await logsTab(page).getByRole('link', { name: 'Next page' }).click()
  await expect(page).toHaveURL(url => url.pathname === tabPath && url.search === '?page=2&tabPage=2')
  await expect(logRows(page)).toHaveCount(1)
  await page.reload()
  await adminHydrated(page)
  await expect(logsTab(page).getByText('21–21 of 21 logs')).toBeVisible()
  await expect(logRows(page).getByRole('cell').nth(2)).toHaveText('webv3 tab log 1')
  await expect(tab(page, 'Logs')).toHaveAttribute('aria-current', 'page')

  // A page past the end keeps the count and leads back to the first page.
  await page.goto(`${tabPath}?page=2&tabPage=5`)
  await adminHydrated(page)
  await expect(logsTab(page).getByRole('heading', { level: 3, name: 'This page is past the end of the logs' })).toBeVisible()
  await expect(logsTab(page).getByText('This user has 21 logs.')).toBeVisible()
  await logsTab(page).getByRole('link', { name: 'Back to first page' }).click()
  await expect(page).toHaveURL(url => url.pathname === tabPath && url.search === '?page=2')
  await expect(logRows(page)).toHaveCount(20)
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
  await tab(page, 'Logs').click()
  // At 1280px the tab is narrower than the table, so the loading rows stack as the logs will.
  await expect(logsTab(page).locator('[aria-busy="true"]').getByRole('listitem')).toHaveCount(3)
  await expect(page.getByRole('complementary', { name: 'Account' }).getByRole('region', { name: 'Access' })).toBeVisible()
  release()

  const alert = logsTab(page).getByRole('alert')
  await expect(alert).toContainText('Couldn’t load this user’s logs.')
  await expect(tab(page, 'Profile')).toBeEnabled()
  await page.unroute(logsRead)
  await alert.getByRole('button', { name: 'Try again' }).click()
  await expect(logsTab(page).getByRole('alert')).toHaveCount(0)
  await expect(logsTab(page).getByRole('list', { name: 'Logs' }).or(logsTab(page).getByRole('heading', { name: 'No logs yet.' }))).toBeVisible()
})

test('on a phone, and beside the list and inspector at 1280px, each log stacks as two lines', async ({ adminContext, returningLearner: learner }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development URLs and fixture credentials')
  const description = 'Podcast episode 118, a long description that has to wrap on a phone https://example.com/a/very/long/path'
  const deletedId = await saveLog(learner.context.request, 'https://cheap-deals.example.biz')
  expect((await learner.context.request.delete(`${api}/immersion/logs/${deletedId}`)).ok()).toBe(true)
  await saveLog(learner.context.request, description)
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/admin/users/${learner.id}/logs`)
  await adminHydrated(page)

  const entries = logsTab(page).getByRole('list', { name: 'Logs' }).getByRole('listitem')
  // The stored learner keeps earlier runs' logs; the two newest are this run's.
  await expect(logsTab(page).getByRole('table')).toBeHidden()
  await expect(entries.first()).toContainText(description)
  await expect(entries.first()).toContainText(/\d{4}-\d{2}-\d{2} UTC · Listening · Japanese · 10 min$/)
  await expect(entries.nth(1)).toContainText('https://cheap-deals.example.biz Deleted')
  await expect(entries.nth(1)).toHaveClass(/text-muted/)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the tab fits 390px').toBe(true)

  // At 1280px the users list and the inspector leave the tab too narrow for the table.
  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(entries.first()).toContainText(description)
  await expect(logsTab(page).getByRole('table')).toBeHidden()
})
