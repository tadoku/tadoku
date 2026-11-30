import type { Page } from '@playwright/test'
import { admin, api, branch, expect, reader, test, webv3 } from './logging-fixtures'

const adminHydrated = (page: Page) =>
  expect(page.locator('header [aria-haspopup="menu"]')).toBeAttached({ timeout: 15_000 })

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
const editor = (page: Page, name: RegExp) => page.getByRole('textbox', { name })
const publishing = (page: Page) => page.getByRole('region', { name: 'Publishing' })

/** Replaces CodeMirror's document the way a person does: select everything, then type. */
async function typeContent(page: Page, name: RegExp, text: string) {
  const box = editor(page, name)
  await box.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText(text)
}

async function proveBranch(context: { request: { get: (url: string) => Promise<{ headers: () => Record<string, string> }> } }) {
  // Writes go to this branch's tenant only.
  expect((await context.request.get(`${api}/authz/current-user/role`)).headers()['x-dev-selected']).toBe(branch)
}

test('a page goes from draft to published, keeps its versions, restores one and is deleted', async ({ adminContext, readerContext }) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development fixture credentials')
  test.setTimeout(90_000)
  await proveBranch(adminContext)
  const run = unique()
  const page = await adminContext.newPage()
  await page.goto('/admin/pages/tadoku')
  await adminHydrated(page)
  await expect(page.getByRole('navigation', { name: 'Admin sections' }).getByRole('link', { name: 'Pages', exact: true }))
    .toHaveAttribute('aria-current', 'page')

  await page.getByRole('link', { name: 'New page' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'New page' })).toBeVisible()
  await expect(publishing(page).getByText('Not saved yet')).toBeVisible()
  // The panel sits beside the form, above the preview, so saving stays in reach on a wide screen.
  await expect.poll(async () => {
    const [form, panel, preview] = await Promise.all([
      page.getByRole('textbox', { name: 'Title' }).boundingBox(),
      publishing(page).boundingBox(),
      page.getByRole('region', { name: 'Preview' }).boundingBox(),
    ])
    return panel!.x > form!.x + form!.width && panel!.y + panel!.height <= preview!.y
  }, { message: 'the panel is beside the form and above the preview' }).toBe(true)
  await publishing(page).getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByText('Enter a title.')).toBeVisible()
  await page.getByRole('textbox', { name: 'Title' }).fill(`Webv3 page ${run}`)
  await expect(page.getByRole('textbox', { name: 'Slug' })).toHaveValue(`webv3-page-${run}`)
  await typeContent(page, /^Content/, `<p>First body ${run}</p><img src="x" onerror="window.pwned=1">`)
  await expect(page.getByRole('region', { name: 'Preview' }).getByText(`First body ${run}`)).toBeVisible()
  await publishing(page).getByRole('button', { name: 'Save draft' }).click()

  await expect(page).toHaveURL(/\/admin\/pages\/tadoku\/[0-9a-f-]{36}$/)
  await expect(page.getByRole('heading', { level: 1, name: `Webv3 page ${run}` })).toBeVisible()
  await expect(page.getByText('Draft', { exact: true })).toBeVisible()
  const preview = page.getByRole('article', { name: 'Page preview' })
  await expect(preview.getByText(`First body ${run}`)).toBeVisible()
  await expect(preview.locator('img')).not.toHaveAttribute('onerror')
  expect(await page.evaluate(() => (window as { pwned?: number }).pwned)).toBeUndefined()

  const reading = await readerContext.newPage()
  expect((await reading.goto(`/pages/webv3-page-${run}`))?.status(), 'a draft is not public').toBe(404)
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  await expect(page.getByText('Published', { exact: true })).toBeVisible()
  // Publishing stamps the browser's time, which may run a moment ahead of the API's.
  await expect.poll(async () => (await reading.goto(`/pages/webv3-page-${run}`))?.status(), { message: 'the published page is public', timeout: 15_000 })
    .toBe(200)
  await expect(reading.getByText(`First body ${run}`)).toBeVisible()

  await page.getByRole('link', { name: 'Edit', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Edit page' })).toBeVisible()
  await page.getByRole('textbox', { name: 'Title' }).fill(`Webv3 page ${run} renamed`)
  await expect(page.getByRole('textbox', { name: 'Slug' }), 'a saved slug stays').toHaveValue(`webv3-page-${run}`)
  await expect(publishing(page).getByText('Published', { exact: true })).toBeVisible()
  await expect(publishing(page).getByText(/^Last saved /)).toBeVisible()
  await expect(page.getByRole('link', { name: 'Cancel' }), 'the back link replaces Cancel').toHaveCount(0)
  await publishing(page).getByRole('button', { name: 'Update published page' }).click()
  await expect(page.getByRole('heading', { level: 1, name: `Webv3 page ${run} renamed` })).toBeVisible()

  const history = page.getByRole('region', { name: 'Version history' })
  // Creating and renaming each saved a version; wait for the list to show the rename's.
  await expect.poll(() => history.getByRole('button').count()).toBeGreaterThanOrEqual(2)
  const oldest = history.getByRole('button').last()
  await oldest.click()
  await expect(page.getByRole('heading', { level: 1, name: new RegExp(`^Webv3 page ${run} \\(version \\d+\\)$`) })).toBeVisible()
  await page.getByRole('button', { name: 'Restore this version' }).click()
  await expect(page.getByRole('heading', { level: 1, name: `Webv3 page ${run}` })).toBeVisible()
  await page.reload()
  await adminHydrated(page)
  await expect(page.getByRole('heading', { level: 1, name: `Webv3 page ${run}` })).toBeVisible()

  await page.getByRole('link', { name: 'Edit', exact: true }).click()
  await publishing(page).getByRole('button', { name: 'Delete page' }).click()
  await page.getByRole('dialog', { name: 'Delete page' }).getByRole('button', { name: 'Delete' }).click()
  await expect(page).toHaveURL(`${webv3}/admin/pages/tadoku`)
  await expect(page.getByRole('link', { name: `Webv3 page ${run}` })).toHaveCount(0)
  expect((await reading.goto(`/pages/webv3-page-${run}`))?.status(), 'a deleted page is gone').toBe(404)
})

test('a post is formatted, scheduled, and its slug must be unique', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  test.setTimeout(90_000)
  await proveBranch(adminContext)
  const run = unique()
  const page = await adminContext.newPage()
  await page.goto('/admin/posts/tadoku/new')
  await adminHydrated(page)

  await page.getByRole('textbox', { name: 'Title' }).fill(`Webv3 post ${run}`)
  const slug = page.getByRole('textbox', { name: 'Slug', exact: true })
  const remake = page.getByRole('button', { name: 'Make slug from title' })
  await expect(page.getByText('Lowercase, used in the address.')).toHaveCount(0)
  await expect.poll(async () => {
    const [field, button] = await Promise.all([slug.boundingBox(), remake.boundingBox()])
    return button!.x > field!.x && button!.x + button!.width <= field!.x + field!.width
      && button!.y >= field!.y && button!.y + button!.height <= field!.y + field!.height
  }, { message: 'the slug button sits inside the slug input' }).toBe(true)
  await slug.fill('hand-typed')
  await remake.click()
  await expect(slug).toHaveValue(`webv3-post-${run}`)
  await typeContent(page, /^Content/, `# Heading ${run}\n\n* first\n* second`)
  await page.getByRole('button', { name: 'Format' }).click()
  await expect(editor(page, /^Content/)).toContainText('- first')
  await expect(page.getByRole('region', { name: 'Preview' }).getByRole('heading', { name: `Heading ${run}` })).toBeVisible()
  await publishing(page).getByLabel('Publish at (UTC)').fill('2099-01-01T09:00')
  await publishing(page).getByRole('button', { name: 'Schedule' }).click()
  await expect(page.getByText('Scheduled', { exact: true })).toBeVisible()
  const created = page.url()

  await page.goto('/admin/posts/tadoku/new')
  await adminHydrated(page)
  await page.getByRole('textbox', { name: 'Title' }).fill(`Webv3 post ${run}`)
  await typeContent(page, /^Content/, 'Another body')
  await publishing(page).getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByRole('alert')).toHaveText('Another post in this namespace already uses this slug.')

  await page.goto(`${created}/edit`)
  await adminHydrated(page)
  await expect(publishing(page).getByText('Scheduled', { exact: true })).toBeVisible()
  await publishing(page).getByRole('button', { name: 'Delete post' }).click()
  await page.getByRole('dialog', { name: 'Delete post' }).getByRole('button', { name: 'Delete' }).click()
  await expect(page).toHaveURL(`${webv3}/admin/posts/tadoku`)
})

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

test('another namespace opens its own, empty list', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  await page.goto('/admin/posts/tadoku')
  await adminHydrated(page)
  await page.getByRole('textbox', { name: 'Namespace' }).fill('Not Valid')
  await page.getByRole('button', { name: 'Switch namespace' }).click()
  await expect(page.getByText('Use lowercase letters, digits and hyphens.')).toBeVisible()
  const namespace = `empty-${unique()}`
  await page.getByRole('textbox', { name: 'Namespace' }).fill(namespace)
  await page.getByRole('button', { name: 'Switch namespace' }).click()
  await expect(page).toHaveURL(`${webv3}/admin/posts/${namespace}`)
  await expect(page.getByText('No posts in this namespace yet.')).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Admin sections' }).getByRole('link', { name: 'Posts', exact: true }))
    .toHaveAttribute('aria-current', 'page')
})
