import type { Page } from '@playwright/test'
import { admin, api, branch, expect, reader, test, webv3 } from './logging-fixtures'

const adminHydrated = (page: Page) =>
  expect(page.locator('header [aria-haspopup="menu"]')).toBeAttached({ timeout: 15_000 })

const userRows = (page: Page) => page.getByRole('list', { name: /^Users/ }).getByRole('listitem')
const userLink = (page: Page, name: string) => userRows(page).getByRole('link', { name: new RegExp(`^${name}`) })
const adminSections = (page: Page) => page.getByRole('navigation', { name: 'Admin sections' })
const account = (page: Page) => page.getByRole('complementary', { name: 'Account' })
const access = (page: Page) => account(page).getByRole('region', { name: 'Access' })

/** Searches the user list the way an administrator does: types into the search field and presses Enter. */
async function search(page: Page, query: string) {
  await page.getByRole('searchbox', { name: 'Name or email' }).fill(query)
  await page.getByRole('searchbox', { name: 'Name or email' }).press('Enter')
  await expect(page).toHaveURL(url => url.searchParams.get('q') === query)
  // The address changes a moment before the list does, and the old list's links don't carry the search.
  await expect(page.getByRole('list', { name: `Users matching “${query}”` }).or(page.getByText('No users match this search.')))
    .toBeVisible()
}

async function openUsers(page: Page) {
  await page.goto('/admin/users')
  await adminHydrated(page)
  await expect(page.getByRole('heading', { level: 1, name: 'Users' })).toBeVisible()
}

/** Opens the user `name` from a search for `query`, and returns their ID from the address. */
async function openUser(page: Page, query: string, name: string) {
  await search(page, query)
  await userLink(page, name).click()
  await expect(page).toHaveURL(url => /^\/admin\/users\/[0-9a-f-]{36}$/.test(url.pathname) && url.searchParams.get('q') === query)
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
  return new URL(page.url()).pathname.split('/').pop()!
}

test('an administrator lists, searches and pages through accounts', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email || !reader.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  await openUsers(page)
  await expect(adminSections(page).getByRole('link', { name: 'Users', exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(adminSections(page).getByRole('link', { name: 'Dashboard', exact: true })).not.toHaveAttribute('aria-current')
  await expect(userRows(page)).toHaveCount(20)
  await expect(page.getByRole('heading', { name: 'Select a user' })).toBeVisible()
  // The list column pages on one line: Previous and Next as named icons around the current page.
  const pager = page.getByRole('navigation', { name: 'User pages' })
  await expect(pager.getByText(/^Page 1 of \d+$/)).toBeVisible()
  expect((await pager.boundingBox())!.height, 'the pager stays on one line').toBeLessThan(60)
  await pager.getByRole('link', { name: 'Next page' }).click()
  await expect(page).toHaveURL(url => url.searchParams.get('page') === '2')
  await expect(pager.getByText(/^Page 2 of \d+$/)).toBeVisible()
  await expect(userRows(page).first()).toBeVisible()
  await pager.getByRole('link', { name: 'Previous page' }).click()
  await expect(page).toHaveURL(url => url.searchParams.get('page') === '1')

  await search(page, reader.email!)
  await expect(userRows(page)).toHaveCount(1)
  await expect(userRows(page).first()).toContainText('Dev Reader')
  await expect(userRows(page).first()).toContainText(reader.email!)

  await search(page, `no-such-account-${Date.now()}`)
  await expect(page.getByText('No users match this search.')).toBeVisible()
  await page.getByRole('button', { name: 'Clear search' }).click()
  await expect(page).toHaveURL(`${webv3}/admin/users`)
  await expect(page.getByRole('searchbox', { name: 'Name or email' })).toHaveValue('')
  await expect(page.getByRole('searchbox', { name: 'Name or email' }), 'focus stays in the search').toBeFocused()
  await expect(page.getByRole('button', { name: 'Clear search' })).toHaveCount(0)
  await expect(userRows(page)).toHaveCount(20)

  // A page past the end, as after deleting the last account on the last page, moves to the last page there is.
  await page.goto('/admin/users?page=999')
  await expect(page).toHaveURL(url => url.searchParams.get('page') !== '999' && url.searchParams.has('page'))
  await expect(userRows(page).first()).toBeVisible()
})

test('the admin sections start on the icon rail, and expanding them lasts across sections without moving the frame', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email || !reader.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1440, height: 900 })
  await openUsers(page)
  const width = async () => (await adminSections(page).boundingBox())!.width
  const mainX = async () => (await page.locator('main').boundingBox())!.x
  await expect(adminSections(page).getByRole('button', { name: 'Expand sidebar' })).toHaveAttribute('aria-expanded', 'false')
  expect(await width()).toBeLessThan(100)

  // The search is one field, and an active search leaves it the list column's width.
  await search(page, reader.email!)
  const list = (await page.getByRole('region', { name: 'Users', exact: true }).boundingBox())!
  expect((await page.getByRole('searchbox', { name: 'Name or email' }).boundingBox())!.width).toBeGreaterThan(list.width - 64)

  await adminSections(page).getByRole('button', { name: 'Expand sidebar' }).click()
  await expect.poll(width, { message: 'the sidebar opens' }).toBeGreaterThan(200)
  const expandedX = await mainX()
  await adminSections(page).getByRole('link', { name: 'Posts', exact: true }).click()
  await expect(page).toHaveURL(url => url.pathname.startsWith('/admin/posts/'))
  await expect(adminSections(page).getByRole('button', { name: 'Collapse sidebar' })).toHaveAttribute('aria-expanded', 'true')
  expect(await mainX(), 'another section keeps the frame where it was').toBe(expandedX)
  expect((await adminContext.cookies(webv3!)).find(cookie => cookie.name === 'admin_sidebar')?.value).toBe('expanded')

  await adminSections(page).getByRole('button', { name: 'Collapse sidebar' }).click()
  await expect.poll(width, { message: 'the sidebar closes again' }).toBeLessThan(100)
  expect((await adminContext.cookies(webv3!)).find(cookie => cookie.name === 'admin_sidebar')?.value).toBe('collapsed')
})

test('opening a user keeps the list, its search and page, and shows their profile', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email || !reader.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1440, height: 900 })
  await openUsers(page)
  const id = await openUser(page, reader.email!, 'Dev Reader')

  await expect(userLink(page, 'Dev Reader')).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('heading', { level: 2, name: 'Users' })).toBeVisible()
  const profile = page.getByRole('region', { name: 'Profile' })
  await expect(profile.getByText(reader.email!, { exact: true })).toBeVisible()
  await expect(profile.getByText(id, { exact: true })).toBeVisible()
  await expect(profile.getByText('User', { exact: true })).toBeVisible()
  // The inspector sits beside the profile on a wide screen.
  const [main, inspector] = [await profile.boundingBox(), await access(page).boundingBox()]
  expect(inspector!.x).toBeGreaterThan(main!.x + main!.width - 1)
  await expect(page.getByRole('main').locator('header', { has: page.getByRole('heading', { level: 1 }) }).getByText('User', { exact: true }))
    .toBeVisible()
  // Ban sits on the Access row's label line; the deletion is the inspector's foot, its label lined up with the rows.
  await expect(access(page).getByText('Active', { exact: true })).toBeVisible()
  await expect(account(page).getByRole('button')).toHaveText(['Ban…', 'Delete account…'])
  const [heading, remove] = [await access(page).getByRole('heading').boundingBox(), await account(page).getByRole('button', { name: 'Delete account…' }).boundingBox()]
  expect(remove!.y, 'the deletion sits below the rows').toBeGreaterThan(heading!.y + heading!.height)
  await expect(page.getByRole('navigation', { name: 'User sections' }).getByRole('link', { name: 'Profile' }))
    .toHaveAttribute('aria-current', 'page')

  // A page of the list stays selected while a user is open.
  await page.goto('/admin/users?page=2')
  await userRows(page).first().getByRole('link').click()
  await expect(page).toHaveURL(url => url.pathname.startsWith('/admin/users/') && url.searchParams.get('page') === '2')

  await page.goto('/admin/users/00000000-0000-4000-8000-00000000dead')
  await expect(page.getByRole('heading', { level: 1, name: 'User not found' })).toBeVisible()
})

test('an administrator’s own account offers no ban and no deletion', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  await openUsers(page)
  await openUser(page, admin.email!, 'Dev Admin')
  await expect(page.getByRole('main').getByText('Admin', { exact: true }).first()).toBeVisible()
  await expect(access(page).getByText('Administrator', { exact: true })).toBeVisible()
  await expect(account(page).getByRole('button')).toHaveCount(0)
})

test('a ban needs a reason and lifting it restores the site, then deleting the account refuses another address, needs a reason and files it', async ({ adminContext, learner }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  // Prove the administrator's requests reach this branch's tenant before changing a role.
  expect((await adminContext.request.get(`${api}/authz/current-user/role`)).headers()['x-dev-selected']).toBe(branch)
  const page = await adminContext.newPage()
  await openUsers(page)
  await openUser(page, learner.email, learner.name)

  // The new account has no logs yet: its Logs tab says so, beside the same inspector.
  const userTabs = page.getByRole('navigation', { name: 'User sections' })
  await userTabs.getByRole('link', { name: 'Logs', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Logs' }).getByRole('heading', { level: 3, name: 'No logs yet.' })).toBeVisible()
  // Nor contests under either filter.
  await userTabs.getByRole('link', { name: 'Contests', exact: true }).click()
  const contests = page.getByRole('region', { name: 'Contests' })
  await expect(contests.getByRole('heading', { level: 3, name: 'Hasn’t joined a contest.' })).toBeVisible()
  await contests.getByRole('link', { name: 'Organizing · 0' }).click()
  await expect(contests.getByRole('heading', { level: 3, name: 'Doesn’t organize any contests.' })).toBeVisible()
  await expect(contests.getByText('Contests this user creates appear here, including private ones.')).toBeVisible()
  await userTabs.getByRole('link', { name: 'Profile', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Profile' })).toBeVisible()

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
  await expect(page.getByRole('region', { name: 'Profile' }).getByText('Banned', { exact: true })).toBeVisible()

  const learnerPage = await learner.context.newPage()
  await learnerPage.goto('/')
  await expect(learnerPage.getByRole('heading', { name: 'Your account is suspended' })).toBeVisible()

  await access(page).getByRole('button', { name: 'Unban…' }).click()
  const unban = page.getByRole('dialog', { name: `Unban ${learner.name}?` })
  await unban.getByRole('textbox', { name: 'Reason' }).fill('Webv3 admin journey: lift the ban')
  await unban.getByRole('button', { name: 'Unban user' }).click()
  await expect(unban).toBeHidden()
  await expect(access(page).getByText('Active', { exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Profile' }).getByText('User', { exact: true })).toBeVisible()
  await expect(userRows(page).first().getByText('Banned', { exact: true })).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('region', { name: 'Profile' }).getByText('User', { exact: true })).toBeVisible()
  await expect(access(page).getByRole('button', { name: 'Ban…' })).toBeVisible()
  await learnerPage.reload()
  await expect(learnerPage.getByRole('heading', { name: 'Your account is suspended' })).toHaveCount(0)

  // One account for both: the release gate registers at most ten per 15 minutes, and the lifted ban leaves it as new.
  await adminHydrated(page)
  await account(page).getByRole('button', { name: 'Delete account…' }).click()
  const deletion = page.getByRole('dialog', { name: `Delete ${learner.name}’s account?` })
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
})

test('on a phone the list and a user are separate pages, with a way back', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email || !reader.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 390, height: 844 })
  await openUsers(page)
  await expect(page.getByRole('heading', { name: 'Select a user' })).toBeHidden()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the list fits 390px').toBe(true)

  await openUser(page, reader.email!, 'Dev Reader')
  await expect(userRows(page)).toBeHidden()
  await expect(access(page).getByRole('button', { name: 'Ban…' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the user fits 390px').toBe(true)

  await page.getByRole('link', { name: 'Users', exact: true }).filter({ visible: true }).first().click()
  await expect(page).toHaveURL(url => url.pathname === '/admin/users' && url.searchParams.get('q') === reader.email)
  await expect(userRows(page)).toHaveCount(1)
  await expect(page.getByRole('heading', { level: 1, name: 'Users' })).toBeVisible()
})
