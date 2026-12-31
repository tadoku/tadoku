import { join } from 'node:path'
import type { BrowserContext } from '@playwright/test'
import { env } from './env'
import { faultyWebv3 } from './fault-server'
import { admin, api, expect, hydrated, joinedContest, statValue, test, webv3 } from './logging-fixtures'
import { apiJson } from './standings'

test('renders the configured read-only contest and standings before JavaScript runs', async ({ browser, request }, testInfo) => {
  const api = env.api || 'https://tadoku.lab/api/internal'
  const latestResponse = await request.get(`${api}/immersion/contests/latest-official`)
  expect(latestResponse.ok()).toBeTruthy()
  const latest = await latestResponse.json()
  const standingsResponse = await request.get(`${api}/immersion/contests/${latest.id}/leaderboard?page_size=5&page=0`)
  expect(standingsResponse.ok()).toBeTruthy()
  const standings = await standingsResponse.json()
  const context = await browser.newContext({ javaScriptEnabled: false })
  const page = await context.newPage()
  const response = await page.goto(testInfo.project.use.baseURL || 'http://127.0.0.1:5183')
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByRole('heading', { name: latest.title, exact: true })).toBeVisible()
  for (const entry of standings.entries) {
    await expect(page.getByRole('row').filter({ hasText: entry.user_display_name })).toContainText(new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 }).format(entry.score))
  }
  await page.screenshot({ path: testInfo.outputPath('homepage-ssr.png'), fullPage: true })
  await context.close()
})

test.describe('home with dates the tenant cannot supply on demand', () => {
  test.skip(!webv3 || !api || !admin.email, 'Set development URLs and the Dev Admin fixture account')
  let server: Awaited<ReturnType<typeof faultyWebv3>>
  let origin: string

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(150_000)
    server = await faultyWebv3(join(test.info().project.testDir, '..'), api!)
    // Browsers keep a Secure cookie from plain-HTTP `localhost` as they would over HTTPS, but not from an IP address.
    origin = server.url.replace('127.0.0.1', 'localhost')
    // Warm the server render and the client modules before the scenarios start.
    const warmup = await browser.newPage()
    try {
      await warmup.goto(origin)
      await hydrated(warmup, 60_000)
    } finally {
      await warmup.close()
    }
  })
  test.afterAll(async () => server?.close())

  const signIn = async (context: BrowserContext) => context.addCookies((await context.cookies())
    .filter(cookie => cookie.name.startsWith('tadoku_session')).map(({ name, value }) => ({ name, value, url: origin })))

  for (const [signup, includesDecember] of [
    ['01-02T12:00:00Z', true],
    ['01-07T23:59:59Z', true],
    ['01-08T00:00:00Z', false],
  ] as const) {
    test(`December activity on home and profile for a January signup at ${signup}`, async ({ newcomer }, testInfo) => {
      const { id, name, context } = newcomer
      // Outside the recent activity map. December 31 is the fifth active day only for signups before January 8.
      const year = new Date().getUTCFullYear() - 1
      const january = [2, 4, 6, 8].map(day => ({ date: `${year}-01-0${day}`, score: 1 }))
      server.faults.splice(0, server.faults.length,
        { path: new RegExp(`^/immersion/users/${id}/profile$`), kind: 'json',
          body: { id, display_name: name, created_at: `${year}-${signup}` } },
        { path: new RegExp(`^/immersion/users/${id}/activity/${year}$`), kind: 'json',
          body: { total_updates: january.length, scores: january } },
        { path: new RegExp(`^/immersion/users/${id}/activity/${year - 1}$`), kind: 'json',
          body: { total_updates: 1, scores: [{ date: `${year - 1}-12-31`, score: 1 }] } },
      )
      await signIn(context)
      const page = await context.newPage()
      await page.goto(`${origin}/`)
      await hydrated(page)
      await page.screenshot({ path: testInfo.outputPath('home.png') })
      await expect.soft(page.getByRole('heading', { level: 1 })).toHaveText(includesDecember ? 'Past 30 days' : 'Get started')
      await page.getByRole('link', { name: 'Your profile', exact: true }).click()
      const periods = page.getByRole('navigation', { name: 'Statistics period' })
      await expect(periods.getByRole('link', { name: String(year) })).toHaveAttribute('href', `/profile/${id}/statistics/${year}`)
      await page.screenshot({ path: testInfo.outputPath('periods.png') })
      const priorYear = periods.getByRole('link', { name: String(year - 1) })
      if (includesDecember) await expect(priorYear).toHaveAttribute('href', `/profile/${id}/statistics/${year - 1}`)
      else await expect(priorYear).toHaveCount(0)
    })
  }

  test('home and the admin dashboard count a learner who joined but hasn’t logged', async ({ learner, adminContext }, testInfo) => {
    // Its first day: one learner registered, nobody has logged.
    const round = await joinedContest(adminContext, learner.context)
    const contest = await apiJson<object>(adminContext.request, `/immersion/contests/${round.id}`)
    server.faults.splice(0, server.faults.length, { path: /^\/immersion\/contests\/latest-official(\?|$)/, kind: 'json', body: contest })
    const [{ total_size: registered }, { participant_count: logged }] = await Promise.all([
      apiJson<{ total_size: number }>(adminContext.request, `/immersion/contests/${round.id}/leaderboard?page_size=5&page=0`),
      apiJson<{ participant_count: number }>(adminContext.request, `/immersion/contests/${round.id}/summary`),
    ])
    expect([registered, logged]).toEqual([1, 0])

    await signIn(learner.context)
    const page = await learner.context.newPage()
    await page.goto(`${origin}/`)
    await expect(page.getByRole('heading', { name: round.title, exact: true })).toBeVisible()
    await expect(statValue(page, 'Participants')).toHaveText('1')
    await page.screenshot({ path: testInfo.outputPath('home-participants.png'), fullPage: true })

    await signIn(adminContext)
    const dashboard = await adminContext.newPage()
    await dashboard.goto(`${origin}/admin`)
    await expect(dashboard.getByRole('heading', { name: round.title, exact: true })).toBeVisible()
    await expect(statValue(dashboard, 'Round participants')).toHaveText('1')
    await dashboard.screenshot({ path: testInfo.outputPath('admin-round-participants.png'), fullPage: true })
  })
})

test('hydrates without errors or CSP violations and keeps the homepage within mobile and desktop viewports', async ({ page }, testInfo) => {
  const failures: string[] = []
  // The report-only CSP's violations reach the browser console but not Playwright's console events.
  await page.addInitScript(() => addEventListener('securitypolicyviolation', event =>
    console.error(`CSP violation: ${event.effectiveDirective} ${event.blockedURI}`)))
  page.on('pageerror', error => failures.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error') failures.push(message.text())
  })
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByRole('table')).toBeVisible()
    await hydrated(page)
    await page.evaluate(() => document.fonts.ready)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath(`homepage-${width}.png`), fullPage: true })
  }
  expect(failures).toEqual([])
})

test('the retired local goal page is not found', async ({ page }) => {
  expect((await page.goto('/plan'))?.status()).toBe(404)
})

test('a missing asset returns a short plain-text 404 that cannot be cached', async ({ request }) => {
  const response = await request.get('/assets/missing.js')
  expect(response.status()).toBe(404)
  expect(response.headers()['content-type']).toContain('text/plain')
  expect(response.headers()['cache-control']).toBe('no-store')
  expect(await response.text()).toBe('Not Found\n')

  const page = await request.get('/assets')
  expect(page.status()).toBe(404)
  expect(page.headers()['content-type']).toContain('text/html')
})

test('returns a useful not-found page for an unknown route', async ({ page }) => {
  const response = await page.goto('/this-route-does-not-exist')
  expect(response?.status()).toBe(404)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.getByRole('link', { name: /home/i }).first().click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('table')).toBeVisible()
})

test('preserves the dark theme and opens the blog through mobile navigation', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 900 })
  // The theme is chosen in account settings; a visitor's stored or system choice still applies here.
  await page.goto('/')
  await page.evaluate(() => localStorage.setItem('tadoku-theme', 'dark'))
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.getByRole('button', { name: 'Open menu', exact: true })).toBeEnabled()
  await page.evaluate(() => document.fonts.ready)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('homepage-dark-mobile.png'), fullPage: true })
  await page.getByRole('button', { name: 'Open menu', exact: true }).click()
  await page.getByRole('link', { name: 'Blog', exact: true }).first().click()
  await expect(page).toHaveURL(/\/blog\/1$/)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('blog-dark-mobile.png'), fullPage: true })
})

test('Tab past the last phone menu link reaches the first action after dismissing announcements', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 360 })
  await page.goto('/')
  await hydrated(page)
  const main = page.getByRole('main')
  const dismiss = main.getByRole('button', { name: 'Dismiss announcement' })
  for (let left = await dismiss.count(); left > 0; left--) await dismiss.first().click()
  await expect(dismiss).toHaveCount(0)
  const first = main.getByRole('region', { name: /Read more|The next round/ }).getByRole('link', { name: /^(Join |Log activity$)/ })
  await expect(first).toBeVisible()
  const navigation = page.getByRole('banner').getByRole('navigation')
  const trigger = navigation.getByRole('button', { name: /^(Open|Close) menu$/ })
  await trigger.press('Enter')
  await page.keyboard.press('Tab')
  await expect(navigation.getByRole('link', { name: 'Home', exact: true })).toBeFocused()

  await navigation.getByRole('link', { name: 'Guide', exact: true }).press('Tab')
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expect(first).toBeFocused()
})

test('offers the mobile menu as a link before hydration', async ({ browser }, testInfo) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 900 } })
  const page = await context.newPage()
  await page.goto(testInfo.project.use.baseURL || 'http://127.0.0.1:5183')
  await expect(page.getByRole('link', { name: 'Open menu', exact: true })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('homepage-before-hydration.png'), fullPage: true })
  await context.close()
})
