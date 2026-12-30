import { adminHydrated, proveBranch, publishing, slugBox, titleBox, typeContent, unique } from './admin-content-helpers'
import { admin, api, expect, test, webv3 } from './logging-fixtures'

test('a one-character slug opens for correction without losing the draft', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  await proveBranch(adminContext)
  const page = await adminContext.newPage()
  const path = `/admin/posts/slugs-${unique()}`
  await page.goto(`${path}/new`)
  await adminHydrated(page)
  await titleBox(page).fill('A!')
  await typeContent(page, /^Content/, 'Weekend reading')
  const save = publishing(page).getByRole('button', { name: 'Save draft' })
  const error = publishing(page).getByText('Use at least 2 characters for the slug.')
  await save.click()
  await expect(error).toBeVisible()
  await expect(slugBox(page)).toHaveValue('a')
  await expect(slugBox(page)).toBeFocused()

  await slugBox(page).fill(' 📖 ')
  await save.click()
  await expect(error).toBeVisible()
  await expect(slugBox(page)).toBeFocused()
  await slugBox(page).fill('📖本')
  await save.click()
  await expect(page).toHaveURL(new RegExp(`${path}/[0-9a-f-]{36}$`))
  await page.reload()
  await adminHydrated(page)
  await expect(titleBox(page)).toHaveValue('A!')
  await expect(page.getByRole('textbox', { name: /^Content/ })).toContainText('Weekend reading')
  await expect(publishing(page).getByText('/blog/posts/📖本', { exact: true })).toBeVisible()
})

test('a page explains invalid slugs and saves the corrected draft at the Unicode limit', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  await proveBranch(adminContext)
  const page = await adminContext.newPage()
  const path = `/admin/pages/slugs-${unique()}`
  await page.goto(`${path}/new`)
  await adminHydrated(page)
  await titleBox(page).fill('Chapter one')
  await typeContent(page, /^Content/, 'Weekend reading')
  await publishing(page).getByRole('button', { name: 'Edit address' }).click()
  const save = publishing(page).getByRole('button', { name: 'Save draft' })
  const slug = slugBox(page)
  const limit = 'a'.repeat(199) + '📖'
  for (const [value, message] of [
    [limit + 'b', 'Use at most 200 characters for the slug.'],
    ['chapter/one', 'Remove slashes and backslashes from the slug.'],
    ['chapter\\one', 'Remove slashes and backslashes from the slug.'],
    [' .. ', 'The slug “..” is reserved.'],
  ]) {
    await slug.fill(value)
    await save.click()
    await expect(slug).toHaveAccessibleDescription(message)
    await expect(slug).toBeFocused()
    await expect(slug).toHaveValue(value)
  }

  await slug.fill(limit)
  await save.click()
  await expect(page).toHaveURL(new RegExp(`${path}/[0-9a-f-]{36}$`))
  await page.reload()
  await adminHydrated(page)
  await expect(titleBox(page)).toHaveValue('Chapter one')
  await expect(page.getByRole('textbox', { name: /^Content/ })).toContainText('Weekend reading')
  await expect(publishing(page).getByText(`/pages/${limit}`, { exact: true })).toBeVisible()
})
