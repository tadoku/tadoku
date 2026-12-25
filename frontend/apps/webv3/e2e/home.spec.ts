import { env } from './env'
import { admin, api, expect, hydrated, statValue, test, webv3 } from './logging-fixtures'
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
  // Everyone registered, as on the contest's own page, not only those who have logged.
  await expect(statValue(page, 'Participants')).toHaveText(new Intl.NumberFormat('en-GB').format(standings.total_size))
  await page.screenshot({ path: testInfo.outputPath('homepage-ssr.png'), fullPage: true })
  await context.close()
})

test('a learner who joined the round without logging counts as a participant on home and the admin dashboard', async ({ learner, adminContext }, testInfo) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development URLs and the Dev Admin fixture account')
  const { request } = learner.context
  const latest = await apiJson<{ id: string; registration_end: string }>(request, '/immersion/contests/latest-official')
  test.skip(latest.registration_end < new Date().toISOString().slice(0, 10), 'The latest official round no longer takes registrations')
  const joined = await request.post(`${api}/immersion/contests/${latest.id}/registration`, { data: { language_codes: ['jpn'] } })
  expect(joined.status(), 'registration').toBe(200)
  const [{ total_size: registered }, { participant_count: logged }] = await Promise.all([
    apiJson<{ total_size: number }>(request, `/immersion/contests/${latest.id}/leaderboard?page_size=5&page=0`),
    apiJson<{ participant_count: number }>(request, `/immersion/contests/${latest.id}/summary`),
  ])
  // The new learner hasn't logged, so the round has more learners registered than learners who logged.
  expect(registered).toBeGreaterThan(logged)
  const count = new Intl.NumberFormat('en-GB').format(registered)

  const page = await learner.context.newPage()
  await page.goto('/')
  await expect(statValue(page, 'Participants')).toHaveText(count)
  await page.screenshot({ path: testInfo.outputPath('home-participants.png'), fullPage: true })

  const dashboard = await adminContext.newPage()
  await dashboard.goto('/admin')
  await expect(statValue(dashboard, 'Round participants')).toHaveText(count)
  await dashboard.screenshot({ path: testInfo.outputPath('admin-round-participants.png'), fullPage: true })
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

test('offers the mobile menu as a link before hydration', async ({ browser }, testInfo) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 900 } })
  const page = await context.newPage()
  await page.goto(testInfo.project.use.baseURL || 'http://127.0.0.1:5183')
  await expect(page.getByRole('link', { name: 'Open menu', exact: true })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('homepage-before-hydration.png'), fullPage: true })
  await context.close()
})
