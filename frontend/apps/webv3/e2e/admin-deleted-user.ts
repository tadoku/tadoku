import type { BrowserContext, Page } from '@playwright/test'
import { serverFunctionId } from '../server-function-id.mjs'
import { api, expect } from './logging-fixtures'

const adminHydrated = (page: Page) =>
  expect(page.locator('header [aria-haspopup="menu"]')).toBeAttached({ timeout: 15_000 })

/**
 * Checks that the account `id`, whose deletion `reason` an administrator filed and the worker completed, opens
 * read-only: tagged Deleted, its inspector holding the label, deletion day and ID without actions, opening on
 * Contests with Sign-ins and Audit log, and with Logs, and Contests once another tab is open, only when the deletion
 * kept some.
 */
export async function expectDeletedUserReadOnly(page: Page, adminContext: BrowserContext, id: string, reason: string) {
  const tabs = page.getByRole('navigation', { name: 'User sections' })
  const header = page.getByRole('heading', { level: 1, name: 'Deleted participant' })
  await page.goto(`/admin/users/${id}`)
  await adminHydrated(page)
  await expect(header).toBeVisible()
  await expect(page.locator('header').filter({ has: header }).getByText('Deleted', { exact: true })).toBeVisible()
  const inspector = page.getByRole('complementary', { name: 'Account' })
  await expect(inspector.getByRole('region', { name: 'Display name' })).toContainText('Deleted participant')
  await expect(inspector.getByRole('region', { name: 'Deleted' })).toBeVisible()
  await expect(inspector.getByRole('region', { name: 'ID' }).getByText(id)).toBeVisible()
  await expect(page.getByRole('button', { name: /^(Rename|Ban|Unban|Delete account)/ })).toHaveCount(0)
  // A new account's deletion keeps no logs or contests; Contests stays while it is the open tab.
  await expect(page).toHaveURL(url => url.pathname === `/admin/users/${id}/contests`)
  await expect(tabs.getByRole('link')).toHaveText(['Contests', 'Sign-ins', 'Audit log'])
  await tabs.getByRole('link', { name: 'Sign-ins', exact: true }).click()
  await expect(tabs.getByRole('link')).toHaveText(['Sign-ins', 'Audit log'])
  await expect(page.getByRole('region', { name: 'Sign-ins' }).getByText('Registration').filter({ visible: true }).first()).toBeVisible()
  await tabs.getByRole('link', { name: 'Audit log', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Audit log' }).getByText(reason)).toBeVisible()

  // A deletion keeps only logs in finished contests and the contests the user owns, which a new account can't have.
  // Answering this account's Logs and Contests reads with Field Reader 1's real ones shows both tabs, still read-only.
  const field = await adminContext.request.get(`${api}/profile/users?query=${encodeURIComponent('field-reader-1@example.invalid')}`)
  const standIn = (await field.json() as { users: { id: string }[] }).users[0].id
  // A build knows a server function by its hash; the development server by its encoded source location.
  const keptReads = ['getUserLogs', 'getUserContests'].flatMap(variable => [
    serverFunctionId('src/lib/admin-users.ts', variable),
    Buffer.from(JSON.stringify({ file: '/src/lib/admin-users.ts?tss-serverfn-split', export: `${variable}_createServerFn_handler` }))
      .toString('base64url'),
  ])
  const keptRead = (url: URL) => keptReads.some(read => url.pathname.endsWith(`/_serverFn/${read}`))
  await page.route(keptRead, route => route.continue({ url: route.request().url().replaceAll(id, standIn) }))
  await page.goto(`/admin/users/${id}`)
  await adminHydrated(page)
  await expect(header).toBeVisible()
  await expect(tabs.getByRole('link')).toHaveText(['Contests', 'Logs', 'Sign-ins', 'Audit log'])
  await expect(page.getByRole('button', { name: /^(Rename|Ban|Unban|Delete account)/ })).toHaveCount(0)
  await tabs.getByRole('link', { name: 'Logs', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Logs' }).getByRole('heading', { level: 2, name: 'Logs' })).toBeVisible()
  await tabs.getByRole('link', { name: 'Contests', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Contests' }).getByRole('link', { name: 'Participating · 1' })).toBeVisible()
  await page.unroute(keptRead)
}
