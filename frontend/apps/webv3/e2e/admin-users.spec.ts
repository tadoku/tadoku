import type { Page } from '@playwright/test'
import { admin, api, branch, expect, reader, test, webv3 } from './logging-fixtures'

const adminHydrated = (page: Page) =>
  expect(page.locator('header [aria-haspopup="menu"]')).toBeAttached({ timeout: 15_000 })

const userRows = (page: Page) => page.getByRole('list', { name: /^Users/ }).getByRole('listitem')
const userLink = (page: Page, name: string) => userRows(page).getByRole('link', { name: new RegExp(`^${name}`) })
const adminSections = (page: Page) => page.getByRole('navigation', { name: 'Admin sections' })
const access = (page: Page) => page.getByRole('region', { name: 'Access' })
const dangerZone = (page: Page) => page.getByRole('region', { name: 'Danger zone' })

/** Searches the user list the way an administrator does, through the search form. */
async function search(page: Page, query: string) {
  await page.getByRole('searchbox', { name: 'Name or email' }).fill(query)
  await page.getByRole('button', { name: 'Search', exact: true }).click()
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
  await page.getByRole('navigation', { name: 'User pages' }).getByRole('link', { name: 'Page 2', exact: true }).click()
  await expect(page).toHaveURL(url => url.searchParams.get('page') === '2')
  await expect(userRows(page).first()).toBeVisible()

  await search(page, reader.email!)
  await expect(userRows(page)).toHaveCount(1)
  await expect(userRows(page).first()).toContainText('Dev Reader')
  await expect(userRows(page).first()).toContainText(reader.email!)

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

test('the users pages keep the admin sections on the icon rail without changing the stored choice', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email, 'Set development fixture credentials')
  await adminContext.addCookies([{ name: 'admin_sidebar', value: 'expanded', url: webv3! }])
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1440, height: 900 })
  await openUsers(page)
  // The rail has no control to expand it here, and its section names show as tooltips.
  await expect(adminSections(page).getByRole('button', { name: /(Expand|Collapse) sidebar/ })).toHaveCount(0)
  expect((await adminSections(page).boundingBox())!.width).toBeLessThan(100)

  await adminSections(page).getByRole('link', { name: 'Dashboard', exact: true }).click()
  await expect(page).toHaveURL(`${webv3}/admin`)
  await expect(adminSections(page).getByRole('button', { name: 'Collapse sidebar' })).toHaveAttribute('aria-expanded', 'true')
  const stored = (await adminContext.cookies(webv3!)).find(cookie => cookie.name === 'admin_sidebar')
  expect(stored?.value).toBe('expanded')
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
  await expect(access(page).getByRole('button', { name: 'Ban user' })).toBeVisible()
  await expect(dangerZone(page).getByRole('button', { name: 'Delete account…' })).toBeVisible()
  // One view has no tab bar.
  await expect(page.getByRole('navigation', { name: 'User sections' })).toHaveCount(0)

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
  await expect(access(page).getByText('Administrators can’t be banned here.')).toBeVisible()
  await expect(access(page).getByRole('button')).toHaveCount(0)
  await expect(dangerZone(page).getByText('Remove the admin role before deleting this account.')).toBeVisible()
  await expect(dangerZone(page).getByRole('button')).toHaveCount(0)
})

test('a ban needs a reason, suspends the account, and lifting it restores the site', async ({ adminContext, learner }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  // Prove the administrator's requests reach this branch's tenant before changing a role.
  expect((await adminContext.request.get(`${api}/authz/current-user/role`)).headers()['x-dev-selected']).toBe(branch)
  const page = await adminContext.newPage()
  await openUsers(page)
  await openUser(page, learner.email, learner.name)

  await access(page).getByRole('button', { name: 'Ban user' }).click()
  await expect(access(page).getByText(`Ban ${learner.name}? They will no longer be able to use Tadoku.`)).toBeVisible()
  await expect(access(page).getByText('Kept in the audit log.')).toBeVisible()
  await access(page).getByRole('button', { name: 'Ban user' }).click()
  await expect(access(page).getByText('Enter a reason.')).toBeVisible()
  await access(page).getByRole('textbox', { name: 'Reason' }).fill('Webv3 admin journey: ban a disposable account')
  await access(page).getByRole('button', { name: 'Ban user' }).click()
  await expect(access(page).getByText('User banned.')).toBeVisible()
  await expect(userRows(page).first().getByText('Banned', { exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Profile' }).getByText('Banned', { exact: true })).toBeVisible()

  const learnerPage = await learner.context.newPage()
  await learnerPage.goto('/')
  await expect(learnerPage.getByRole('heading', { name: 'Your account is suspended' })).toBeVisible()

  await access(page).getByRole('button', { name: 'Unban user' }).click()
  await access(page).getByRole('textbox', { name: 'Reason' }).fill('Webv3 admin journey: lift the ban')
  await access(page).getByRole('button', { name: 'Unban user' }).click()
  await expect(access(page).getByText('Ban lifted.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Profile' }).getByText('User', { exact: true })).toBeVisible()
  await expect(userRows(page).first().getByText('Banned', { exact: true })).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('region', { name: 'Profile' }).getByText('User', { exact: true })).toBeVisible()
  await expect(access(page).getByRole('button', { name: 'Ban user' })).toBeVisible()
  await learnerPage.reload()
  await expect(learnerPage.getByRole('heading', { name: 'Your account is suspended' })).toHaveCount(0)
})

test('deleting an account refuses another address, needs a reason, and files the deletion', async ({ adminContext, learner }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  expect((await adminContext.request.get(`${api}/authz/current-user/role`)).headers()['x-dev-selected']).toBe(branch)
  const page = await adminContext.newPage()
  await openUsers(page)
  await openUser(page, learner.email, learner.name)

  await dangerZone(page).getByRole('button', { name: 'Delete account…' }).click()
  const confirm = dangerZone(page).getByRole('button', { name: 'Delete account', exact: true })
  const email = dangerZone(page).getByRole('textbox', { name: /email address to confirm/ })
  await dangerZone(page).getByRole('textbox', { name: 'Reason' }).fill('Webv3 admin journey: delete a disposable account')
  await email.fill('someone-else@example.com')
  await email.blur()
  await expect(dangerZone(page).getByText('This does not match the account’s email address.')).toBeVisible()
  await expect(confirm).toBeDisabled()
  await email.fill(` ${learner.email.toUpperCase()} `)
  await expect(confirm).toBeEnabled()
  await confirm.click()
  await expect(dangerZone(page).getByText('Deletion filed. The account is locked.')).toBeVisible()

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
  await expect(access(page).getByRole('button', { name: 'Ban user' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the user fits 390px').toBe(true)

  await page.getByRole('link', { name: 'Users', exact: true }).filter({ visible: true }).first().click()
  await expect(page).toHaveURL(url => url.pathname === '/admin/users' && url.searchParams.get('q') === reader.email)
  await expect(userRows(page)).toHaveCount(1)
  await expect(page.getByRole('heading', { level: 1, name: 'Users' })).toBeVisible()
})
