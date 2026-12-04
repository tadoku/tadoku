import type { Page } from '@playwright/test'
import { admin, api, branch, expect, reader, test, webv3 } from './logging-fixtures'

const adminHydrated = (page: Page) =>
  expect(page.locator('header [aria-haspopup="menu"]')).toBeAttached({ timeout: 15_000 })

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
const publishing = (page: Page) => page.getByRole('region', { name: 'Publishing' })

/** Replaces CodeMirror's document the way a person does: select everything, then type. */
async function typeContent(page: Page, name: RegExp, text: string) {
  const box = page.getByRole('textbox', { name })
  await box.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText(text)
}

async function proveBranch(context: { request: { get: (url: string) => Promise<{ headers: () => Record<string, string> }> } }) {
  // Writes go to this branch's tenant only.
  expect((await context.request.get(`${api}/authz/current-user/role`)).headers()['x-dev-selected']).toBe(branch)
}

test('an announcement shows to members while it runs and stops once deleted', async ({ adminContext, readerContext }) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development fixture credentials')
  test.setTimeout(90_000)
  await proveBranch(adminContext)
  const run = unique()
  const hour = 3_600_000
  const field = (offset: number) => new Date(Date.now() + offset).toISOString().slice(0, 16)
  const page = await adminContext.newPage()
  await page.goto('/admin/announcements/tadoku')
  await adminHydrated(page)
  await page.getByRole('link', { name: 'New announcement' }).click()

  await page.getByRole('textbox', { name: /^Title/ }).fill(`Webv3 announcement ${run}`)
  await expect(publishing(page).getByText('Not saved yet')).toBeVisible()
  await publishing(page).getByLabel('Style').selectOption('warning')
  await publishing(page).getByLabel('Starts at (UTC)').fill(field(-hour))
  await publishing(page).getByLabel('Ends at (UTC)').fill(field(-2 * hour))
  await typeContent(page, /^Content/, `Banner ${run}`)
  await publishing(page).getByRole('button', { name: 'Create announcement' }).click()
  await expect(page.getByText('It must end after it starts.')).toBeVisible()
  await publishing(page).getByLabel('Ends at (UTC)').fill(field(hour))
  const preview = page.getByRole('region', { name: 'Preview' })
  await page.getByRole('textbox', { name: /^Link/ }).fill('http://example.com/plain')
  await expect(preview.getByText(`Banner ${run}`)).toBeVisible()
  await expect(preview.getByText('Learn more'), 'members get no link for plain HTTP').toHaveCount(0)
  await page.getByRole('textbox', { name: /^Link/ }).fill('/pages/manual')
  await expect(preview.getByText('Learn more')).toBeVisible()
  await publishing(page).getByRole('button', { name: 'Create announcement' }).click()

  await expect(page).toHaveURL(`${webv3}/admin/announcements/tadoku`)
  const row = page.getByRole('row').filter({ hasText: `Webv3 announcement ${run}` })
  await expect(row.getByText('Active', { exact: true })).toBeVisible()

  const reading = await readerContext.newPage()
  await reading.goto('/blog/1')
  await expect(reading.getByRole('main').getByRole('status').filter({ hasText: `Banner ${run}` })).toBeVisible()

  await row.getByRole('link', { name: `Webv3 announcement ${run}` }).click()
  await expect(publishing(page).getByText('Active', { exact: true })).toBeVisible()
  await expect(publishing(page).getByLabel('Style')).toHaveValue('warning')
  await publishing(page).getByRole('button', { name: 'Delete announcement' }).click()
  await page.getByRole('dialog', { name: 'Delete announcement' }).getByRole('button', { name: 'Delete' }).click()
  await expect(page).toHaveURL(`${webv3}/admin/announcements/tadoku`)
  await expect(page.getByRole('row').filter({ hasText: `Webv3 announcement ${run}` })).toHaveCount(0)
  await reading.reload()
  await expect(reading.getByRole('main').getByRole('status').filter({ hasText: `Banner ${run}` })).toHaveCount(0)
})
