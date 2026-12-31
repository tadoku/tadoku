import { join } from 'node:path'
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { localAdmin } from './admin-language-helpers'
import { openModeration } from './admin-moderation-helpers'
import { createContest, register } from './contest-profile'
import { faultyWebv3, type Fault } from './fault-server'
import { accountId, admin, api, branch, expect, reader, test, webv3 } from './logging-fixtures'

const refused =
  'Nothing changed: this session no longer has admin access. Log in as an administrator in a new tab, return here and try again.'

const adminHydrated = (page: Page) =>
  expect(page.locator('header [aria-haspopup="menu"]')).toBeAttached({ timeout: 15_000 })

const pageInspector = (page: Page) => page.getByRole('complementary', { name: 'Publishing' })

async function proveBranch(context: BrowserContext) {
  // Writes go to this branch's tenant only.
  expect((await context.request.get(`${api}/authz/current-user/role`)).headers()['x-dev-selected']).toBe(branch)
}

/** Makes every write the page sends fail as an outage does, with no answer, until the returned function lifts it. */
async function outage(page: Page) {
  const writes = '**/_serverFn/**'
  await page.route(writes, route => route.request().method() === 'POST' ? route.abort() : route.continue())
  return () => page.unroute(writes)
}

/**
 * Ends the session behind the open page, as an expiry does, so Webv3's admin check refuses the next write while the
 * page still shows the admin. The returned function brings the session back.
 */
async function endSession(context: BrowserContext) {
  const cookies = await context.cookies()
  await context.clearCookies()
  return () => context.addCookies(cookies)
}

/** Whether the element is on screen with nothing, such as the sticky header, drawn over its middle. */
const uncovered = (element: Locator) => element.evaluate(node => {
  const { left, top, width, height } = node.getBoundingClientRect()
  return node.contains(document.elementFromPoint(left + width / 2, top + height / 2))
})

/**
 * Sends a write with `act` during an outage, then with the session ended, and checks that `alert` names each in view
 * and the page keeps what was entered, then sends it once more with both lifted. Screenshots go to the test's output.
 */
async function failTwiceThenRetry(page: Page, name: string, alert: Locator, unavailable: string, act: () => Promise<void>) {
  const recover = await outage(page)
  await act()
  await expect(alert).toHaveText(unavailable)
  await expect.poll(() => uncovered(alert), 'the message shows, even after typing scrolled the page').toBe(true)
  await page.screenshot({ path: test.info().outputPath(`${name}-outage.png`) })
  await recover()

  const restore = await endSession(page.context())
  await act()
  await expect(alert).toHaveText(refused)
  await page.screenshot({ path: test.info().outputPath(`${name}-refused.png`) })
  await restore()

  await act()
}

test('a page\'s save, publish and delete name an outage and a lost admin session apart, and each retry succeeds', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  test.setTimeout(120_000)
  await proveBranch(adminContext)
  const title = `Webv3 failing page ${Date.now().toString(36)}`
  const page = await adminContext.newPage()
  await page.goto('/admin/pages/tadoku/new')
  await adminHydrated(page)
  await page.getByRole('textbox', { name: 'Title', exact: true }).fill(title)
  const content = page.getByRole('textbox', { name: /^Content/ })
  await content.click()
  await page.keyboard.insertText('<p>Kept through failures</p>')

  await failTwiceThenRetry(page, 'page-save', page.getByRole('alert'), 'Couldn’t reach the API. Your changes are still here.', async () => {
    await pageInspector(page).getByRole('button', { name: 'Save draft' }).click()
  })
  await expect(page).toHaveURL(/\/admin\/pages\/tadoku\/[0-9a-f-]{36}$/)
  await expect(page.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(title)

  await failTwiceThenRetry(page, 'page-publish', page.getByRole('alert'), 'Couldn’t reach the API. Your changes are still here.', async () => {
    await pageInspector(page).getByRole('button', { name: 'Publish', exact: true }).click()
  })
  await expect(pageInspector(page).getByText('Published', { exact: true })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)

  await pageInspector(page).getByRole('button', { name: 'Delete page…' }).click()
  const dialog = page.getByRole('dialog', { name: `Delete “${title}”?` })
  await failTwiceThenRetry(page, 'page-delete', dialog.getByRole('alert'), 'The page couldn’t be deleted. Try again.', async () => {
    await dialog.getByRole('button', { name: 'Delete page', exact: true }).click()
  })
  await expect(page).toHaveURL(`${webv3}/admin/pages/tadoku`)
  await expect(page.getByRole('list', { name: 'Pages' }).getByRole('link', { name: new RegExp(`^${title}`) })).toHaveCount(0)
})

test('an announcement\'s save and delete name an outage and a lost admin session apart, and each retry succeeds', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  test.setTimeout(120_000)
  await proveBranch(adminContext)
  const title = `Webv3 failing announcement ${Date.now().toString(36)}`
  const field = (offset: number) => new Date(Date.now() + offset).toISOString().slice(0, 16)
  const page = await adminContext.newPage()
  await page.goto('/admin/announcements/tadoku/new')
  await adminHydrated(page)
  await page.getByRole('textbox', { name: 'Title', exact: true }).fill(title)
  // A window in the future, so members never see it while the test runs.
  await pageInspector(page).getByLabel('Starts at (UTC)').fill(field(30 * 86_400_000))
  await pageInspector(page).getByLabel('Ends at (UTC)').fill(field(31 * 86_400_000))
  const content = page.getByRole('textbox', { name: /^Content/ })
  await content.click()
  await page.keyboard.insertText('Kept through failures')

  await failTwiceThenRetry(page, 'announcement-save', page.getByRole('alert'), 'Couldn’t reach the API. Your changes are still here.', async () => {
    await pageInspector(page).getByRole('button', { name: 'Create announcement' }).click()
  })
  await expect(page).toHaveURL(/\/admin\/announcements\/tadoku\/[0-9a-f-]{36}$/)
  await expect(page.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(title)

  await pageInspector(page).getByRole('button', { name: 'Delete announcement…' }).click()
  const dialog = page.getByRole('dialog', { name: `Delete “${title}”?` })
  await failTwiceThenRetry(page, 'announcement-delete', dialog.getByRole('alert'), 'The announcement couldn’t be deleted. Try again.', async () => {
    await dialog.getByRole('button', { name: 'Delete announcement', exact: true }).click()
  })
  await expect(page).toHaveURL(`${webv3}/admin/announcements/tadoku`)
  await expect(page.getByRole('list', { name: 'Announcements' }).getByRole('link', { name: new RegExp(`^${title}`) })).toHaveCount(0)
})

test('a ban, a rename and an account deletion name an outage and a lost admin session apart, and each retry succeeds', async ({ adminContext, learner }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  test.setTimeout(120_000)
  await proveBranch(adminContext)
  const page = await adminContext.newPage()
  await page.goto('/admin/users')
  await adminHydrated(page)
  await page.getByRole('searchbox', { name: 'Name or email' }).fill(learner.email)
  await page.getByRole('searchbox', { name: 'Name or email' }).press('Enter')
  await page.getByRole('list', { name: `Users matching “${learner.email}”` }).getByRole('link', { name: new RegExp(`^${learner.name}`) }).click()
  await expect(page.getByRole('heading', { level: 1, name: learner.name })).toBeVisible()

  const account = page.getByRole('complementary', { name: 'Account' })
  await account.getByRole('region', { name: 'Access' }).getByRole('button', { name: 'Ban…' }).click()
  const ban = page.getByRole('dialog', { name: /^Ban / })
  await ban.getByRole('textbox', { name: 'Reason' }).fill('Webv3 write failures: ban a disposable account')
  await failTwiceThenRetry(page, 'ban', ban.getByRole('alert'), 'Couldn’t confirm the access change. Reload to check before trying again.', async () => {
    await ban.getByRole('button', { name: 'Ban user' }).click()
  })
  await expect(ban).toBeHidden()
  await expect(account.getByRole('region', { name: 'Access' }).getByText('Banned', { exact: true })).toBeVisible()

  await account.getByRole('region', { name: 'Display name' }).getByRole('button', { name: 'Rename…' }).click()
  const rename = page.getByRole('dialog', { name: /^Rename / })
  const renamed = `Retried ${learner.name.slice(-8)}`
  await rename.getByRole('textbox', { name: 'New display name' }).fill(renamed)
  await failTwiceThenRetry(page, 'rename', rename.getByRole('alert'), 'The API didn’t confirm the rename, so it may or may not be saved. Reload to check the name before trying again.', async () => {
    await rename.getByRole('button', { name: 'Rename', exact: true }).click()
  })
  await expect(rename).toBeHidden()
  await expect(page.getByRole('heading', { level: 1, name: renamed })).toBeVisible()

  await account.getByRole('button', { name: 'Delete account…' }).click()
  const deletion = page.getByRole('dialog', { name: /account\?$/ })
  await deletion.getByRole('textbox', { name: 'Reason' }).fill('Webv3 write failures: delete a disposable account')
  await deletion.getByRole('textbox', { name: /to confirm$/ }).fill(learner.email)
  const unconfirmed = 'Couldn’t confirm the deletion was filed. Trying again is safe.'
  await failTwiceThenRetry(page, 'deletion', deletion.getByRole('alert'), unconfirmed, async () => {
    await deletion.getByRole('button', { name: 'Delete account', exact: true }).click()
  })
  await expect(account.getByText('Deletion filed. The account is locked.')).toBeVisible()
})

test('a ban the API refuses for a filed deletion says so, and one it refuses for an ended session reads as a lost admin session', async ({ adminContext, learner }, testInfo) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  test.setTimeout(240_000)
  await proveBranch(adminContext)
  // The worker deletes a filed account within seconds, so a local Webv3 gets the API's answer for one in its place.
  // The page is served over plain HTTP, so its writes come from an `http:` origin.
  const server = await faultyWebv3(join(testInfo.project.testDir, '..'), api!, { TADOKU_WEB_URL: 'http://localhost' })
  try {
    // Browsers keep a Secure cookie from plain-HTTP `localhost` as they would over HTTPS, but not from an IP address.
    const origin = server.url.replace('127.0.0.1', 'localhost')
    await adminContext.addCookies((await adminContext.cookies()).filter(cookie => cookie.name.startsWith('tadoku_session'))
      .map(({ name, value }) => ({ name, value, url: origin })))
    const page = await adminContext.newPage()
    await page.goto(`${origin}/admin/users/${learner.id}`)
    await adminHydrated(page)
    await page.getByRole('complementary', { name: 'Account' }).getByRole('button', { name: 'Ban…' }).click()
    const ban = page.getByRole('dialog', { name: /^Ban / })
    await ban.getByRole('textbox', { name: 'Reason' }).fill('Webv3 write failures: ban an account being deleted')
    const refusal: Fault & { kind: 'status' } = { path: /^\/authz\/users\/[^/]+\/role$/, kind: 'status', status: 409 }
    server.faults.push(refusal)
    await ban.getByRole('button', { name: 'Ban user' }).click()
    await expect(ban.getByRole('alert')).toHaveText('This account’s deletion is filed, so its access can’t change. Nothing changed.')
    // A session can end after Webv3's own admin check passes.
    refusal.status = 401
    await ban.getByRole('button', { name: 'Ban user' }).click()
    await expect(ban.getByRole('alert')).toHaveText(refused)
  } finally {
    await server.close()
  }
})

test('a blocked registration save ends editing without prompting another review', async ({ adminContext, readerContext }, testInfo) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  test.setTimeout(240_000)
  const contest = await createContest(adminContext)
  await register(readerContext, contest.id)
  const server = await faultyWebv3(join(testInfo.project.testDir, '..'), api!, { TADOKU_WEB_URL: 'http://localhost' })
  try {
    const { page } = await localAdmin(server, adminContext, '/admin')
    const picker = await openModeration(page, adminContext, contest.id)
    await picker.selectOption(contest.id)
    await page.getByRole('list', { name: 'Participants' }).getByRole('link', { name: new RegExp(reader.name) }).click()
    await page.getByRole('button', { name: 'Update registration' }).click()
    const languages = page.getByRole('combobox', { name: 'Languages' })
    await languages.fill('Spanish')
    await page.getByRole('option', { name: 'Spanish', exact: true }).click()
    const save = page.getByRole('button', { name: 'Save changes' })
    await expect(save).toHaveAccessibleDescription('No logs will be withdrawn.')

    // Return the lock refusal on save without filing a deletion for the reader.
    server.faults.push({
      path: new RegExp(`^/immersion/admin/contests/${contest.id}/moderation/participants/${await accountId(readerContext)}/registration$`),
      kind: 'json', status: 409, body: { error: 'account_deletion_in_progress' },
    })
    await save.click()
    await expect(page.getByRole('alert')).toHaveText('This registration can’t be changed. Nothing was saved.')
    await expect(save).toBeDisabled()
    await expect(languages).toBeDisabled()
    await expect(page.getByText('No logs will be withdrawn.')).toHaveCount(0)
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByText(/0 logs · Japanese$/)).toBeVisible()
  } finally {
    await server.close()
  }
})
