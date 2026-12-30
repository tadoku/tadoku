import { adminHydrated, documentLink, proveBranch, publishing, titleBox, unique } from './admin-content-helpers'
import { admin, api, expect, test, webv3 } from './logging-fixtures'

for (const label of ['Posts', 'Pages']) {
  test(`${label} opens the selected draft even when its ID is another document’s slug`, async ({ adminContext, request }, testInfo) => {
    test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
    await proveBranch(adminContext)
    const collection = `${label.toLowerCase()}/edit-${unique()}`
    const url = `${api}/content/${collection}`
    const body = label === 'Posts' ? { content: 'Reading notes' } : { html: '<p>Reading notes</p>' }
    const draft = await adminContext.request.post(url, { data: { ...body, slug: 'draft', title: 'Selected draft' } })
    expect(draft.status()).toBe(201)
    const { id } = await draft.json() as { id: string }
    const published = await adminContext.request.post(url, {
      data: { ...body, slug: id, title: 'Published article', published_at: '2025-01-01T00:00:00Z' },
    })
    expect(published.status()).toBe(201)

    const page = await adminContext.newPage()
    await page.goto(`/admin/${collection}`)
    await adminHydrated(page)
    await documentLink(page, label, 'Selected draft').click()
    await expect(page).toHaveURL(`${webv3}/admin/${collection}/${id}`)
    await expect(titleBox(page)).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath('editor.png') })
    await expect(titleBox(page)).toHaveValue('Selected draft')
    await titleBox(page).fill('Edited draft')
    await publishing(page).getByRole('button', { name: 'Save draft' }).click()
    await expect(documentLink(page, label, 'Edited draft')).toBeVisible()
    await page.reload()
    await expect(titleBox(page)).toHaveValue('Edited draft')
    const publicRead = await request.get(`${url}/${id}`)
    expect(await publicRead.json()).toMatchObject({ id: (await published.json()).id, title: 'Published article' })
  })
}

test('a stale content list link leads back to the first page of its namespace', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  await proveBranch(adminContext)
  const page = await adminContext.newPage()
  const namespace = `Lists-${unique()}`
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
