import type { Page } from '@playwright/test'
import { expectDeletedUserReadOnly } from './admin-deleted-user'
import { accountId, admin, api, branch, expect, reader, test, webv3 } from './logging-fixtures'

const adminHydrated = (page: Page) =>
  expect(page.locator('header [aria-haspopup="menu"]')).toBeAttached({ timeout: 15_000 })

const userRows = (page: Page) => page.getByRole('list', { name: /^Users/ }).getByRole('listitem')
const account = (page: Page) => page.getByRole('complementary', { name: 'Account' })
const access = (page: Page) => account(page).getByRole('region', { name: 'Access' })
const tab = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'User sections' }).getByRole('link', { name, exact: true })
const audit = (page: Page) => page.getByRole('region', { name: 'Audit log' })
const auditFilters = (page: Page) => page.getByRole('navigation', { name: 'Audit log filters' })
const auditFilter = (page: Page, name: string) => auditFilters(page).getByRole('link', { name: new RegExp(`^${name} · \\d+$`) })
const auditEntries = (page: Page) => audit(page).getByRole('list', { name: 'Audit events' }).getByRole('listitem')

/** Finds Dev Reader's ID through the list's search, as an administrator would. */
async function readerId(page: Page) {
  await page.goto(`/admin/users?q=${encodeURIComponent(reader.email!)}`)
  await adminHydrated(page)
  const link = page.getByRole('list', { name: /^Users/ }).getByRole('link', { name: /^Dev Reader/ })
  return new URL((await link.getAttribute('href'))!, webv3).pathname.split('/').pop()!
}

// The ban journey continues on its own account rather than spend another of the release gate's ten registrations.
test('a ban needs a reason, lifting it restores the site and the Audit log tab lists both, a rename shows everywhere and is audited, then deleting the account refuses another address, needs a reason and files it, and the deleted account opens read-only without the old names', async ({ adminContext, learner }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  test.setTimeout(120_000)
  // Prove the administrator's requests reach this branch's tenant before changing a role.
  expect((await adminContext.request.get(`${api}/authz/current-user/role`)).headers()['x-dev-selected']).toBe(branch)
  const page = await adminContext.newPage()
  await page.goto(`/admin/users/${learner.id}?q=${encodeURIComponent(learner.email)}`)
  await adminHydrated(page)
  await expect(page.getByRole('heading', { level: 1, name: learner.name })).toBeVisible()

  // The new account has no logs yet: its Logs tab says so, beside the same inspector.
  await tab(page, 'Logs').click()
  await expect(page.getByRole('region', { name: 'Logs' }).getByRole('heading', { level: 3, name: 'No logs yet.' })).toBeVisible()
  // Nor contests under either filter.
  await tab(page, 'Contests').click()
  const contests = page.getByRole('region', { name: 'Contests' })
  await expect(contests.getByRole('heading', { level: 3, name: 'Hasn’t joined a contest.' })).toBeVisible()
  await contests.getByRole('link', { name: 'Organizing · 0' }).click()
  await expect(contests.getByRole('heading', { level: 3, name: 'Doesn’t organize any contests.' })).toBeVisible()
  await expect(contests.getByText('Contests this user creates appear here, including private ones.')).toBeVisible()
  // Nor any audit events, whichever filter is open.
  await tab(page, 'Audit log').click()
  await expect(auditFilters(page).getByRole('link')).toHaveText(['All · 0', 'Bans · 0', 'Deletion · 0'])
  await expect(audit(page).getByRole('heading', { level: 3, name: 'Nothing here yet.' })).toBeVisible()
  await auditFilters(page).getByRole('link', { name: 'Bans · 0' }).click()
  await expect(audit(page).getByRole('heading', { level: 3, name: 'No bans or unbans.' })).toBeVisible()
  await tab(page, 'Contests').click()

  await access(page).getByRole('button', { name: 'Ban…' }).click()
  const ban = page.getByRole('dialog', { name: `Ban ${learner.name}?` })
  await expect(ban.getByText('They are signed out and can’t use Tadoku until the ban is lifted.')).toBeVisible()
  await expect(ban.getByText('Kept in the audit log.')).toBeVisible()
  await ban.getByRole('button', { name: 'Ban user' }).click()
  await expect(ban.getByText('Enter a reason.')).toBeVisible()
  await ban.getByRole('textbox', { name: 'Reason' }).fill('Webv3 admin journey: ban a disposable account')
  await ban.getByRole('button', { name: 'Ban user' }).click()
  await expect(ban).toBeHidden()
  await expect(access(page).getByText('Banned', { exact: true })).toBeVisible()
  await expect(userRows(page).first().getByText('Banned', { exact: true })).toBeVisible()

  const learnerPage = await learner.context.newPage()
  await learnerPage.goto('/')
  await expect(learnerPage.getByRole('heading', { name: 'Your account is suspended' })).toBeVisible()

  // The Audit log tab, read before the ban, lists it without a reload.
  const adminId = await accountId(adminContext)
  await tab(page, 'Audit log').click()
  await expect(auditFilters(page).getByRole('link')).toHaveText(['All · 1', 'Bans · 1', 'Deletion · 0'])
  await expect(auditEntries(page)).toHaveCount(1)

  // Lifting the ban from the inspector beside the open tab adds it above the ban.
  await access(page).getByRole('button', { name: 'Unban…' }).click()
  const unban = page.getByRole('dialog', { name: `Unban ${learner.name}?` })
  await unban.getByRole('textbox', { name: 'Reason' }).fill('Webv3 admin journey: lift the ban')
  await unban.getByRole('button', { name: 'Unban user' }).click()
  await expect(unban).toBeHidden()
  await expect(access(page).getByText('Active', { exact: true })).toBeVisible()
  await expect(userRows(page).first().getByText('Banned', { exact: true })).toHaveCount(0)
  await expect(auditFilters(page).getByRole('link')).toHaveText(['All · 2', 'Bans · 2', 'Deletion · 0'])
  // Each by Dev Admin at its UTC minute, with its reason quoted, and the same after a reload.
  for (const reload of [false, true]) {
    if (reload) await page.reload()
    await expect(auditEntries(page)).toHaveCount(2)
    for (const [index, [what, reason]] of [['Unbanned', 'lift the ban'], ['Banned', 'ban a disposable account']].entries()) {
      const entry = auditEntries(page).nth(index)
      await expect(entry.getByText(what, { exact: true })).toBeVisible()
      await expect(entry.getByText(/^by Dev Admin · \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC$/)).toBeVisible()
      // The link keeps the list's search, as every record link does.
      await expect(entry.getByRole('link', { name: 'Dev Admin' })).toHaveAttribute('href', new RegExp(`^/admin/users/${adminId}\\?q=`))
      await expect(entry.locator('blockquote')).toHaveText(`Webv3 admin journey: ${reason}`)
    }
  }
  await expect(access(page).getByRole('button', { name: 'Ban…' })).toBeVisible()
  // On a phone the entries fit the screen.
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(auditEntries(page).first()).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the tab fits 390px').toBe(true)
  await page.setViewportSize({ width: 1280, height: 720 })
  await learnerPage.reload()
  await expect(learnerPage.getByRole('heading', { name: 'Your account is suspended' })).toHaveCount(0)
  await auditFilters(page).getByRole('link', { name: 'Deletion · 0' }).click()
  await expect(audit(page).getByRole('heading', { level: 3, name: 'No deletion requests.' })).toBeVisible()

  // Dev Admin's own log names the account it acted on and links to it.
  await page.goto(`/admin/users/${adminId}/audit?filter=bans`)
  await adminHydrated(page)
  await expect(auditEntries(page).filter({ hasText: `Unbanned ${learner.name}` }).getByRole('link', { name: learner.name }))
    .toHaveAttribute('href', `/admin/users/${learner.id}`)

  // Ten more bans and lifts make two pages, whose second survives a reload and whose end leads back to the first.
  for (let index = 0; index < 20; index++) {
    const role = index % 2 ? 'user' : 'banned'
    const response = await adminContext.request.put(`${api}/authz/users/${learner.id}/role`, { data: { role, reason: `Webv3 audit page ${index}` } })
    expect(response.ok(), await response.text()).toBe(true)
  }
  const auditPath = `/admin/users/${learner.id}/audit`
  await page.goto(`${auditPath}?filter=bans`)
  await adminHydrated(page)
  await expect(auditEntries(page)).toHaveCount(20)
  await expect(audit(page).getByText('1–20 of 22 events')).toBeVisible()
  await audit(page).getByRole('link', { name: 'Next page' }).click()
  await expect(page).toHaveURL(url => url.pathname === auditPath && url.search === '?filter=bans&tabPage=2')
  await page.reload()
  await adminHydrated(page)
  await expect(auditEntries(page)).toHaveCount(2)
  await expect(audit(page).getByText('21–22 of 22 events')).toBeVisible()
  await expect(auditFilters(page).getByRole('link', { name: 'Bans · 22' })).toHaveAttribute('aria-current', 'page')
  await page.goto(`${auditPath}?filter=bans&tabPage=3`)
  await adminHydrated(page)
  await expect(audit(page).getByRole('heading', { level: 3, name: 'This page is past the end of the audit log' })).toBeVisible()
  await expect(audit(page).getByText('This filter has 22 events.')).toBeVisible()
  await expect(auditFilters(page).getByRole('link')).toHaveText(['All · 22', 'Bans · 22', 'Deletion · 0'])
  await audit(page).getByRole('link', { name: 'Back to first page' }).click()
  await expect(page).toHaveURL(url => url.pathname === auditPath && url.search === '?filter=bans')
  await expect(auditEntries(page)).toHaveCount(20)
  // A later page of an empty filter is past the end too.
  await page.goto(`${auditPath}?filter=deletion&tabPage=2`)
  await adminHydrated(page)
  await expect(audit(page).getByText('This filter has 0 events.')).toBeVisible()
  await audit(page).getByRole('link', { name: 'Back to first page' }).click()
  await expect(page).toHaveURL(url => url.pathname === auditPath && url.search === '?filter=deletion')
  await expect(audit(page).getByRole('heading', { level: 3, name: 'No deletion requests.' })).toBeVisible()

  // An administrator replaces the name from the inspector, with the rules of a chosen name and an optional reason.
  const renamed = `Renamed ${learner.name.slice(-8)}`
  const nameRow = account(page).getByRole('region', { name: 'Display name' })
  await expect(nameRow).toContainText(learner.name)
  await nameRow.getByRole('button', { name: 'Rename…' }).click()
  const rename = page.getByRole('dialog', { name: `Rename ${learner.name}?` })
  const newName = rename.getByRole('textbox', { name: 'New display name' })
  await expect(newName).toHaveValue(learner.name)
  await newName.fill(' x ')
  await rename.getByRole('button', { name: 'Rename', exact: true }).click()
  await expect(rename.getByText('Use 2 to 32 characters, not counting spaces at either end.')).toBeVisible()
  await newName.fill(renamed)
  await rename.getByRole('textbox', { name: 'Reason' }).fill('Webv3 admin journey: replace an inappropriate name')
  await rename.getByRole('button', { name: 'Rename', exact: true }).click()
  await expect(rename).toBeHidden()
  // The page and the open Audit log show it without a reload.
  await expect(page.getByRole('heading', { level: 1, name: renamed })).toBeVisible()
  await expect(nameRow).toContainText(renamed)
  await auditFilters(page).getByRole('link', { name: /^All · \d+$/ }).click()
  const renameEntry = auditEntries(page).first()
  await expect(renameEntry.getByText('Display name changed', { exact: true })).toBeVisible()
  await expect(renameEntry.getByText(`From ${learner.name} to ${renamed}`)).toBeVisible()
  await expect(renameEntry.getByText(/^by Dev Admin · \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC$/)).toBeVisible()
  await expect(renameEntry.locator('blockquote')).toHaveText('Webv3 admin journey: replace an inappropriate name')
  // The learner's public profile shows the new name to everyone; its read may be cached for a few seconds.
  const profilePage = await learner.context.newPage()
  await expect.poll(async () => {
    await profilePage.goto(`/profile/${learner.id}/statistics`)
    return profilePage.getByRole('heading', { level: 1 }).textContent()
  }, { timeout: 30_000 }).toBe(renamed)
  await profilePage.close()

  // One account for both: the release gate registers at most ten per 15 minutes, and the lifted ban leaves it as new.
  await adminHydrated(page)
  await account(page).getByRole('button', { name: 'Delete account…' }).click()
  const deletion = page.getByRole('dialog', { name: `Delete ${renamed}’s account?` })
  const confirm = deletion.getByRole('button', { name: 'Delete account', exact: true })
  const email = deletion.getByRole('textbox', { name: `Type ${learner.email} to confirm` })
  await deletion.getByRole('textbox', { name: 'Reason' }).fill('Webv3 admin journey: delete a disposable account')
  await email.fill('someone-else@example.com')
  await email.blur()
  await expect(deletion.getByText('This does not match the account’s email address.')).toBeVisible()
  await expect(confirm).toBeDisabled()
  await email.fill(` ${learner.email.toUpperCase()} `)
  await expect(confirm).toBeEnabled()
  await confirm.click()
  await expect(deletion).toBeHidden()
  await expect(account(page).getByText('Deletion filed. The account is locked.')).toBeVisible()

  // The worker deletes a filed account within seconds; the list stops showing it once it has.
  await expect.poll(async () => {
    await page.goto(`/admin/users?q=${encodeURIComponent(learner.email)}`)
    await expect(page.getByRole('heading', { level: 1, name: 'Users' })).toBeVisible()
    return page.getByText('No users match this search.').isVisible()
  }, { timeout: 30_000 }).toBe(true)
  await expectDeletedUserReadOnly(page, adminContext, learner.id, 'Webv3 admin journey: delete a disposable account')
  // The rename stays audited, but neither name outlives the account.
  await page.goto(`${auditPath}`)
  await adminHydrated(page)
  await expect(auditEntries(page).filter({ hasText: 'Display name changed' })).toHaveCount(1)
  await expect(audit(page).getByText(renamed)).toHaveCount(0)
  await expect(audit(page).getByText(learner.name)).toHaveCount(0)
})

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
  await tab(page, 'Audit log').click()
  await expect(audit(page).getByRole('status').filter({ hasText: 'Loading the audit log' })).toBeAttached()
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
    .or(audit(page).getByRole('heading', { level: 3, name: 'Nothing here yet.' }))).toBeVisible()

  // Another filter shows loading rows under its pill, not All's events or empty state, until its own read answers.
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
  await expect(audit(page).getByRole('heading', { level: 3, name: 'Nothing here yet.' })).toHaveCount(0)
  releaseBans()
  await expect(loading).toHaveCount(0)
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
  await page.goto(`/admin/users/${id}`)
  await adminHydrated(page)

  // The first read fails, so the tab offers Try again; by then Dev Reader is signed in instead.
  const auditRead = (url: URL) => url.pathname.includes('/_serverFn/') && decodeURIComponent(url.search).includes('category')
  await page.route(auditRead, route => route.fulfill({ status: 500, body: 'outage' }))
  await tab(page, 'Audit log').click()
  const alert = audit(page).getByRole('alert')
  await expect(alert).toContainText('Couldn’t load this user’s audit log.')
  await page.unroute(auditRead)
  await context.addCookies(readerCookies)

  await alert.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible({ timeout: 15_000 })
  await expect(audit(page)).toHaveCount(0)
  await context.close()
})
