import { adminHydrated, account, tab, audit, auditFilters, auditFilter, readerId } from './admin-user-audit-helpers'
import { watchLiveRegions } from './live-status'
import { accountId, admin, expect, reader, test, webv3 } from './logging-fixtures'
import { sessionChange } from './session-change'

test('the Audit log tab falls back to All for an unknown filter, opens a picked filter at its first page, keeps it across a reload and fits a phone', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email || !reader.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1280, height: 900 })
  const id = await readerId(page)
  const auditPath = `/admin/users/${id}/audit`
  await page.goto(`${auditPath}?page=2&filter=unknown&tabPage=3`)
  await adminHydrated(page)
  await expect(auditFilter(page, 'All')).toHaveAttribute('aria-current', 'page')
  await expect(auditFilters(page).locator('[aria-current="page"]')).toHaveCount(1)

  await auditFilter(page, 'Bans').click()
  await expect(page).toHaveURL(url => url.pathname === auditPath && url.search === '?page=2&filter=bans')
  await page.reload()
  await adminHydrated(page)
  await expect(auditFilter(page, 'Bans')).toHaveAttribute('aria-current', 'page')
  await expect(audit(page).getByRole('list', { name: 'Audit events' })
    .or(audit(page).getByRole('heading', { level: 3, name: 'No bans or unbans.' }))).toBeVisible()

  // On a phone the pills are touch-sized and the tab fits the screen.
  await page.setViewportSize({ width: 390, height: 844 })
  for (const name of ['All', 'Bans', 'Deletion']) {
    await expect(auditFilter(page, name)).toBeInViewport()
    expect((await auditFilter(page, name).boundingBox())!.height, `${name} is touch-sized`).toBeGreaterThanOrEqual(44)
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the tab fits 390px').toBe(true)
})

test('the Audit log tab shows its filters and three loading rows, then an inline error whose Try again reads the log, and loading rows while another filter loads', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email || !reader.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1280, height: 900 })
  const id = await readerId(page)
  await page.goto(`/admin/users/${id}`)
  await adminHydrated(page)

  // The tab's read is the server function call that carries the user's ID and a category.
  const auditRead = (url: URL) => url.pathname.includes('/_serverFn/') && decodeURIComponent(url.search).includes(id)
    && decodeURIComponent(url.search).includes('category')
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  await page.route(auditRead, async route => {
    await held
    await route.fulfill({ status: 500, body: 'outage' })
  })
  const initialLive = await watchLiveRegions(page.getByRole('main'))
  await tab(page, 'Audit log').click()
  await expect(audit(page).getByRole('status').filter({ hasText: 'Loading the audit log' })).toBeAttached()
  expect(await initialLive.result()).toEqual({ updated: ['Loading the audit log'], insertedWithText: [] })
  await initialLive.stop()
  await expect(audit(page).getByRole('list', { name: 'Audit events' }).getByRole('listitem')).toHaveCount(3)
  await expect(auditFilters(page).getByRole('link')).toHaveText(['All', 'Bans', 'Deletion'])
  await expect(page.getByRole('complementary', { name: 'Account' }).getByRole('region', { name: 'Access' })).toBeVisible()
  release()

  const alert = audit(page).getByRole('alert')
  await expect(alert).toContainText('Couldn’t load this user’s audit log.')
  await page.unroute(auditRead)
  await alert.getByRole('button', { name: 'Try again' }).click()
  await expect(audit(page).getByRole('alert')).toHaveCount(0)
  await expect(auditFilter(page, 'All')).toHaveAttribute('aria-current', 'page')
  await expect(audit(page).getByRole('list', { name: 'Audit events' })
    .or(audit(page).getByRole('heading', { level: 3, name: 'No events.' }))).toBeVisible()

  // Another filter shows loading rows under its pill, not All's events or empty state, until its own read answers.
  await expect(audit(page).getByRole('status')).toHaveCount(1)
  await expect(audit(page).getByRole('status')).toHaveText('')
  const filterLive = await watchLiveRegions(audit(page))
  const loading = audit(page).getByRole('status').filter({ hasText: 'Loading the audit log' })
  const bansRead = (url: URL) => auditRead(url) && decodeURIComponent(url.search).includes('bans')
  let releaseBans!: () => void
  const bansHeld = new Promise<void>(resolve => { releaseBans = resolve })
  await page.route(bansRead, async route => {
    await bansHeld
    await route.continue()
  })
  await auditFilter(page, 'Bans').click()
  await expect(auditFilter(page, 'Bans')).toHaveAttribute('aria-current', 'page')
  await expect(loading).toBeAttached()
  expect(await filterLive.result()).toEqual({ updated: ['Loading the audit log'], insertedWithText: [] })
  await filterLive.stop()
  await expect(audit(page).getByRole('heading', { level: 3, name: 'No events.' })).toHaveCount(0)
  releaseBans()
  await expect(loading).toHaveCount(0)
  await expect(audit(page).getByRole('status')).toHaveCount(1)
  await expect(audit(page).getByRole('status')).toHaveText('')
  await expect(audit(page).getByRole('list', { name: 'Audit events' })
    .or(audit(page).getByRole('heading', { level: 3, name: 'No bans or unbans.' }))).toBeVisible()
  await page.unroute(bansRead)

  // An answer the API failed, here a read of an unknown user, doesn't stand in for another filter's while it loads.
  const allRead = (url: URL) => auditRead(url) && decodeURIComponent(url.search).includes('all')
  await page.route(allRead, route => route.continue({ url: route.request().url().replaceAll(id, '00000000-0000-4000-8000-00000000dead') }))
  await page.goto(`/admin/users/${id}/audit`)
  await adminHydrated(page)
  await expect(audit(page).getByRole('alert')).toContainText('Couldn’t load this user’s audit log.')
  await page.unroute(allRead)
  let releaseAgain!: () => void
  const heldAgain = new Promise<void>(resolve => { releaseAgain = resolve })
  await page.route(bansRead, async route => {
    await heldAgain
    await route.continue()
  })
  await auditFilters(page).getByRole('link', { name: 'Bans', exact: true }).click()
  await expect(loading).toBeAttached()
  await expect(audit(page).getByRole('alert')).toHaveCount(0)
  releaseAgain()
  await expect(audit(page).getByRole('list', { name: 'Audit events' })
    .or(audit(page).getByRole('heading', { level: 3, name: 'No bans or unbans.' }))).toBeVisible()
  await page.unroute(bansRead)

  // The rest of the page kept working.
  await tab(page, 'Sign-ins').click()
  await expect(page.getByRole('heading', { level: 2, name: 'Sign-ins' })).toBeVisible()
  await expect(account(page).getByRole('region', { name: 'ID' }).getByText(id, { exact: true })).toBeVisible()
})

test('a refused Audit log read closes the admin pages once the session is no longer an administrator’s', async ({ browser, adminCookies, readerCookies }) => {
  test.skip(!webv3 || !admin.email || !reader.email, 'Set development fixture credentials')
  const context = await browser.newContext({ baseURL: webv3 })
  await context.addCookies(adminCookies)
  const id = await accountId(context)
  const page = await context.newPage()
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.clock.install()
  await page.goto(`/admin/users/${id}`)
  await adminHydrated(page)

  // The first read fails, so the tab offers Try again; by then Dev Reader is signed in instead.
  const auditRead = (url: string) => url.includes('/_serverFn/') && decodeURIComponent(new URL(url).search).includes('category')
  await page.route(url => auditRead(url.href), route => route.fulfill({ status: 500, body: 'outage' }))
  // Moving to the tab checks access alongside its read; that check answers as Dev Admin.
  const session = sessionChange(page)
  await tab(page, 'Audit log').click()
  const alert = audit(page).getByRole('alert')
  await expect(alert).toContainText('Couldn’t load this user’s audit log.')
  await page.unrouteAll()
  await session.switchTo(readerCookies)

  // Resting on an admin link past its preload delay preloads its page without checking access, so Try again's own
  // read is what closes the page.
  await tab(page, 'Sign-ins').hover()
  await page.clock.runFor(1_000)
  const retried = page.waitForResponse(response => auditRead(response.url()))
  await alert.getByRole('button', { name: 'Try again' }).click()
  await retried
  expect(session.checksBefore(auditRead), 'no viewer read before Try again').toEqual([])
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible({ timeout: 15_000 })
  await expect(audit(page)).toHaveCount(0)
  await context.close()
})
