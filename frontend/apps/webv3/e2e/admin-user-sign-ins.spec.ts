import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { watchLiveRegions } from './live-status'
import { accountId, admin, api, expect, reader, test, webv3 } from './logging-fixtures'

const adminHydrated = (page: Page) =>
  expect(page.locator('header [aria-haspopup="menu"]')).toBeAttached({ timeout: 15_000 })

const signInsTab = (page: Page) => page.getByRole('region', { name: 'Sign-ins' })
// Each sign-in is a row led by its time, followed by a row holding its user agent.
const signInRows = (page: Page) => signInsTab(page).getByRole('table', { name: 'Sign-ins' }).getByRole('row')
  .filter({ has: page.getByRole('cell', { name: /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/ }) })
const signInEntries = (page: Page) => signInsTab(page).getByRole('list', { name: 'Sign-ins' }).getByRole('listitem')
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)

/** Finds a user's ID through the list's search, as an administrator would. */
async function userId(page: Page, email: string) {
  await page.goto(`/admin/users?q=${encodeURIComponent(email)}`)
  await adminHydrated(page)
  const link = page.getByRole('list', { name: /^Users/ }).getByRole('link').first()
  return new URL((await link.getAttribute('href'))!, webv3).pathname.split('/').pop()!
}

test('a no-JavaScript sign-in through authv2 shows its browser, OS and raw user agent on the Sign-ins tab, as a table or stacked', async ({ adminContext, browser, loginLearner }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development URLs and fixture credentials')
  test.setTimeout(120_000)

  // authv2's native form posts to authv2's server, which must forward the browser's user agent to the API.
  const userAgent = `Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0 tadoku-e2e/${randomUUID().slice(0, 8)}`
  const accountOrigin = new URL(webv3!)
  accountOrigin.hostname = accountOrigin.hostname.replace(/(^|\.)next\./, '$1account.')
  const native = await browser.newContext({ baseURL: accountOrigin.origin, javaScriptEnabled: false, userAgent })
  const login = await native.newPage()
  await login.goto('/login')
  await login.getByLabel('Email').fill(loginLearner.email)
  await login.getByLabel('Password').fill(loginLearner.password)
  await login.getByRole('button', { name: 'Log in', exact: true }).click()
  await expect(login.getByRole('heading', { level: 1, name: 'Account settings' })).toBeVisible()
  const id = await accountId(native)
  await native.close()

  // Wide enough for the table beside the users list and the inspector.
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1920, height: 1000 })
  const tabPath = `/admin/users/${id}/sign-ins`
  await page.goto(`${tabPath}?page=2`)
  await adminHydrated(page)
  await expect(signInsTab(page).getByRole('columnheader')).toHaveText(['When (UTC)', 'Browser', 'Device OS', 'Method', 'IP address'])
  const newest = signInRows(page).first()
  // The headers also render while the sign-in data is still loading.
  await expect(newest.getByRole('cell')).toHaveText(
    [/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/, 'Firefox 146', 'Linux', 'Password', /\S/],
    { timeout: 15_000 },
  )
  const disclosure = signInsTab(page).getByRole('group').first()
  await expect(disclosure.getByText(userAgent)).toBeHidden()
  await disclosure.getByText('User agent', { exact: true }).click()
  await expect(disclosure.getByText(userAgent, { exact: true })).toBeVisible()
  await expect(signInsTab(page).getByText('Sign-ins are kept for 90 days.')).toBeVisible()
  // The stored learner keeps earlier runs' sign-ins.
  const response = await adminContext.request.get(`${api}/profile/users/${id}/sign-ins?page_size=1`)
  expect(response.status()).toBe(200)
  const total = (await response.json() as { total_size: number }).total_size
  const totalLabel = `${total.toLocaleString('en')} sign-in${total === 1 ? '' : 's'}`
  const shown = Math.min(20, total)
  await expect(signInRows(page)).toHaveCount(shown)
  await expect(signInsTab(page).getByText(`1–${shown} of ${totalLabel}`)).toBeVisible()

  // On a phone, and at 1280px beside the users list and the inspector, each sign-in stacks as two lines with its
  // disclosure.
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(signInsTab(page).getByRole('table')).toBeHidden()
  await expect(signInEntries(page)).toHaveCount(shown)
  await expect(signInEntries(page).first()).toContainText(/^Firefox 146 · Linux · Password\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC · \S+/)
  await signInEntries(page).first().getByText('User agent', { exact: true }).click()
  await expect(signInEntries(page).first().getByText(userAgent, { exact: true })).toBeVisible()
  expect(await fits(page), 'the tab fits 390px').toBe(true)
  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(signInsTab(page).getByRole('table')).toBeHidden()
  await expect(signInEntries(page)).toHaveCount(shown)

  // A page past the end keeps the count across a reload and leads back to the first page.
  await page.goto(`${tabPath}?page=2&tabPage=${Math.ceil(total / 20) + 1}`)
  await adminHydrated(page)
  await expect(signInsTab(page).getByRole('heading', { level: 3, name: 'This page is past the end of the sign-ins' })).toBeVisible()
  await page.reload()
  await adminHydrated(page)
  await expect(signInsTab(page).getByText(`This user has ${totalLabel} in the last 90 days.`)).toBeVisible()
  await signInsTab(page).getByRole('link', { name: 'Back to first page' }).click()
  await expect(page).toHaveURL(url => url.pathname === tabPath && url.search === '?page=2')
  await expect(signInEntries(page)).toHaveCount(shown)
})

test('the Sign-ins tab’s second page keeps the list’s search and survives a reload', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1920, height: 1000 })
  // The branch seed gives Field Reader 2 exactly 21 sign-ins; the oldest has no address and no user agent.
  const email = 'field-reader-2@example.invalid'
  const id = await userId(page, email)
  const tabPath = `/admin/users/${id}/sign-ins`
  await page.goto(`${tabPath}?q=${encodeURIComponent(email)}`)
  await adminHydrated(page)
  await expect(signInRows(page)).toHaveCount(20)
  await expect(signInsTab(page).getByText('1–20 of 21 sign-ins')).toBeVisible()

  await signInsTab(page).getByRole('navigation', { name: 'Sign-in pages' }).getByRole('link', { name: 'Next page' }).click()
  await expect(page).toHaveURL(url => url.pathname === tabPath && url.searchParams.get('q') === email
    && url.searchParams.get('tabPage') === '2')
  for (const reload of [false, true]) {
    if (reload) {
      await page.reload()
      await adminHydrated(page)
    }
    await expect(signInsTab(page).getByText('21–21 of 21 sign-ins')).toBeVisible()
    await expect(signInRows(page)).toHaveCount(1)
    await expect(signInRows(page).getByRole('cell')).toHaveText([/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/, 'Firefox 146', 'Linux', 'Registration', 'Unknown'])
    await expect(signInsTab(page).getByRole('table').getByText('No user agent', { exact: true })).toBeVisible()
    await expect(signInsTab(page).getByRole('group')).toHaveCount(0)
  }
})

test('a user who never signed in has an empty Sign-ins tab', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1280, height: 900 })
  // The branch seed's field readers have accounts nobody can sign in to.
  const id = await userId(page, 'field-reader-1@example.invalid')
  await page.goto(`/admin/users/${id}/sign-ins`)
  await adminHydrated(page)
  await expect(signInsTab(page).getByRole('heading', { level: 3, name: 'No sign-ins in the last 90 days.' })).toBeVisible()
  await expect(signInsTab(page).getByRole('table')).toHaveCount(0)
})

test('the Sign-ins tab shows three loading rows, then an inline error whose Try again reads the sign-ins', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email || !reader.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1280, height: 900 })
  const id = await userId(page, reader.email!)
  await page.goto(`/admin/users/${id}`)
  await adminHydrated(page)

  // The tab's read is the server function call that carries the user's ID and a page.
  const signInsRead = (url: URL) => url.pathname.includes('/_serverFn/') && decodeURIComponent(url.search).includes(id)
    && decodeURIComponent(url.search).includes('page')
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  await page.route(signInsRead, async route => {
    await held
    await route.fulfill({ status: 500, body: 'outage' })
  })
  const signInsLive = await watchLiveRegions(page.getByRole('main'))
  await page.getByRole('navigation', { name: 'User sections' }).getByRole('link', { name: 'Sign-ins', exact: true }).click()
  // At 1280px the tab is narrower than the table, so the loading rows stack as the sign-ins will.
  await expect(signInsTab(page).getByRole('status').filter({ hasText: 'Loading sign-ins' })).toBeAttached()
  expect(await signInsLive.result()).toEqual({ updated: ['Loading sign-ins'], insertedWithText: [] })
  await signInsLive.stop()
  await expect(signInEntries(page)).toHaveCount(3)
  await expect(page.getByRole('complementary', { name: 'Account' }).getByRole('region', { name: 'Access' })).toBeVisible()
  release()

  const alert = signInsTab(page).getByRole('alert')
  await expect(alert).toContainText('Couldn’t load this user’s sign-ins.')
  await page.unroute(signInsRead)
  await alert.getByRole('button', { name: 'Try again' }).click()
  await expect(signInsTab(page).getByRole('alert')).toHaveCount(0)
  await expect(signInEntries(page).first().or(signInsTab(page).getByRole('heading', { name: 'No sign-ins in the last 90 days.' })))
    .toBeVisible()
  await expect(signInsTab(page).getByRole('status')).toHaveCount(1)
  await expect(signInsTab(page).getByRole('status')).toHaveText('')
})
