import { adminHydrated, deleteOpen, preview, proveBranch, titleBox, unique } from './admin-content-helpers'
import { admin, api, expect, reader, test, webv3 } from './logging-fixtures'

test('editor tabs, chosen version and history page survive Back, Forward and reload, and account changes drop drafts', async ({ adminContext, readerContext }) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development fixture credentials')
  test.setTimeout(120_000)
  await proveBranch(adminContext)
  const run = unique()
  const namespace = `urls-${run}`
  const slug = `history-${run}`
  const created = await adminContext.request.post(`${api}/content/posts/${namespace}`, {
    data: { slug, title: `Version 1 ${run}`, content: `Body 1 ${run}` },
  })
  expect(created.status()).toBe(201)
  const { id } = await created.json() as { id: string }
  for (let version = 2; version <= 12; version++) {
    const updated = await adminContext.request.put(`${api}/content/posts/${namespace}/${id}`, {
      data: { slug, title: `Version ${version} ${run}`, content: `Body ${version} ${run}` },
    })
    expect(updated.ok(), `version ${version} (${updated.status()})`).toBe(true)
  }

  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/admin/posts/${namespace}/${id}`)
  await adminHydrated(page)
  await expect(titleBox(page)).toHaveValue(`Version 12 ${run}`)

  // Draft edits stay out of the address while Back and Forward switch between Edit and Preview.
  const unsavedTitle = `Unsaved draft ${run}`
  await titleBox(page).fill(unsavedTitle)
  await page.getByRole('tab', { name: 'Preview' }).click()
  await expect(page).toHaveURL(url => url.searchParams.get('tab') === 'preview' && !url.href.includes('Unsaved'))
  await expect(preview(page).getByText(unsavedTitle)).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(url => !url.searchParams.has('tab'))
  await expect(titleBox(page)).toHaveValue(unsavedTitle)
  await page.goForward()
  await expect(page).toHaveURL(url => url.searchParams.get('tab') === 'preview')
  await expect(preview(page).getByText(unsavedTitle)).toBeVisible()
  await page.reload()
  await adminHydrated(page)
  await expect(page.getByRole('tab', { name: 'Preview' })).toHaveAttribute('aria-selected', 'true')
  await expect(preview(page).getByText(`Version 12 ${run}`)).toBeVisible()

  // Version history page and chosen version move with the URL across Back, Forward and reload.
  await page.getByRole('tab', { name: 'Versions' }).click()
  await expect(page).toHaveURL(url => url.searchParams.get('tab') === 'versions')
  const history = page.getByRole('region', { name: 'Version history' })
  const versionView = page.getByRole('region', { name: /^Version \d+$/ })
  await expect(history.getByText('1 / 2')).toBeVisible()
  await history.getByRole('button', { name: 'Older' }).click()
  await expect(page).toHaveURL(url => url.searchParams.get('tab') === 'versions' && url.searchParams.get('versionsPage') === '2')
  await expect(history.getByText('2 / 2')).toBeVisible()
  await history.getByRole('button', { name: /^Version 1\b/ }).click()
  await expect(page).toHaveURL(url =>
    url.searchParams.get('tab') === 'versions'
    && url.searchParams.get('versionsPage') === '2'
    && url.searchParams.get('version') === '1',
  )
  await expect(versionView.getByRole('heading', { name: `Version 1 ${run}` })).toBeVisible()

  await page.reload()
  await adminHydrated(page)
  await expect(page.getByRole('tab', { name: 'Versions' })).toHaveAttribute('aria-selected', 'true')
  await expect(history.getByText('2 / 2')).toBeVisible()
  await expect(versionView.getByRole('heading', { name: `Version 1 ${run}` })).toBeVisible()

  await page.goBack()
  await expect(page).toHaveURL(url => url.searchParams.get('versionsPage') === '2' && !url.searchParams.has('version'))
  await expect(versionView.getByRole('heading', { name: `Version 12 ${run}` })).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(url => url.searchParams.get('tab') === 'versions' && !url.searchParams.has('versionsPage'))
  await expect(history.getByText('1 / 2')).toBeVisible()
  await page.goForward()
  await page.goForward()
  await expect(history.getByText('2 / 2')).toBeVisible()
  await expect(versionView.getByRole('heading', { name: `Version 1 ${run}` })).toBeVisible()

  // Switching away from an admin account drops private admin content and any unsaved draft.
  const adminCookies = await adminContext.cookies()
  const readerCookies = await readerContext.cookies()
  const switchContext = await page.context().browser()!.newContext({ baseURL: webv3 })
  try {
    await switchContext.addCookies(adminCookies)
    const adminPage = await switchContext.newPage()
    await adminPage.setViewportSize({ width: 1440, height: 900 })
    await adminPage.clock.install()
    await adminPage.goto(`/admin/posts/${namespace}/${id}`)
    await adminHydrated(adminPage)
    await titleBox(adminPage).fill(`Private draft ${run}`)
    await switchContext.clearCookies({ name: /^tadoku_session/ })
    await switchContext.addCookies(readerCookies)
    await adminPage.clock.fastForward(31_000)
    await adminPage.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
    await expect(adminPage.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible({ timeout: 15_000 })
    await expect(adminPage.getByText(`Private draft ${run}`)).toHaveCount(0)

    await switchContext.clearCookies({ name: /^tadoku_session/ })
    await switchContext.addCookies(adminCookies)
    await adminPage.clock.fastForward(31_000)
    await adminPage.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
    await expect(titleBox(adminPage)).toHaveValue(`Version 12 ${run}`, { timeout: 15_000 })
  } finally {
    await switchContext.close()
  }

  await page.getByRole('tab', { name: 'Edit' }).click()
  await deleteOpen(page, 'post')
  await expect(page).toHaveURL(`${webv3}/admin/posts/${namespace}`)
})
