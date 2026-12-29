import {
  adminHydrated,
  adminSections,
  changeStatus,
  deleteOpen,
  documentLink,
  documents,
  draftPost,
  editor,
  expectRowStatus,
  fits,
  namespaceButton,
  namespaceList,
  preview,
  proveBranch,
  publishAt,
  publishing,
  slugBox,
  statusRow,
  titleBox,
  toasted,
  toasts,
  typeContent,
  unique,
} from './admin-content-helpers'
import { admin, api, expect, reader, test, webv3 } from './logging-fixtures'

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
  // A new page is an untitled draft with two save actions, the address's Edit and nothing to delete.
  await expect(statusRow(page).getByText('Draft', { exact: true })).toBeVisible()
  await expect(publishing(page).getByText('/pages/untitled', { exact: true })).toBeVisible()
  await expect(publishing(page).getByRole('button')).toHaveText(['Save draft', 'Publish', 'Edit'])
  // The publishing panel is the inspector, beside the editor on a wide screen.
  await expect.poll(async () => {
    const [title, panel] = await Promise.all([titleBox(page).boundingBox(), publishing(page).boundingBox()])
    return panel!.x >= title!.x + title!.width
  }, { message: 'the panel is beside the editor' }).toBe(true)
  await publishing(page).getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByText('Enter a title.')).toBeVisible()
  await expect(titleBox(page)).toBeFocused()
  // The empty slug opens as an input that says so.
  await expect(publishing(page).getByText('Enter a slug.')).toBeVisible()
  await titleBox(page).fill(`Webv3 page ${run}`)
  await expect(slugBox(page)).toHaveValue(`webv3-page-${run}`)
  await slugBox(page).fill(`webv3-page-${run}#3`)
  await slugBox(page).press('Enter')
  const slug = publishing(page).getByText(`/pages/webv3-page-${run}#3`, { exact: true })
  await expect(slug).toBeVisible()
  await typeContent(page, /^Content/, `<p>First body ${run}</p><img src="x" onerror="window.pwned=1">`)
  await expect(preview(page).getByText(`First body ${run}`)).toBeVisible()
  await publishing(page).getByRole('button', { name: 'Save draft' }).click()

  await expect(page).toHaveURL(/\/admin\/pages\/tadoku\/[0-9a-f-]{36}$/)
  const listed = documentLink(page, 'Pages', `Webv3 page ${run}`)
  await expect(listed).toHaveAttribute('aria-current', 'page')
  await expectRowStatus(listed, 'Draft')
  await expect(publishing(page).getByText('Draft', { exact: true })).toBeVisible()
  await expect(titleBox(page)).toHaveValue(`Webv3 page ${run}`)
  await expect(preview(page).getByText(`First body ${run}`)).toBeVisible()
  await expect(preview(page).locator('img')).not.toHaveAttribute('onerror')
  expect(await page.evaluate(() => (window as { pwned?: number }).pwned)).toBeUndefined()

  const reading = await readerContext.newPage()
  expect((await reading.goto(`/pages/webv3-page-${run}%233`))?.status(), 'a draft is not public').toBe(404)
  await publishing(page).getByRole('button', { name: 'Publish', exact: true }).click()
  await expect(statusRow(page).getByText('Published', { exact: true })).toBeVisible()
  await expect(statusRow(page).getByText(/^Since \d{1,2} \S+ \d{4}$/)).toBeVisible()
  await expect(publishing(page).getByRole('button', { name: 'Publish', exact: true })).toHaveCount(0)
  await expect(statusRow(page).getByRole('button')).toHaveText(['Unpublish'])
  await expectRowStatus(listed, 'Published')
  await expect(publishing(page).getByRole('link', { name: `/pages/webv3-page-${run}#3` })).toHaveAttribute('href', `/pages/webv3-page-${run}%233`)
  await expect.poll(async () => (await reading.goto(`/pages/webv3-page-${run}%233`))?.status(), { message: 'the published page is public', timeout: 15_000 })
    .toBe(200)
  await expect(reading.getByText(`First body ${run}`)).toBeVisible()

  await titleBox(page).fill(`Webv3 page ${run} renamed`)
  await expect(slug, 'a saved slug stays').toBeVisible()
  await publishing(page).getByRole('button', { name: 'Save changes' }).click()
  await expect(toasted(page, 'Saved.')).toBeVisible()
  await expect(documentLink(page, 'Pages', `Webv3 page ${run} renamed`)).toHaveAttribute('aria-current', 'page')

  // Creating and renaming each saved a version; restoring the oldest saves it at once.
  await page.getByRole('tab', { name: 'Versions' }).click()
  const history = page.getByRole('region', { name: 'Version history' })
  await expect.poll(() => history.getByRole('button').count()).toBeGreaterThanOrEqual(2)
  await expect(titleBox(page)).toBeHidden()
  await history.getByRole('button').last().click()
  await expect(page.getByRole('region', { name: /^Version \d+$/ }).getByRole('heading', { name: `Webv3 page ${run}` })).toBeVisible()
  await page.getByRole('button', { name: 'Restore this version' }).click()
  await expect(titleBox(page)).toHaveValue(`Webv3 page ${run}`)
  await expect(documentLink(page, 'Pages', `Webv3 page ${run}`)).toHaveAttribute('aria-current', 'page')
  await expectRowStatus(listed, 'Published')
  await page.reload()
  await adminHydrated(page)
  await expect(titleBox(page)).toHaveValue(`Webv3 page ${run}`)
  await expectRowStatus(listed, 'Published')

  await deleteOpen(page, 'page')
  await expect(page).toHaveURL(`${webv3}/admin/pages/tadoku`)
  await expect(documentLink(page, 'Pages', `Webv3 page ${run}`)).toHaveCount(0)
  expect((await reading.goto(`/pages/webv3-page-${run}%233`))?.status(), 'a deleted page is gone').toBe(404)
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

  // The slug follows the title until it is edited by hand, and can be made from the title again while editing.
  await titleBox(page).fill(`Webv3 post ${run}`)
  await expect(publishing(page).getByText(`/blog/posts/webv3-post-${run}`, { exact: true })).toBeVisible()
  await publishing(page).getByRole('button', { name: 'Edit address' }).click()
  await expect(slugBox(page)).toBeFocused()
  const remake = publishing(page).getByRole('button', { name: 'Make slug from title' })
  await expect.poll(async () => {
    const [field, button] = await Promise.all([slugBox(page).boundingBox(), remake.boundingBox()])
    return button!.x > field!.x && button!.x + button!.width <= field!.x + field!.width
      && button!.y >= field!.y && button!.y + button!.height <= field!.y + field!.height
  }, { message: 'the slug button sits inside the slug input' }).toBe(true)
  await slugBox(page).fill('hand-typed')
  await titleBox(page).fill(`Webv3 post ${run} retitled`)
  await expect(slugBox(page), 'a slug edited by hand stays').toHaveValue('hand-typed')
  await titleBox(page).fill(`Webv3 post ${run}`)
  await remake.click()
  await expect(slugBox(page)).toHaveValue(`webv3-post-${run}`)
  await slugBox(page).press('Enter')
  await expect(publishing(page).getByRole('button', { name: 'Edit address' })).toBeFocused()
  await expect(remake).toHaveCount(0)

  // Format sits in the editor pane’s header, not over the code.
  await typeContent(page, /^Content/, `# Heading ${run}\n\n* first\n* second`)
  const format = page.getByRole('button', { name: 'Format Markdown' })
  const [code, title, button] = await Promise.all([editor(page, /^Content/).boundingBox(), titleBox(page).boundingBox(), format.boundingBox()])
  expect(button!.x + button!.width, 'Format sits at the editor pane’s right edge').toBeGreaterThan(code!.x + code!.width - button!.width)
  expect(button!.y + button!.height, 'Format sits in the pane’s header, above the title').toBeLessThanOrEqual(title!.y)
  await expect(format).toHaveAttribute('title', 'Format Markdown')
  await format.click()
  await expect(editor(page, /^Content/)).toContainText('- first')
  await expect(preview(page).getByRole('heading', { name: `Heading ${run}` })).toBeVisible()
  const saveDraft = publishing(page).getByRole('button', { name: 'Save draft' })
  await titleBox(page).fill('A!')
  await saveDraft.click()
  await expect(publishing(page).getByText('Use at least 2 characters for the slug.')).toBeVisible()
  await expect(slugBox(page)).toHaveValue('a')
  await expect(slugBox(page)).toBeFocused()
  await titleBox(page).fill(`Webv3 post ${run}`)
  await expect(slugBox(page)).toHaveValue(`webv3-post-${run}`)
  await saveDraft.click()
  await expect(page).toHaveURL(/\/admin\/posts\/tadoku\/[0-9a-f-]{36}$/)

  // Scheduling asks for a time only once it is chosen, and needs one.
  await expect(publishAt(page)).toHaveCount(0)
  await expect(statusRow(page).getByRole('button')).toHaveText(['Schedule…'])
  await changeStatus(page, 'Schedule…')
  await expect(publishAt(page)).toBeFocused()
  await publishing(page).getByRole('button', { name: 'Schedule', exact: true }).click()
  await expect(publishing(page).getByText('Enter a date and time.')).toBeVisible()
  await publishAt(page).fill('2099-01-01T09:00')
  await publishing(page).getByRole('button', { name: 'Schedule', exact: true }).click()
  await expect(statusRow(page).getByText('Scheduled', { exact: true })).toBeVisible()
  await expect(statusRow(page).getByText('Goes live 1 Jan 2099, 09:00 UTC', { exact: true })).toBeVisible()
  await expect(publishAt(page)).toHaveCount(0)
  await expect(publishing(page).getByRole('button', { name: 'Save changes' })).toBeVisible()
  await expect(publishing(page).getByRole('link'), 'a scheduled post isn’t on the site yet').toHaveCount(0)

  // A scheduled post publishes now or unschedules; Undo restores the time, and Cancel drops a new one.
  await expect(statusRow(page).getByRole('button')).toHaveText(['Publish now', 'Unschedule'])
  await changeStatus(page, 'Unschedule')
  await expect(statusRow(page).getByText('Draft', { exact: true })).toBeVisible()
  await toasts(page).getByRole('button', { name: 'Undo' }).first().click()
  await expect(statusRow(page).getByText('Goes live 1 Jan 2099, 09:00 UTC', { exact: true })).toBeVisible()
  await changeStatus(page, 'Unschedule')
  await expect(statusRow(page).getByText('Draft', { exact: true })).toBeVisible()
  await changeStatus(page, 'Schedule…')
  await publishing(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(publishAt(page)).toHaveCount(0)
  await changeStatus(page, 'Schedule…')
  await publishAt(page).fill('2099-01-01T09:00')
  await publishAt(page).press('Enter')
  await expect(statusRow(page).getByText('Scheduled', { exact: true })).toBeVisible({ timeout: 15_000 })
  const created = page.url()

  await page.getByRole('link', { name: 'New post' }).click()
  await expect(page).toHaveURL(`${webv3}/admin/posts/tadoku/new`)
  await expect(titleBox(page)).toHaveValue('')
  await titleBox(page).fill(`Webv3 post ${run}`)
  await typeContent(page, /^Content/, 'Another body')
  await saveDraft.press('Enter')
  await expect(page.getByRole('alert')).toHaveText('Another post in this namespace already uses this slug.')
  await expect(saveDraft).toBeFocused()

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
  // A browser that never expanded the admin sections sees them on the icon rail.
  await expect(adminSections(page).getByRole('button', { name: 'Expand sidebar' })).toBeVisible()

  // Wide: Write and Versions, with the preview beside the editor and following what is typed, and Format over the code.
  await expect(page.getByRole('tab')).toHaveText(['Write', 'Versions'])
  await expect(page.getByRole('button', { name: 'Format Markdown' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Write' })).toHaveAttribute('aria-selected', 'true')
  await titleBox(page).fill(`Webv3 split ${run} draft`)
  await expect(preview(page).getByText(`Webv3 split ${run} draft`)).toBeVisible()
  const [title, shown] = await Promise.all([titleBox(page).boundingBox(), preview(page).boundingBox()])
  expect(shown!.x, 'the preview is beside the editor').toBeGreaterThanOrEqual(title!.x + title!.width)

  // Narrower, the editor is under 900px wide: Edit, Preview and Versions, one at a time, keeping what was typed.
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(page.getByRole('tab')).toHaveText(['Edit', 'Preview', 'Versions'])
  await expect(page.getByRole('tab', { name: 'Edit' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('button', { name: 'Format Markdown' })).toBeVisible()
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
  await expect(toasted(page, 'Saved.')).toBeVisible()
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
  await expect(page.getByRole('button', { name: 'Format Markdown' })).toBeVisible()
  await expect(publishing(page)).toBeVisible()
  expect(await fits(page), 'the post fits 390px').toBe(true)

  await page.getByRole('link', { name: 'Posts', exact: true }).filter({ visible: true }).first().click()
  await expect(page).toHaveURL(`${webv3}/admin/posts/tadoku`)
  await documentLink(page, 'Posts', `Webv3 phone ${run}`).click()
  await expect(page).toHaveURL(`${webv3}${item}`)
  await expect(titleBox(page)).toHaveValue(`Webv3 phone ${run}`)
  await page.goto(`${item}?page=2`)
  await adminHydrated(page)
  await expect(page.getByRole('link', { name: 'Posts', exact: true }).filter({ visible: true }).first(), 'the way back keeps the list’s page')
    .toHaveAttribute('href', '/admin/posts/tadoku?page=2')
  await deleteOpen(page, 'post')
  await expect(page).toHaveURL(`${webv3}/admin/posts/tadoku`)
})
