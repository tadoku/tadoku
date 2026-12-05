import type { Page } from '@playwright/test'
import { admin, expect, reader, test, webv3 } from './logging-fixtures'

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
