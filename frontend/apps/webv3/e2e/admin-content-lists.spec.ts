import { adminHydrated, documentLink, proveBranch, unique } from './admin-content-helpers'
import { admin, api, expect, test, webv3 } from './logging-fixtures'

test('a stale content list link leads back to the first page of its namespace', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  await proveBranch(adminContext)
  const page = await adminContext.newPage()
  const namespace = `lists-${unique()}`
  await page.goto(`/admin/posts/${namespace}`)
  await expect(page.getByText('No posts in this namespace yet.')).toBeVisible()

  const title = 'Reading notes'
  const fixtures = {
    Posts: { title, slug: 'notes', content: 'Round recap' },
    Pages: { title, slug: 'notes', html: '<p>Round recap</p>' },
    Announcements: { title, content: 'Round recap', style: 'info', starts_at: '2025-01-01T00:00:00Z', ends_at: '2025-01-02T00:00:00Z' },
  }
  for (const [label, data] of Object.entries(fixtures)) {
    const collection = `${label.toLowerCase()}/${namespace}`
    const response = await adminContext.request.post(`${api}/content/${collection}`, { data })
    expect(response.ok(), `create ${label} fixture (${response.status()})`).toBe(true)
    const path = `/admin/${collection}`
    await page.goto(`${path}?page=99`)
    await adminHydrated(page)
    await expect(page.getByRole('heading', { name: 'This page is past the end of the list' })).toBeVisible()
    await page.getByRole('link', { name: 'Go to the first page' }).click()
    await expect(page).toHaveURL(`${webv3}${path}`)
    await expect(documentLink(page, label, title)).toBeVisible()
  }
})
