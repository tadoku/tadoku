import type { Page } from '@playwright/test'
import { admin, api, branch, expect, reader, test, webv3 } from './logging-fixtures'

const adminHydrated = (page: Page) =>
  expect(page.locator('header [aria-haspopup="menu"]')).toBeAttached({ timeout: 15_000 })

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
const editor = (page: Page, name: RegExp) => page.getByRole('textbox', { name })
const titleBox = (page: Page) => page.getByRole('textbox', { name: 'Title', exact: true })
const publishing = (page: Page) => page.getByRole('region', { name: 'Publishing' })
const dangerZone = (page: Page) => page.getByRole('region', { name: 'Danger zone' })
const preview = (page: Page) => page.getByRole('region', { name: 'Preview' })
const adminSections = (page: Page) => page.getByRole('navigation', { name: 'Admin sections' })
const documents = (page: Page, plural: string) => page.getByRole('list', { name: plural })
const documentLink = (page: Page, plural: string, title: string) =>
  documents(page, plural).getByRole('link', { name: new RegExp(`^${title}\\b`) })
const namespaceButton = (page: Page) => page.getByRole('button', { name: /^Namespace: / })
const namespaceList = (page: Page) => page.getByRole('list', { name: 'Namespaces' })
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)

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

/** Writes a new post in `namespace` from its list's New post action, saves it as a draft and returns its address. */
async function draftPost(page: Page, namespace: string, title: string, body: string) {
  await page.goto(`/admin/posts/${namespace}`)
  await adminHydrated(page)
  await page.getByRole('link', { name: 'New post' }).click()
  await expect(page).toHaveURL(`${webv3}/admin/posts/${namespace}/new`)
  await expect(publishing(page).getByText('Not saved yet')).toBeVisible()
  await titleBox(page).fill(title)
  await typeContent(page, /^Content/, body)
  await publishing(page).getByRole('button', { name: 'Save draft' }).click()
  await expect(page).toHaveURL(new RegExp(`/admin/posts/${namespace}/[0-9a-f-]{36}$`))
  return new URL(page.url()).pathname
}

async function deleteOpen(page: Page, kind: 'post' | 'page') {
  await dangerZone(page).getByRole('button', { name: `Delete ${kind}` }).click()
  await page.getByRole('dialog', { name: `Delete ${kind}` }).getByRole('button', { name: 'Delete' }).click()
}

test('a page goes from draft to published, keeps its versions, restores one and is deleted', async ({ adminContext, readerContext }) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development fixture credentials')
  test.setTimeout(90_000)
  await proveBranch(adminContext)
  const run = unique()
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.goto('/admin/pages/tadoku')
  await adminHydrated(page)
  await expect(adminSections(page).getByRole('link', { name: 'Pages', exact: true })).toHaveAttribute('aria-current', 'page')

  await page.getByRole('link', { name: 'New page' }).click()
  await expect(page).toHaveURL(`${webv3}/admin/pages/tadoku/new`)
  await expect(publishing(page).getByText('Not saved yet')).toBeVisible()
  // The publishing panel is the inspector, beside the editor on a wide screen.
  await expect.poll(async () => {
    const [title, panel] = await Promise.all([titleBox(page).boundingBox(), publishing(page).boundingBox()])
    return panel!.x >= title!.x + title!.width
  }, { message: 'the panel is beside the editor' }).toBe(true)
  await publishing(page).getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByText('Enter a title.')).toBeVisible()
  await titleBox(page).fill(`Webv3 page ${run}`)
  const slug = publishing(page).getByRole('textbox', { name: 'Slug', exact: true })
  await expect(slug).toHaveValue(`webv3-page-${run}`)
  await typeContent(page, /^Content/, `<p>First body ${run}</p><img src="x" onerror="window.pwned=1">`)
  await expect(preview(page).getByText(`First body ${run}`)).toBeVisible()
  await publishing(page).getByRole('button', { name: 'Save draft' }).click()

  await expect(page).toHaveURL(/\/admin\/pages\/tadoku\/[0-9a-f-]{36}$/)
  const listed = documentLink(page, 'Pages', `Webv3 page ${run}`)
  await expect(listed).toHaveAttribute('aria-current', 'page')
  await expect(listed.getByText('Draft', { exact: true })).toBeVisible()
  await expect(publishing(page).getByText('Draft', { exact: true })).toBeVisible()
  await expect(titleBox(page)).toHaveValue(`Webv3 page ${run}`)
  await expect(preview(page).getByText(`First body ${run}`)).toBeVisible()
  await expect(preview(page).locator('img')).not.toHaveAttribute('onerror')
  expect(await page.evaluate(() => (window as { pwned?: number }).pwned)).toBeUndefined()

  const reading = await readerContext.newPage()
  expect((await reading.goto(`/pages/webv3-page-${run}`))?.status(), 'a draft is not public').toBe(404)
  // Publishing now stamps the server's current time into the field.
  await publishing(page).getByRole('button', { name: 'Set to now' }).click()
  await publishing(page).getByRole('button', { name: 'Publish page' }).click()
  await expect(publishing(page).getByText('Published', { exact: true })).toBeVisible()
  await expect(listed.getByText('Published', { exact: true })).toBeVisible()
  await expect(publishing(page).getByRole('link', { name: /^View on site/ })).toHaveAttribute('href', `/pages/webv3-page-${run}`)
  await expect.poll(async () => (await reading.goto(`/pages/webv3-page-${run}`))?.status(), { message: 'the published page is public', timeout: 15_000 })
    .toBe(200)
  await expect(reading.getByText(`First body ${run}`)).toBeVisible()

  await titleBox(page).fill(`Webv3 page ${run} renamed`)
  await expect(slug, 'a saved slug stays').toHaveValue(`webv3-page-${run}`)
  await expect(publishing(page).getByText(/^Last saved /)).toBeVisible()
  await publishing(page).getByRole('button', { name: 'Update published page' }).click()
  await expect(publishing(page).getByText('Saved.', { exact: true })).toBeVisible()
  await expect(documentLink(page, 'Pages', `Webv3 page ${run} renamed`)).toHaveAttribute('aria-current', 'page')

  // Creating and renaming each saved a version; restoring the oldest puts it back in the editor to save.
  await page.getByRole('tab', { name: 'Versions' }).click()
  const history = page.getByRole('region', { name: 'Version history' })
  await expect.poll(() => history.getByRole('button').count()).toBeGreaterThanOrEqual(2)
  await expect(titleBox(page)).toBeHidden()
  await history.getByRole('button').last().click()
  await expect(page.getByRole('heading', { name: new RegExp(`^Webv3 page ${run} \\(version \\d+\\)$`) })).toBeVisible()
  await page.getByRole('button', { name: 'Restore this version' }).click()
  await expect(titleBox(page)).toHaveValue(`Webv3 page ${run}`)
  await publishing(page).getByRole('button', { name: 'Update published page' }).click()
  await expect(publishing(page).getByText('Saved.', { exact: true })).toBeVisible()
  await page.reload()
  await adminHydrated(page)
  await expect(titleBox(page)).toHaveValue(`Webv3 page ${run}`)

  await deleteOpen(page, 'page')
  await expect(page).toHaveURL(`${webv3}/admin/pages/tadoku`)
  await expect(documentLink(page, 'Pages', `Webv3 page ${run}`)).toHaveCount(0)
  expect((await reading.goto(`/pages/webv3-page-${run}`))?.status(), 'a deleted page is gone').toBe(404)
})

test('a post is formatted, scheduled, its slug must be unique, and its old edit address still opens it', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  test.setTimeout(90_000)
  await proveBranch(adminContext)
  const run = unique()
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.goto('/admin/posts/tadoku/new')
  await adminHydrated(page)

  await titleBox(page).fill(`Webv3 post ${run}`)
  const slug = publishing(page).getByRole('textbox', { name: 'Slug', exact: true })
  const remake = publishing(page).getByRole('button', { name: 'Make slug from title' })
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
  await expect(preview(page).getByRole('heading', { name: `Heading ${run}` })).toBeVisible()
  await publishing(page).getByLabel('Publish at (UTC)').fill('2099-01-01T09:00')
  await publishing(page).getByRole('button', { name: 'Schedule' }).click()
  await expect(page).toHaveURL(/\/admin\/posts\/tadoku\/[0-9a-f-]{36}$/)
  await expect(publishing(page).getByText('Scheduled', { exact: true })).toBeVisible()
  await expect(publishing(page).getByRole('link', { name: /^View on site/ }), 'a scheduled post isn’t on the site yet').toHaveCount(0)
  const created = page.url()

  await page.getByRole('link', { name: 'New post' }).click()
  await expect(page).toHaveURL(`${webv3}/admin/posts/tadoku/new`)
  await expect(titleBox(page)).toHaveValue('')
  await titleBox(page).fill(`Webv3 post ${run}`)
  await typeContent(page, /^Content/, 'Another body')
  await publishing(page).getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByRole('alert')).toHaveText('Another post in this namespace already uses this slug.')

  await page.goto(`${created}/edit`)
  await expect(page).toHaveURL(created)
  await adminHydrated(page)
  await expect(titleBox(page)).toHaveValue(`Webv3 post ${run}`)
  await expect(publishing(page).getByText('Scheduled', { exact: true })).toBeVisible()
  await deleteOpen(page, 'post')
  await expect(page).toHaveURL(`${webv3}/admin/posts/tadoku`)
})

test('the editor sets edit and preview side by side when it is wide, and as tabs when it isn’t', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  test.setTimeout(90_000)
  await proveBranch(adminContext)
  const run = unique()
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1920, height: 1080 })
  await draftPost(page, 'tadoku', `Webv3 split ${run}`, `Split body ${run}`)
  // The posts pages keep the admin sections on the icon rail.
  await expect(adminSections(page).getByRole('button', { name: /(Expand|Collapse) sidebar/ })).toHaveCount(0)

  // Wide: Write and Versions, with the preview beside the editor and following what is typed.
  await expect(page.getByRole('tab')).toHaveText(['Write', 'Versions'])
  await expect(page.getByRole('tab', { name: 'Write' })).toHaveAttribute('aria-selected', 'true')
  await titleBox(page).fill(`Webv3 split ${run} draft`)
  await expect(preview(page).getByText(`Webv3 split ${run} draft`)).toBeVisible()
  const [title, shown] = await Promise.all([titleBox(page).boundingBox(), preview(page).boundingBox()])
  expect(shown!.x, 'the preview is beside the editor').toBeGreaterThanOrEqual(title!.x + title!.width)

  // Narrower, the editor is under 900px wide: Edit, Preview and Versions, one at a time, keeping what was typed.
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(page.getByRole('tab')).toHaveText(['Edit', 'Preview', 'Versions'])
  await expect(page.getByRole('tab', { name: 'Edit' })).toHaveAttribute('aria-selected', 'true')
  await expect(preview(page)).toBeHidden()
  await page.getByRole('tab', { name: 'Preview' }).click()
  await expect(preview(page).getByText(`Webv3 split ${run} draft`)).toBeVisible()
  await expect(preview(page).getByText(`Split body ${run}`)).toBeVisible()
  await expect(titleBox(page)).toBeHidden()
  await page.getByRole('tab', { name: 'Edit' }).click()
  await expect(titleBox(page)).toHaveValue(`Webv3 split ${run} draft`)

  // Back to wide, a selected Preview shows as Write.
  await page.getByRole('tab', { name: 'Preview' }).click()
  await page.setViewportSize({ width: 1920, height: 1080 })
  await expect(page.getByRole('tab', { name: 'Write' })).toHaveAttribute('aria-selected', 'true')
  await expect(titleBox(page)).toBeVisible()

  await page.getByRole('tab', { name: 'Versions' }).click()
  await expect(page.getByRole('region', { name: 'Version history' }).getByRole('button')).toHaveCount(1)
  await expect(preview(page)).toBeHidden()
  await page.getByRole('tab', { name: 'Write' }).click()
  await deleteOpen(page, 'post')
  await expect(page).toHaveURL(`${webv3}/admin/posts/tadoku`)
})

test('the namespace picker lists namespaces with their counts, opens one that isn’t listed, and edits persist', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  test.setTimeout(90_000)
  await proveBranch(adminContext)
  const run = unique()
  const namespace = `ns-${run}`
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/admin/posts/tadoku')
  await adminHydrated(page)
  await expect(namespaceButton(page)).toHaveText(/tadoku/)
  await namespaceButton(page).click()
  await expect(namespaceButton(page)).toHaveAttribute('aria-expanded', 'true')
  await expect(namespaceList(page).getByRole('link', { name: /^tadoku \d+ posts?$/ })).toHaveAttribute('aria-current', 'page')

  const another = page.getByRole('textbox', { name: 'Open another namespace' })
  await another.fill('Not Valid')
  await page.getByRole('button', { name: 'Open', exact: true }).click()
  await expect(page.getByText('Use lowercase letters, digits and hyphens.')).toBeVisible()
  await another.fill(namespace)
  await page.getByRole('button', { name: 'Open', exact: true }).click()
  await expect(page).toHaveURL(`${webv3}/admin/posts/${namespace}`)
  await expect(page.getByText('No posts in this namespace yet.')).toBeVisible()
  await expect(adminSections(page).getByRole('link', { name: 'Posts', exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(namespaceButton(page)).toHaveAttribute('aria-expanded', 'false')
  await namespaceButton(page).click()
  await expect(namespaceList(page).getByRole('link', { name: `${namespace} 0 posts` })).toHaveAttribute('aria-current', 'page')

  // A post written there counts in the picker, and opens from the list to be edited.
  const item = await draftPost(page, namespace, `Webv3 picked ${run}`, `Picked body ${run}`)
  await namespaceButton(page).click()
  await expect(namespaceList(page).getByRole('link', { name: `${namespace} 1 post` })).toBeVisible()
  await namespaceButton(page).click()
  await page.goto(`/admin/posts/${namespace}`)
  await adminHydrated(page)
  await expect(page.getByRole('heading', { level: 1, name: 'Posts' })).toBeVisible()
  await documentLink(page, 'Posts', `Webv3 picked ${run}`).click()
  await expect(page).toHaveURL(`${webv3}${item}`)
  await titleBox(page).fill(`Webv3 picked ${run} edited`)
  await typeContent(page, /^Content/, `Edited body ${run}`)
  await publishing(page).getByRole('button', { name: 'Save draft' }).click()
  await expect(publishing(page).getByText('Saved.', { exact: true })).toBeVisible()
  await page.reload()
  await adminHydrated(page)
  await expect(titleBox(page)).toHaveValue(`Webv3 picked ${run} edited`)
  await expect(editor(page, /^Content/)).toContainText(`Edited body ${run}`)
  await expect(documentLink(page, 'Posts', `Webv3 picked ${run} edited`)).toHaveAttribute('aria-current', 'page')

  await namespaceButton(page).click()
  await namespaceList(page).getByRole('link', { name: /^tadoku \d+ posts?$/ }).click()
  await expect(page).toHaveURL(`${webv3}/admin/posts/tadoku`)
  await page.goto(item)
  await adminHydrated(page)
  await deleteOpen(page, 'post')
  await expect(page).toHaveURL(`${webv3}/admin/posts/${namespace}`)
})

test('on a phone the list and a post are separate pages, with a way back', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  test.setTimeout(90_000)
  await proveBranch(adminContext)
  const run = unique()
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/admin/posts/tadoku')
  await adminHydrated(page)
  await expect(page.getByRole('heading', { level: 1, name: 'Posts' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Select a post' })).toBeHidden()
  expect(await fits(page), 'the list fits 390px').toBe(true)

  const item = await draftPost(page, 'tadoku', `Webv3 phone ${run}`, `Phone body ${run}`)
  await expect(documents(page, 'Posts')).toBeHidden()
  await expect(page.getByRole('tab')).toHaveText(['Edit', 'Preview', 'Versions'])
  await expect(publishing(page)).toBeVisible()
  expect(await fits(page), 'the post fits 390px').toBe(true)

  await page.getByRole('link', { name: 'Posts', exact: true }).filter({ visible: true }).first().click()
  await expect(page).toHaveURL(`${webv3}/admin/posts/tadoku`)
  await documentLink(page, 'Posts', `Webv3 phone ${run}`).click()
  await expect(page).toHaveURL(`${webv3}${item}`)
  await expect(titleBox(page)).toHaveValue(`Webv3 phone ${run}`)
  await deleteOpen(page, 'post')
  await expect(page).toHaveURL(`${webv3}/admin/posts/tadoku`)
})
