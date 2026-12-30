import {
  adminHydrated,
  deleteOpen,
  draftPost,
  proveBranch,
  publishing,
  slugBox,
  titleBox,
  typeContent,
  unique,
} from './admin-content-helpers'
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

test('a new Tadoku page must use an address other than the Guide’s', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  await proveBranch(adminContext)
  const page = await adminContext.newPage()
  await page.goto('/admin/pages/tadoku/new')
  await adminHydrated(page)
  await titleBox(page).fill('Manual')
  await typeContent(page, /^Content/, '<p>Reading notes</p>')
  const publish = publishing(page).getByRole('button', { name: 'Publish', exact: true })
  await publish.click()
  await expect(publishing(page).getByText('The Guide already uses this address.')).toBeVisible()
  await expect(slugBox(page)).toBeFocused()

  const slug = `manual-${unique()}`
  await slugBox(page).fill(slug)
  await publish.click()
  await expect(publishing(page).getByRole('link', { name: `/pages/${slug}` })).toBeVisible()
  await expect(titleBox(page)).toHaveValue('Manual')

  await deleteOpen(page, 'page')
  await expect(page).toHaveURL(`${webv3}/admin/pages/tadoku`)
})

test('correcting a duplicate post slug leaves only the title error on save', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  await proveBranch(adminContext)
  const page = await adminContext.newPage()
  const namespace = `slugs-${unique()}`
  await draftPost(page, namespace, 'Chapter one', 'Original body')
  const path = `/admin/posts/${namespace}`
  await page.goto(`${path}/new`)
  await adminHydrated(page)
  await titleBox(page).fill('Chapter one')
  await typeContent(page, /^Content/, 'Revised body')
  const save = publishing(page).getByRole('button', { name: 'Save draft' })
  await save.click()
  const conflict = page.getByText('Another post in this namespace already uses this slug.')
  await expect(conflict).toBeVisible()
  await titleBox(page).fill('Chapter one!')
  await expect(publishing(page).getByText('/blog/posts/chapter-one', { exact: true })).toBeVisible()
  await expect(conflict).toBeVisible()

  await publishing(page).getByRole('button', { name: 'Edit address' }).click()
  await slugBox(page).fill('chapter-one-revised')
  await titleBox(page).fill('   ')
  await save.click()
  await expect(page.getByRole('alert')).toHaveText(['Enter a title.'])
  await titleBox(page).fill('Second edition')
  await save.click()
  await expect(page).toHaveURL(new RegExp(`${path}/[0-9a-f-]{36}$`))
  await page.reload()
  await adminHydrated(page)
  await expect(publishing(page).getByText('/blog/posts/chapter-one-revised', { exact: true })).toBeVisible()
  await expect(page.getByRole('textbox', { name: /^Content/ })).toContainText('Revised body')
})
