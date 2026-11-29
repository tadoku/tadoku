import type { Page } from '@playwright/test'
import { admin, api, branch, expect, test, webv3 } from './logging-fixtures'

const adminHydrated = (page: Page) =>
  expect(page.locator('header [aria-haspopup="menu"]')).toBeAttached({ timeout: 15_000 })

const languageRows = (page: Page) =>
  page.getByRole('table', { name: 'Languages' }).getByRole('row').filter({ has: page.getByRole('rowheader') })

async function openLanguages(page: Page) {
  await page.goto('/admin/languages')
  await adminHydrated(page)
  await expect(page.getByRole('heading', { level: 1, name: 'Languages' })).toBeVisible()
}

test('an administrator filters languages by name or code', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  await openLanguages(page)
  await expect(page.getByRole('navigation', { name: 'Admin sections' }).getByRole('link', { name: 'Languages', exact: true }))
    .toHaveAttribute('aria-current', 'page')
  const filter = page.getByRole('searchbox', { name: 'Filter by name or code' })

  await filter.fill('jpn')
  await expect(languageRows(page)).toHaveCount(1)
  await expect(languageRows(page).first()).toContainText('Japanese')
  await expect(languageRows(page).first().getByRole('link', { name: 'jpn' }))
    .toHaveAttribute('href', 'https://en.wikipedia.org/wiki/ISO_639:jpn')
  await filter.fill('japan')
  await expect(languageRows(page)).toHaveCount(1)
  await filter.fill(`no-such-language-${Date.now()}`)
  await expect(page.getByText('No languages match this filter.')).toBeVisible()
  await filter.fill('')
  expect(await languageRows(page).count()).toBeGreaterThan(1)
})

test('picking an ISO 639-3 language fills in its code and name', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  await openLanguages(page)
  await page.getByRole('button', { name: 'Add language' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add language' })
  await dialog.getByRole('combobox', { name: 'Search ISO 639-3 languages' }).fill('Welsh')
  await page.getByRole('option', { name: 'Welsh (cym)' }).click()
  await expect(dialog.getByRole('textbox', { name: 'Code (ISO 639-3)' })).toHaveValue('cym')
  await expect(dialog.getByRole('textbox', { name: 'Display name' })).toHaveValue('Welsh')
  // Reopening after a choice lists the languages again rather than searching for the chosen label.
  await dialog.getByRole('button', { name: 'Show search iso 639-3 languages options' }).click()
  await expect(page.getByRole('option')).toHaveCount(50)
  await page.keyboard.press('Escape')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
})

test('adding or renaming a language checks its fields, and a branch tenant may not change the shared list', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  // Languages are shared by every tenant, so the API lets only production administrators change them. Prove the
  // requests reach this branch's tenant, where the API refuses the change, before trying one.
  expect((await adminContext.request.get(`${api}/authz/current-user/role`)).headers()['x-dev-selected']).toBe(branch)
  const refusal = 'Every tenant shares the language list, so only an administrator in production can change it. Nothing changed.'
  const code = `x${Date.now().toString(36)}`.slice(0, 10)
  const page = await adminContext.newPage()
  await openLanguages(page)

  await page.getByRole('button', { name: 'Add language' }).click()
  const add = page.getByRole('dialog', { name: 'Add language' })
  await add.getByRole('button', { name: 'Add language' }).click()
  await expect(add.getByText('Enter a code.')).toBeVisible()
  await expect(add.getByText('Enter a name.')).toBeVisible()
  await add.getByRole('textbox', { name: 'Code (ISO 639-3)' }).fill(code)
  await expect(add.getByText('This code is not in the ISO 639-3 list. Make sure this is intentional.')).toBeVisible()
  await expect(add.getByRole('link', { name: `ISO 639:${code}` })).toHaveAttribute('href', `https://en.wikipedia.org/wiki/ISO_639:${code}`)
  await add.getByRole('textbox', { name: 'Display name' }).fill(`Webv3 check ${code}`)
  await add.getByRole('button', { name: 'Add language' }).click()
  await expect(add.getByRole('alert')).toHaveText(refusal)
  await add.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('searchbox', { name: 'Filter by name or code' }).fill(code)
  await expect(page.getByText('No languages match this filter.')).toBeVisible()

  await page.getByRole('searchbox', { name: 'Filter by name or code' }).fill('jpn')
  await page.getByRole('button', { name: 'Edit Japanese' }).click()
  const edit = page.getByRole('dialog', { name: 'Edit language' })
  await expect(edit.getByRole('textbox', { name: 'Code (ISO 639-3)' })).toHaveAttribute('readonly', '')
  await expect(edit.getByRole('textbox', { name: 'Display name' })).toHaveValue('Japanese')
  await edit.getByRole('textbox', { name: 'Display name' }).fill('Japanese (renamed)')
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(edit.getByRole('alert')).toHaveText(refusal)
  await edit.getByRole('button', { name: 'Cancel' }).click()
  await page.reload()
  await adminHydrated(page)
  await page.getByRole('searchbox', { name: 'Filter by name or code' }).fill('jpn')
  await expect(languageRows(page).first()).toContainText('Japanese')
  await expect(languageRows(page).first()).not.toContainText('renamed')
})
