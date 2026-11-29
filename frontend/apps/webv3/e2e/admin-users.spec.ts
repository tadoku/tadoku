import type { Page } from '@playwright/test'
import { admin, api, branch, expect, reader, test, webv3 } from './logging-fixtures'

const adminHydrated = (page: Page) =>
  expect(page.locator('header [aria-haspopup="menu"]')).toBeAttached({ timeout: 15_000 })

const userRows = (page: Page) => page.getByRole('table', { name: /^Users/ }).getByRole('row').filter({ has: page.getByRole('rowheader') })

/** Searches the user list the way an administrator does, through the search form. */
async function search(page: Page, query: string) {
  await page.getByRole('searchbox', { name: 'Name or email' }).fill(query)
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page).toHaveURL(url => url.searchParams.get('q') === query)
}

async function openUsers(page: Page) {
  await page.goto('/admin/users')
  await adminHydrated(page)
  await expect(page.getByRole('heading', { level: 1, name: 'Users' })).toBeVisible()
}

test('an administrator lists, searches and pages through accounts', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email || !reader.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  await openUsers(page)
  await expect(page.getByRole('navigation', { name: 'Admin sections' }).getByRole('link', { name: 'Users', exact: true }))
    .toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('navigation', { name: 'Admin sections' }).getByRole('link', { name: 'Dashboard', exact: true }))
    .not.toHaveAttribute('aria-current')
  await expect(userRows(page)).toHaveCount(20)
  // The table scrolls sideways in its own region on a phone; the page itself does not.
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits 390px').toBe(true)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.getByRole('navigation', { name: 'User pages' }).getByRole('link', { name: 'Page 2', exact: true }).click()
  await expect(page).toHaveURL(url => url.searchParams.get('page') === '2')
  await expect(userRows(page).first()).toBeVisible()

  await search(page, reader.email!)
  await expect(userRows(page)).toHaveCount(1)
  await expect(userRows(page).first()).toContainText('Dev Reader')
  await expect(userRows(page).first().getByText('User', { exact: true })).toBeVisible()

  await search(page, `no-such-account-${Date.now()}`)
  await expect(page.getByText('No users match this search.')).toBeVisible()
  await page.getByRole('link', { name: 'Clear', exact: true }).click()
  await expect(page).toHaveURL(`${webv3}/admin/users`)
  await expect(page.getByRole('searchbox', { name: 'Name or email' })).toHaveValue('')
  await expect(userRows(page)).toHaveCount(20)

  // A page past the end, as after deleting the last account on the last page, moves to the last page there is.
  await page.goto('/admin/users?page=999')
  await expect(page).toHaveURL(url => url.searchParams.get('page') !== '999' && url.searchParams.has('page'))
  await expect(userRows(page).first()).toBeVisible()
})

test('an administrator’s own row offers no ban, and deleting it is disabled', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  await openUsers(page)
  await search(page, admin.email!)
  await expect(userRows(page).first().getByText('Admin', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: /^Actions for / }).click()
  await expect(page.getByRole('menuitem', { name: /ban user/i })).toHaveCount(0)
  await expect(page.getByRole('menuitem', { name: 'Delete account' })).toBeDisabled()
})

test('a ban needs a reason, suspends the account, and lifting it restores the site', async ({ adminContext, learner }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  // Prove the administrator's requests reach this branch's tenant before changing a role.
  expect((await adminContext.request.get(`${api}/authz/current-user/role`)).headers()['x-dev-selected']).toBe(branch)
  const page = await adminContext.newPage()
  await openUsers(page)
  await search(page, learner.email)

  await page.getByRole('button', { name: `Actions for ${learner.name}` }).click()
  await page.getByRole('menuitem', { name: 'Ban user' }).click()
  const dialog = page.getByRole('dialog', { name: 'Ban user' })
  await dialog.getByRole('button', { name: 'Ban user' }).click()
  await expect(dialog.getByText('Enter a reason.')).toBeVisible()
  await dialog.getByRole('textbox', { name: 'Reason' }).fill('Webv3 admin journey: ban a disposable account')
  await dialog.getByRole('button', { name: 'Ban user' }).click()
  await expect(dialog).toBeHidden()
  await expect(userRows(page).first().getByText('Banned', { exact: true })).toBeVisible()

  const learnerPage = await learner.context.newPage()
  await learnerPage.goto('/')
  await expect(learnerPage.getByRole('heading', { name: 'Your account is suspended' })).toBeVisible()

  await page.getByRole('button', { name: `Actions for ${learner.name}` }).click()
  await page.getByRole('menuitem', { name: 'Unban user' }).click()
  const unban = page.getByRole('dialog', { name: 'Unban user' })
  await unban.getByRole('textbox', { name: 'Reason' }).fill('Webv3 admin journey: lift the ban')
  await unban.getByRole('button', { name: 'Unban user' }).click()
  await expect(unban).toBeHidden()
  await expect(userRows(page).first().getByText('User', { exact: true })).toBeVisible()
  await page.reload()
  await expect(userRows(page).first().getByText('User', { exact: true })).toBeVisible()
  await learnerPage.reload()
  await expect(learnerPage.getByRole('heading', { name: 'Your account is suspended' })).toHaveCount(0)
})

test('deleting an account needs its email address and a reason, and files the deletion', async ({ adminContext, learner }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  expect((await adminContext.request.get(`${api}/authz/current-user/role`)).headers()['x-dev-selected']).toBe(branch)
  const page = await adminContext.newPage()
  await openUsers(page)
  await search(page, learner.email)

  await page.getByRole('button', { name: `Actions for ${learner.name}` }).click()
  await page.getByRole('menuitem', { name: 'Delete account' }).click()
  const dialog = page.getByRole('dialog', { name: 'Delete account' })
  const confirm = dialog.getByRole('button', { name: 'Delete account' })
  await dialog.getByRole('textbox', { name: 'Reason' }).fill('Webv3 admin journey: delete a disposable account')
  await dialog.getByRole('textbox', { name: /email address to confirm/ }).fill('someone-else@example.com')
  await expect(confirm).toBeDisabled()
  await dialog.getByRole('textbox', { name: /email address to confirm/ }).fill(` ${learner.email.toUpperCase()} `)
  await expect(confirm).toBeEnabled()
  await confirm.click()
  await expect(dialog.getByText('Deletion filed. The account is locked.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().click()

  // The worker deletes a filed account within seconds; the list stops showing it once it has.
  await expect.poll(async () => {
    await page.reload()
    return userRows(page).count()
  }, { timeout: 30_000 }).toBe(0)
})
