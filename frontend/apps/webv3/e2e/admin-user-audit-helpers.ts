import type { Page } from '@playwright/test'
import { expect, reader, webv3 } from './logging-fixtures'

/** Locators the admin Audit log specs share. */
export const adminHydrated = (page: Page) =>
  expect(page.locator('header [aria-haspopup="menu"]')).toBeAttached({ timeout: 15_000 })

export const userRows = (page: Page) => page.getByRole('list', { name: /^Users/ }).getByRole('listitem')
export const account = (page: Page) => page.getByRole('complementary', { name: 'Account' })
export const access = (page: Page) => account(page).getByRole('region', { name: 'Access' })
export const tab = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'User sections' }).getByRole('link', { name, exact: true })
export const audit = (page: Page) => page.getByRole('region', { name: 'Audit log' })
export const auditFilters = (page: Page) => page.getByRole('navigation', { name: 'Audit log filters' })
export const auditFilter = (page: Page, name: string) => auditFilters(page).getByRole('link', { name: new RegExp(`^${name} · \\d+$`) })
export const auditEntries = (page: Page) => audit(page).getByRole('list', { name: 'Audit events' }).getByRole('listitem')

/** Finds Dev Reader's ID through the list's search, as an administrator would. */
export async function readerId(page: Page) {
  await page.goto(`/admin/users?q=${encodeURIComponent(reader.email!)}`)
  await adminHydrated(page)
  const link = page.getByRole('list', { name: /^Users/ }).getByRole('link', { name: /^Dev Reader/ })
  return new URL((await link.getAttribute('href'))!, webv3).pathname.split('/').pop()!
}
