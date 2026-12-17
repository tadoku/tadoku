import { randomUUID } from 'node:crypto'
import type { BrowserContext, Page } from '@playwright/test'
import { admin, api, expect, reader, test, webv3 } from './logging-fixtures'

// Test safety: Dev Reader owns only apps these tests create and delete, and the branch's own Flipt namespace must grant
// oauth-apps to Dev Reader and Dev Admin; no shared flag or fixture account changes.

const adminHydrated = (page: Page) =>
  expect(page.locator('header [aria-haspopup="menu"]')).toBeAttached({ timeout: 15_000 })

const appRows = (page: Page) => page.getByRole('list', { name: 'Apps' }).getByRole('listitem')
const appLink = (page: Page, name: string) => appRows(page).getByRole('link', { name: new RegExp(`^${name}`) })
const inspector = (page: Page) => page.getByRole('complementary', { name: 'App' })
const statusFilter = (page: Page, label: string) =>
  page.getByRole('navigation', { name: 'Status' }).getByRole('link', { name: new RegExp(`^${label} · \\d+$`) })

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
  await inspector(page).getByRole('button', { name: trigger }).click()
  const dialog = page.getByRole('dialog', { name: title })
  await expect(dialog).toBeVisible()
  if (reason !== undefined) await dialog.getByRole('textbox', { name: 'Reason' }).fill(reason)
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
    await expect(statusFilter(page, 'Needs review')).toHaveAttribute('aria-current', 'page')

    await search(page, `Shelf Bot ${run}`)
    await expect(appRows(page)).toHaveCount(1)
    const row = appRows(page).first()
    await expect(row).toContainText(bot)
    await expect(row).toContainText(`by ${reader.name}`)
    await expect(row).toContainText('See display name and user ID · Read and export logs')
    await expect(row).toContainText('0 of 25 users connected')
    await expect(statusFilter(page, 'Approved')).toHaveText('Approved · 0')

    await search(page, `no-such-app-${run}`)
    await expect(page.getByText('No apps match this search.')).toBeVisible()
    await search(page, run)
    await expect(appRows(page)).toHaveCount(2)

    await appLink(page, bot).click()
    await expect(page).toHaveURL(url => url.pathname === `/admin/apps/${ids[0]}` && url.searchParams.get('q') === run)
    await expect(page.getByRole('heading', { level: 1, name: bot })).toBeVisible({ timeout: 15_000 })
    await expect(inspector(page).getByRole('link', { name: reader.name })).toHaveAttribute('href', /^\/admin\/users\/[0-9a-f-]{36}$/)
    await expect(inspector(page).getByText(/^tdk_app_/)).toBeVisible()
    await expect(inspector(page).getByRole('button', { name: 'Copy', exact: true })).toBeVisible()
    const setup = page.getByRole('region', { name: 'Setup' })
    await expect(setup).toContainText('Client secretYes')
    await expect(setup).toContainText('https://bot.example.test/callback')
    const use = page.getByRole('region', { name: 'Use' })
    await expect(use).toContainText('Users connected0 of 25 users connected')
    await expect(use).toContainText('Last usedNever')
    await expect(use).toContainText('Logs added this week0')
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

    await inspector(page).getByRole('button', { name: 'Approve…' }).click()
    const approve = page.getByRole('dialog', { name: `Approve ${name}?` })
    await expect(approve).toContainText('This removes the 25-user limit. People will no longer see “Not reviewed by Tadoku” when they connect.')
    await approve.getByRole('button', { name: 'Cancel' }).click()
    await expect(approve).toBeHidden()
    await expect(inspector(page)).toContainText('Needs review')
    await moderate(page, 'Approve…', `Approve ${name}?`, 'Approve app')
    await expect(inspector(page)).toContainText('Approved')
    await expect(page.getByRole('region', { name: 'Use' })).toContainText('Users connected0 users')

    await inspector(page).getByRole('button', { name: 'Suspend…' }).click()
    const suspend = page.getByRole('dialog', { name: `Suspend ${name}?` })
    await expect(suspend).toContainText(`${name} will lose access to all connected accounts right away. No one can connect while it’s suspended.`)
    await expect(suspend).toContainText('Shown to the app owner and kept in the audit log.')
    await suspend.getByRole('button', { name: 'Suspend app' }).click()
    await expect(suspend).toContainText('Enter a reason.')
    await suspend.getByRole('textbox', { name: 'Reason' }).fill('Webv3 admin journey: suspend')
    await suspend.getByRole('button', { name: 'Suspend app' }).click()
    await expect(suspend).toBeHidden()
    await expect(inspector(page)).toContainText('“Webv3 admin journey: suspend”')

    await moderate(page, 'Unsuspend…', `Unsuspend ${name}?`, 'Unsuspend app', 'Webv3 admin journey: unsuspend')
    await expect(inspector(page).getByText('Approved', { exact: true })).toBeVisible()
    await moderate(page, 'Reject…', `Reject ${name}?`, 'Reject app', 'Webv3 admin journey: reject')
    await expect(inspector(page).getByText('Rejected', { exact: true })).toBeVisible()
    await expect(inspector(page).getByRole('button', { name: /^(Approve|Suspend|Unsuspend|Reject)…$/ })).toHaveCount(0)

    const history = page.getByRole('list', { name: 'History' })
    await page.reload()
    await adminHydrated(page)
    for (const entry of ['Rejected by Dev Admin', 'Unsuspended by Dev Admin', 'Suspended by Dev Admin', 'Approved by Dev Admin']) {
      await expect(history).toContainText(entry)
    }

    await moderate(page, 'Delete app…', `Delete ${name}?`, 'Delete app', 'Webv3 admin journey: delete')
    await expect(page).toHaveURL(url => url.pathname === '/admin/apps')
    await search(page, name)
    await page.getByRole('navigation', { name: 'Status' }).getByRole('link', { name: /^All · / }).click()
    await expect(page.getByText('No apps match this search.')).toBeVisible()
  } finally {
    await deleteApp(readerContext, id)
  }
})
