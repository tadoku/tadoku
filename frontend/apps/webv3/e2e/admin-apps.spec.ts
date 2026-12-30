import { randomUUID } from 'node:crypto'
import type { BrowserContext, Page } from '@playwright/test'
import { admin, api, expect, reader, test, webv3 } from './logging-fixtures'

// Test safety: Dev Reader owns only apps these tests create and delete, and the branch's own Flipt namespace must grant
// oauth-apps to Dev Reader and Dev Admin; no shared flag or fixture account changes.

const adminHydrated = (page: Page) =>
  expect(page.locator('header [aria-haspopup="menu"]')).toBeAttached({ timeout: 15_000 })

const appRows = (page: Page) => page.getByRole('list', { name: 'Apps' }).getByRole('listitem')
const appLink = (page: Page, name: string) => appRows(page).getByRole('link', { name: new RegExp(`^${name}`) })
const statusSelect = (page: Page) => page.getByRole('search', { name: 'Applications' }).getByRole('combobox', { name: 'Status' })
const statusOption = (page: Page, status: string) => statusSelect(page).locator(`option[value="${status}"]`)
/** The open app's inspector: its status, the reason for a suspension or rejection, and every action. */
const inspector = (page: Page) => page.getByRole('complementary', { name: 'App' })
/** The open app's header, which only names it. */
const appHeader = (page: Page) => page.getByRole('main').locator('header').filter({ has: page.getByRole('heading', { level: 1 }) })
/** One fact of the open app, such as Access or Use. */
const fact = (page: Page, label: string) => page.getByRole('main').locator(`dt:text-is("${label}") + dd`)

function accountOrigin() {
  const origin = new URL(webv3!)
  origin.hostname = origin.hostname.replace(/(^|\.)next\./, '$1account.')
  return origin.origin
}

async function createApp(owner: BrowserContext, name: string, server: boolean) {
  const response = await owner.request.post(`${api}/identity/oauth/apps`, {
    headers: { Origin: accountOrigin() },
    data: { name, scopes: ['profile:read', 'logs:read'], server, redirect_uris: server ? ['https://bot.example.test/callback'] : [] },
  })
  expect(response.status(), `creating ${name}`).toBe(201)
  return (await response.json()).app.id as string
}

async function deleteApp(owner: BrowserContext, id: string) {
  const response = await owner.request.delete(`${api}/identity/oauth/apps/${id}`, {
    headers: { Origin: accountOrigin(), 'Content-Type': 'application/json' },
  })
  expect.soft([204, 404], `deleting app ${id}`).toContain(response.status())
}

async function search(page: Page, query: string) {
  await page.getByRole('searchbox', { name: 'App name or owner' }).fill(query)
  await page.getByRole('searchbox', { name: 'App name or owner' }).press('Enter')
  await expect(page).toHaveURL(url => url.searchParams.get('q') === query)
}

async function openApps(page: Page, path = '/admin/apps') {
  await page.goto(path)
  await adminHydrated(page)
  await expect(page.getByRole('heading', { name: 'Applications' }).first()).toBeVisible()
}

async function moderate(page: Page, trigger: string, title: string, confirm: string, reason?: string) {
  await inspector(page).getByRole('button', { name: trigger, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: title })
  await expect(dialog).toBeVisible()
  if (reason !== undefined) {
    await expect(dialog.getByRole('textbox', { name: 'Reason' })).toBeFocused()
    await dialog.getByRole('textbox', { name: 'Reason' }).fill(reason)
  }
  await dialog.getByRole('button', { name: confirm }).click()
  await expect(dialog).toBeHidden()
}

test('an account that is not an administrator gets the not-found page', async ({ readerContext }) => {
  test.skip(!webv3 || !reader.email, 'Set development fixture credentials')
  const page = await readerContext.newPage()
  const response = await page.goto('/admin/apps')
  expect(response?.status()).toBe(404)
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible()
})

test('an administrator finds an app by status and name and reads its details', async ({ adminContext, readerContext }, testInfo) => {
  test.skip(!webv3 || !admin.email || !reader.email, 'Set development fixture credentials')
  const run = `r${randomUUID().slice(0, 6)}`
  const bot = `Shelf Bot ${run}`
  const cli = `Shelf CLI ${run}`
  const ids = [await createApp(readerContext, bot, true), await createApp(readerContext, cli, false)]
  try {
    const page = await adminContext.newPage()
    await openApps(page)
    await expect(page.getByRole('navigation', { name: 'Admin sections' }).getByRole('link', { name: 'Applications', exact: true }))
      .toHaveAttribute('aria-current', 'page')
    await expect(statusSelect(page)).toHaveValue('needs_review')

    await search(page, `Shelf Bot ${run}`)
    await expect(appRows(page)).toHaveCount(1)
    const row = appRows(page).first()
    await expect(row).toContainText(bot)
    await expect(row).toContainText(reader.name)
    await expect(row).toContainText('today')
    await expect(row).not.toContainText('logs:read')
    await expect(row).not.toContainText('Needs review')
    await expect(statusOption(page, 'needs_review')).toHaveText('Needs review · 1')
    await expect(statusOption(page, 'approved')).toHaveText('Approved')

    await statusSelect(page).focus()
    await statusSelect(page).selectOption('approved')
    await expect(page).toHaveURL(url => url.searchParams.get('status') === 'approved')
    await expect(statusSelect(page)).toBeFocused()
    await page.getByRole('link', { name: 'Show 1 app in all statuses' }).click()
    await expect(statusSelect(page)).toHaveValue('all')
    await expect(row).toContainText('Needs review')
    await page.goBack()
    await expect(statusSelect(page)).toHaveValue('approved')
    await statusSelect(page).selectOption('needs_review')

    await search(page, `no-such-app-${run}`)
    await expect(page.getByText('No apps match this search.')).toBeVisible()
    await page.getByRole('button', { name: 'Clear search' }).click()
    await expect(page.getByRole('searchbox', { name: 'App name or owner' })).toBeFocused()
    await expect(page).toHaveURL(url => !url.searchParams.has('q'))
    // Typed but not submitted: choosing a status searches for it too.
    await page.getByRole('searchbox', { name: 'App name or owner' }).fill(run)
    await statusSelect(page).selectOption('all')
    await expect(page).toHaveURL(url => url.searchParams.get('q') === run)
    await statusSelect(page).selectOption('needs_review')
    await expect(appRows(page)).toHaveCount(2)
    await expect(appRows(page).first()).toContainText(bot)

    await appLink(page, bot).click()
    await expect(page).toHaveURL(url => url.pathname === `/admin/apps/${ids[0]}` && url.searchParams.get('q') === run)
    await expect(page.getByRole('heading', { level: 1, name: bot })).toBeVisible({ timeout: 15_000 })
    await expect(inspector(page)).toContainText('Needs review')
    await expect(inspector(page)).not.toContainText(reader.name)
    await expect(appHeader(page)).not.toContainText('Needs review')
    await expect(page.getByRole('main').locator('header').getByRole('button')).toHaveCount(0)
    await expect(appHeader(page)).not.toContainText(reader.name)
    await expect(page.getByRole('list', { name: 'Access' }).getByRole('listitem')).toHaveText(['profile:read', 'logs:read'])
    await expect(fact(page, 'Owner').getByRole('link', { name: reader.name })).toHaveAttribute('href', /^\/admin\/users\/[0-9a-f-]{36}$/)
    await expect(fact(page, 'Runs on')).toHaveText('Its owner’s server')
    await expect(fact(page, 'Redirects to')).toHaveText('https://bot.example.test/callback')
    await expect(fact(page, 'Use')).toHaveText('0 of 25 users connected · never used')
    await expect(fact(page, 'Client ID').getByText(/^tdk_app_/)).toBeVisible()
    await expect(fact(page, 'Client ID').getByRole('button', { name: 'Copy', exact: true })).toBeVisible()
    await expect(page.getByRole('list', { name: 'History' })).toContainText(`Created by ${reader.name}`)

    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 900 })
        await page.evaluate(() => document.fonts.ready)
        await page.screenshot({ path: testInfo.outputPath(`app-${scheme}-${width}.png`), fullPage: true })
      }
    }
    await page.setViewportSize({ width: 1280, height: 900 })

    // An app on people's devices returns to them through built-in callbacks, so it lists no redirect URLs.
    await appLink(page, cli).click()
    await expect(page.getByRole('heading', { level: 1, name: cli })).toBeVisible({ timeout: 15_000 })
    await expect(fact(page, 'Runs on')).toHaveText('People’s devices')
    await expect(fact(page, 'Redirects to')).toHaveCount(0)
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.emulateMedia({ colorScheme: 'light' })
    await openApps(page, `/admin/apps?q=${run}`)
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 900 })
        await page.evaluate(() => document.fonts.ready)
        await page.screenshot({ path: testInfo.outputPath(`list-${scheme}-${width}.png`), fullPage: true })
      }
    }
  } finally {
    for (const id of ids) await deleteApp(readerContext, id)
  }
})

test('an administrator approves, suspends, unsuspends, rejects and deletes an app', async ({ adminContext, readerContext }) => {
  test.skip(!webv3 || !admin.email || !reader.email, 'Set development fixture credentials')
  const name = `Shelf Sync ${randomUUID().slice(0, 6)}`
  const id = await createApp(readerContext, name, true)
  try {
    const page = await adminContext.newPage()
    await openApps(page, `/admin/apps/${id}`)
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible({ timeout: 15_000 })

    await expect(inspector(page).getByRole('button', { name: /…$/ })).toHaveText(['Approve…', 'Suspend…', 'Reject…', 'Delete app…'])

    await inspector(page).getByRole('button', { name: 'Approve…' }).click()
    const approve = page.getByRole('dialog', { name: `Approve ${name}?` })
    await expect(approve.getByRole('button', { name: 'Cancel' })).toBeFocused()
    await expect(approve.getByRole('button', { name: 'Cancel' })).toHaveAccessibleDescription('This removes the 25-user limit. People will no longer see “Not reviewed by Tadoku” when they connect.')
    await approve.getByRole('button', { name: 'Cancel' }).click()
    await expect(approve).toBeHidden()
    await expect(inspector(page)).toContainText('Needs review')
    await moderate(page, 'Approve…', `Approve ${name}?`, 'Approve app')
    await expect(inspector(page)).toContainText('Approved')
    await expect(fact(page, 'Use')).toHaveText('0 users connected · never used')
    await expect(inspector(page).getByRole('button', { name: /…$/ })).toHaveText(['Suspend…', 'Reject…', 'Delete app…'])

    await inspector(page).getByRole('button', { name: 'Suspend…' }).click()
    const suspend = page.getByRole('dialog', { name: `Suspend ${name}?` })
    await expect(suspend.getByRole('textbox', { name: 'Reason' })).toBeFocused()
    await expect(suspend.getByRole('textbox', { name: 'Reason' })).toHaveAccessibleDescription(`Shown to the app owner and kept in the audit log. ${name} will lose access to all connected accounts right away. No one can connect while it’s suspended.`)
    await expect(suspend.getByRole('button', { name: 'Cancel' })).toHaveAccessibleDescription(`${name} will lose access to all connected accounts right away. No one can connect while it’s suspended.`)
    await expect(suspend).toContainText('Shown to the app owner and kept in the audit log.')
    await suspend.getByRole('button', { name: 'Suspend app' }).click()
    await expect(suspend).toContainText('Enter a reason.')
    await suspend.getByRole('textbox', { name: 'Reason' }).fill('Webv3 admin journey: suspend')
    await suspend.getByRole('button', { name: 'Suspend app' }).click()
    await expect(suspend).toBeHidden()
    await expect(inspector(page)).toContainText('“Webv3 admin journey: suspend”')
    await expect(inspector(page).getByRole('button', { name: /…$/ })).toHaveText(['Unsuspend…', 'Reject…', 'Delete app…'])

    await moderate(page, 'Unsuspend…', `Unsuspend ${name}?`, 'Unsuspend app', 'Webv3 admin journey: unsuspend')
    await expect(inspector(page).getByText('Approved', { exact: true })).toBeVisible()
    await inspector(page).getByRole('button', { name: 'Reject…' }).click()
    await page.getByRole('dialog', { name: `Reject ${name}?` }).getByRole('button', { name: 'Cancel' }).click()
    await expect(inspector(page).getByRole('button', { name: 'Reject…' })).toBeFocused()
    await moderate(page, 'Reject…', `Reject ${name}?`, 'Reject app', 'Webv3 admin journey: reject')
    await expect(inspector(page).getByText('Rejected', { exact: true })).toBeVisible()
    await expect(inspector(page)).toContainText('“Webv3 admin journey: reject”')
    await expect(inspector(page).getByRole('button', { name: /^(Approve|Suspend|Unsuspend|Reject)…$/ })).toHaveCount(0)
    await expect(inspector(page).getByRole('button', { name: /…$/ })).toHaveText(['Delete app…'])
    await expect(fact(page, 'Use')).toHaveCount(0)

    const history = page.getByRole('list', { name: 'History' })
    await page.reload()
    await adminHydrated(page)
    for (const entry of ['Rejected by Dev Admin', 'Unsuspended by Dev Admin', 'Suspended by Dev Admin', 'Approved by Dev Admin']) {
      await expect(history).toContainText(entry)
    }

    await moderate(page, 'Delete app…', `Delete ${name}?`, 'Delete app', 'Webv3 admin journey: delete')
    await expect(page).toHaveURL(url => url.pathname === '/admin/apps')
    await expect(page.getByRole('heading', { level: 1, name: 'Applications' })).toBeFocused()
    await search(page, name)
    await statusSelect(page).selectOption('all')
    await expect(page).toHaveURL(url => url.searchParams.get('status') === 'all')
    await expect(page.getByText('No apps match this search.')).toBeVisible()
  } finally {
    await deleteApp(readerContext, id)
  }
})
