import { api, expect, hydrated, reader, test, webv3 } from './logging-fixtures'
import { apiJson, board, expectRows, expectTotal, standingRows } from './standings'

const year = new Date().getUTCFullYear()

/** Yearly and all-time rows open the learner's native profile statistics. */
const statistics = () => (userId: string) => `/profile/${userId}/statistics`

test.beforeEach(() => {
  test.skip(!webv3 || !api, 'Set WEBV3_BASE_URL and TADOKU_API_URL')
})

test('a contrast theme marks the current section and follows the selected leaderboard period', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' })
  await page.goto('/leaderboard/latest/1')
  await hydrated(page)
  const main = page.getByRole('navigation', { name: 'Main navigation' })
  const periods = page.getByRole('navigation', { name: 'Leaderboard period' })
  const latest = periods.getByRole('link', { name: 'Latest' })
  const yearly = periods.getByRole('link', { name: 'Yearly' })
  await expect(main.getByRole('link', { name: 'Leaderboard', exact: true })).toHaveCSS('text-decoration-line', 'underline')
  await expect(latest).toHaveCSS('text-decoration-line', 'underline')
  await yearly.click()
  await expect(yearly).toHaveAttribute('aria-current', 'page')
  await expect(latest).toHaveCSS('text-decoration-line', 'none')
  await expect(yearly).toHaveCSS('text-decoration-line', 'underline')
})

test('server-rendered boards show the API standings, their scopes and profile links', async ({ browser, request }, testInfo) => {
  const latest = await apiJson<{ id: string; title: string }>(request, '/immersion/contests/latest-official')
  const cases = [
    {
      path: '/leaderboard/latest/1',
      api: `/immersion/contests/${latest.id}/leaderboard`,
      scope: latest.title,
      role: 'heading' as const,
      profile: () => (userId: string) => `/contests/${latest.id}/profile/${userId}/1`,
    },
    {
      path: `/leaderboard/yearly/${year}/1`,
      api: `/immersion/leaderboard/yearly/${year}`,
      scope: `${year} official standings`,
      role: 'region' as const,
      profile: statistics,
    },
    {
      path: '/leaderboard/all-time/1',
      api: '/immersion/leaderboard/global',
      scope: 'All-time official standings',
      role: 'region' as const,
      profile: statistics,
    },
  ]
  const context = await browser.newContext({ javaScriptEnabled: false })
  const page = await context.newPage()

  for (const item of cases) {
    const data = await board(request, item.api)
    const response = await page.goto(item.path)
    expect(response?.status()).toBe(200)
    await expect(page.getByRole('heading', { level: 1, name: 'Official leaderboard', exact: true })).toBeVisible()
    await expect(page.getByRole(item.role, { name: item.scope, exact: true })).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Leaderboard period' }).locator('[aria-current="page"]')).toHaveCount(1)
    await expect(page.getByRole('link', { name: 'Leaderboard', exact: true }).first()).toHaveAttribute('href', '/leaderboard/latest/1')
    // The title says the boards are official, so no line under the tabs repeats it.
    await expect(page.getByText('Official contests only', { exact: false })).toHaveCount(0)
    await expectRows(page, data.entries, item.profile())
    await expectTotal(page, data)
    await page.screenshot({ path: testInfo.outputPath(`ssr-${item.path.split('/')[2]}.png`), fullPage: true })
  }
  await context.close()
})

test('optional page segments, pages past the end and page links follow the API', async ({ page, request }) => {
  const data = await board(request, '/immersion/leaderboard/global')

  await page.goto('/leaderboard/all-time')
  await hydrated(page)
  await expect(page).toHaveTitle('All time leaderboard · Tadoku')
  await expectRows(page, data.entries, statistics())
  await expectTotal(page, data)

  if (data.total_size > 50) {
    await page.route('**/_serverFn/**', async route => {
      await new Promise(resolve => setTimeout(resolve, 2_000))
      await route.continue()
    }, { times: 1 })
    const pages = page.getByRole('navigation', { name: 'Standings pages' })
    await pages.getByRole('link', { name: 'Next page' }).click()
    await page.waitForTimeout(600)
    await expect(page.getByRole('status').filter({ hasText: 'Loading navigation' })).toBeVisible({ timeout: 500 })
    await expect(pages.locator('[aria-current="page"]')).toHaveAccessibleName('Page 2 of ' + Math.ceil(data.total_size / 50))
    await expectTotal(page, data)
    await expect(page).toHaveURL(/\/leaderboard\/all-time\/2$/)
    await expect(page).toHaveTitle('All time leaderboard · page 2 · Tadoku')
    const second = await board(request, '/immersion/leaderboard/global', 2)
    await expectRows(page, second.entries, statistics())
    await expectTotal(page, second, 2)
  }

  const beyond = Math.ceil(data.total_size / 50) + 1
  await page.goto(`/leaderboard/all-time/${beyond}`)
  if (data.total_size > 0) {
    await expect(page.getByRole('heading', { name: 'This page is past the end of the standings' })).toBeVisible()
    await page.getByRole('link', { name: 'Go to the first page' }).click()
    await expect(page).toHaveURL(/\/leaderboard\/all-time\/1$/)
    await expectRows(page, data.entries, statistics())
  } else {
    await expect(page.getByRole('heading', { name: 'No official scores for this period' })).toBeVisible()
  }
})

test('year and period tabs switch boards in the browser', async ({ page, request }) => {
  const failures: string[] = []
  page.on('pageerror', error => failures.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error') failures.push(message.text())
  })
  await page.goto(`/leaderboard/yearly/${year}/1`)
  await hydrated(page)
  const years = page.getByRole('group', { name: 'Standings year' })
  await expect(years).toContainText(String(year))
  await expect(years.getByRole('button', { name: 'Next year' })).toBeDisabled()

  const previous = await board(request, `/immersion/leaderboard/yearly/${year - 1}`)
  await years.getByRole('link', { name: `Previous year, ${year - 1}` }).click()
  await expect(page).toHaveURL(new RegExp(`/leaderboard/yearly/${year - 1}/1$`))
  await expect(page).toHaveTitle(`${year - 1} leaderboard · Tadoku`)
  await expect(page.getByRole('region', { name: `${year - 1} official standings` })).toBeVisible()
  await expectRows(page, previous.entries, statistics())
  await expectTotal(page, previous)

  const periods = page.getByRole('navigation', { name: 'Leaderboard period' })
  await periods.getByRole('link', { name: 'All time' }).click()
  await expect(page).toHaveURL(/\/leaderboard\/all-time\/1$/)
  await expect(page.getByRole('region', { name: 'All-time official standings' })).toBeVisible()
  await periods.getByRole('link', { name: 'Yearly' }).click()
  await expect(page).toHaveURL(new RegExp(`/leaderboard/yearly/${year}/1$`))
  await periods.getByRole('link', { name: 'Latest', exact: true }).click()
  await expect(page).toHaveURL(/\/leaderboard\/latest\/1$/)
  await expect(page.getByRole('main').getByRole('heading', { level: 2 }).first()).toBeVisible()
  expect(failures).toEqual([])
})

test('a signed-in participant sees their own row and the join action while they can join', async ({ page, readerContext, request }, testInfo) => {
  test.skip(!reader.email || !reader.password, 'Set E2E_READER_EMAIL and E2E_READER_PASSWORD')
  const latest = await apiJson<{ id: string; contest_start: string; contest_end: string; registration_end: string }>(
    request, '/immersion/contests/latest-official',
  )
  const session = await (await readerContext.request.get(`${api}/identity/session`)).json() as { account: { id: string } }
  const registration = await readerContext.request.get(`${api}/immersion/contests/${latest.id}/registration`)
  const registered = registration.status() === 200
  const data = await board(request, `/immersion/contests/${latest.id}/leaderboard`)
  const today = new Date().toISOString().slice(0, 10)

  await page.goto('/leaderboard/latest/1')
  await expect(page.getByText('You need to log in to participate in this contest.')).toHaveCount(0)
  const own = standingRows(page).and(page.locator('[aria-current="true"]'))
  if (data.entries.some(entry => entry.user_id === session.account.id)) {
    await expect(own).toHaveCount(1)
    await expect(own).toContainText('You')
  } else {
    await expect(own).toHaveCount(0)
  }
  // Registered participants log through the site header's Log activity action; the board offers only joining.
  await expect(page.getByRole('main').getByRole('link', { name: 'Join contest' })).toHaveCount(!registered && today <= latest.registration_end ? 1 : 0)
  await page.screenshot({ path: testInfo.outputPath('latest-signed-in.png'), fullPage: true })
})

test('leaderboards stay within mobile and desktop viewports', async ({ page }, testInfo) => {
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    for (const path of ['/leaderboard/latest/1', `/leaderboard/yearly/${year}/1`, '/leaderboard/all-time/1']) {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1, name: 'Official leaderboard', exact: true })).toBeVisible()
      await hydrated(page)
      await page.evaluate(() => document.fonts.ready)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${path} at ${width}px`).toBe(true)
      await page.screenshot({ path: testInfo.outputPath(`${path.split('/')[2]}-${width}.png`), fullPage: true })
    }
  }
})

test('Skip to content and Shift+Tab keep the target below the sticky header', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('/leaderboard/all-time/1')
  await hydrated(page)
  const headerBottom = await page.getByRole('banner').evaluate(header => header.getBoundingClientRect().bottom)

  await page.getByRole('link', { name: 'Skip to content' }).press('Enter')
  const main = page.getByRole('main')
  await expect(main).toBeFocused()
  expect.soft((await main.boundingBox())!.y).toBeGreaterThanOrEqual(headerBottom)

  const periods = page.getByRole('navigation', { name: 'Leaderboard period' })
  await periods.getByRole('link', { name: 'Yearly' }).focus()
  const latest = periods.getByRole('link', { name: 'Latest' })
  await latest.evaluate(link => window.scrollBy(0, link.getBoundingClientRect().top))
  await page.keyboard.press('Shift+Tab')
  await expect(latest).toBeFocused()
  expect((await latest.boundingBox())!.y).toBeGreaterThanOrEqual(headerBottom)
})

test('a profile loads ahead only when the mouse rests on its row', async ({ page }) => {
  await page.clock.install()
  await page.goto('/leaderboard/all-time/1')
  await hydrated(page)
  await expect(standingRows(page).first()).toBeVisible()
  let reads = 0
  page.on('request', request => { if (request.url().includes('/_serverFn/')) reads++ })
  await page.clock.pauseAt(Date.now() + 60_000)
  reads = 0

  for (const row of (await standingRows(page).all()).slice(0, 5)) {
    await row.hover()
    await page.clock.runFor(100)
  }
  // A request started by the last row would be out by now.
  await page.evaluate(() => fetch('/robots.txt'))
  expect(reads).toBe(0)

  await page.clock.runFor(100)
  await expect.poll(() => reads).toBeGreaterThan(0)
})
