import type { BrowserContext, Page } from '@playwright/test'
import {
  adminHydrated,
  documentLink,
  documents,
  fits,
  preview,
  proveBranch,
  publishing,
  statusRow,
  titleBox,
  toasted,
  typeContent,
  unique,
} from './admin-content-helpers'
import { admin, api, expect, reader, test, webv3 } from './logging-fixtures'
import { serverFunctionIds } from './server-function-ids'

const hour = 3_600_000
/** A `datetime-local` value, read as UTC, `offset` from now. */
const field = (offset: number) => new Date(Date.now() + offset).toISOString().slice(0, 16)
const announcementLink = (page: Page, title: string) => documentLink(page, 'Announcements', title)

/** Creates an announcement through the API that members see only a month from now, and returns its editor's address. */
async function futureAnnouncement(context: BrowserContext, title: string) {
  const created = await context.request.post(`${api}/content/announcements/tadoku`, {
    data: {
      title,
      content: `Content of ${title}`,
      style: 'info',
      href: null,
      starts_at: new Date(Date.now() + 720 * hour).toISOString(),
      ends_at: new Date(Date.now() + 744 * hour).toISOString(),
    },
  })
  expect(created.ok(), `announcement creation answered ${created.status()}`).toBe(true)
  return `/admin/announcements/tadoku/${(await created.json() as { id: string }).id}`
}

test('an announcement shows to members while it runs, keeps its edits and stops once deleted', async ({ adminContext, readerContext }) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development fixture credentials')
  test.setTimeout(90_000)
  await proveBranch(adminContext)
  const run = unique()
  const title = `Webv3 announcement ${run}`
  const page = await adminContext.newPage()
  await page.goto('/admin/announcements/tadoku')
  await adminHydrated(page)
  await expect(page.getByRole('heading', { name: 'Select an announcement' })).toBeVisible()
  await page.getByRole('link', { name: 'New announcement' }).click()
  await expect(page).toHaveURL(`${webv3}/admin/announcements/tadoku/new`)

  await titleBox(page).fill(title)
  await expect(statusRow(page).getByText('Not saved yet')).toBeVisible()
  await publishing(page).getByLabel('Style').selectOption('warning')
  await publishing(page).getByLabel('Starts at (UTC)').fill(field(-hour))
  await publishing(page).getByLabel('Ends at (UTC)').fill(field(-2 * hour))
  await typeContent(page, /^Content/, `Banner ${run}`)
  await publishing(page).getByRole('button', { name: 'Create announcement' }).click()
  await expect(page.getByText('It must end after it starts.')).toBeVisible()
  await publishing(page).getByLabel('Ends at (UTC)').fill(field(hour))
  const link = publishing(page).getByRole('textbox', { name: /^Link/ })
  await link.fill('http://example.com/plain')
  await expect(preview(page).getByText(`Banner ${run}`)).toBeVisible()
  await expect(preview(page).getByText('Learn more'), 'members get no link for plain HTTP').toHaveCount(0)
  await link.fill('/pages/manual')
  await expect(preview(page).getByText('Learn more')).toBeVisible()
  await publishing(page).getByRole('button', { name: 'Create announcement' }).click()

  // A new announcement's save lands on its editor, beside its row in the list.
  await expect(toasted(page, 'Created.')).toBeVisible()
  await expect(page).toHaveURL(/\/admin\/announcements\/tadoku\/[0-9a-f-]{36}$/)
  const item = new URL(page.url()).pathname
  await expect(announcementLink(page, title)).toHaveAccessibleName(new RegExp(`, Active$`))
  await expect(announcementLink(page, title)).toHaveAttribute('aria-current', 'page')
  await expect(statusRow(page).getByText('Active', { exact: true })).toBeVisible()
  await expect(statusRow(page).getByText(/^Started /)).toBeVisible()
  await expect(publishing(page).getByLabel('Starts at (UTC)'), 'a saved window shows as its times').toHaveCount(0)

  const reading = await readerContext.newPage()
  await reading.goto('/blog/1')
  await expect(reading.getByRole('main').getByRole('status').filter({ hasText: `Banner ${run}` })).toBeVisible()

  // Opening the blog can make Vite reload the editor in the other tab.
  await adminHydrated(page)
  // The window opens for editing and Cancel puts the saved times back.
  await statusRow(page).getByRole('button', { name: 'Edit window' }).click()
  await publishing(page).getByLabel('Ends at (UTC)').fill(field(3 * hour))
  await statusRow(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(statusRow(page).getByText(/^Ends /)).toBeVisible()

  await publishing(page).getByLabel('Style').selectOption('error')
  await publishing(page).getByRole('button', { name: 'Save changes' }).click()
  await expect(toasted(page, 'Saved.')).toBeVisible()
  await page.goto(`${item}/edit`)
  await expect(page, 'the old edit address opens the editor').toHaveURL(`${webv3}${item}`)
  await adminHydrated(page)
  await expect(publishing(page).getByLabel('Style')).toHaveValue('error')
  await expect(publishing(page).getByRole('textbox', { name: /^Link/ })).toHaveValue('/pages/manual')
  await expect(titleBox(page)).toHaveValue(title)

  await publishing(page).getByRole('button', { name: 'Delete announcement…' }).click()
  await page.getByRole('dialog', { name: `Delete “${title}”?` }).getByRole('button', { name: 'Delete announcement' }).click()
  await expect(page).toHaveURL(`${webv3}/admin/announcements/tadoku`)
  await expect(toasted(page, 'Deleted.')).toBeVisible()
  await expect(announcementLink(page, title)).toHaveCount(0)
  await reading.reload()
  await expect(reading.getByRole('main').getByRole('status').filter({ hasText: `Banner ${run}` })).toHaveCount(0)
})

test('the list and editor keep time through a delayed refresh and an unsaved edit', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  await proveBranch(adminContext)
  const title = `Webv3 window ${unique()}`
  const item = await futureAnnouncement(adminContext, title)
  const page = await adminContext.newPage()
  const status = async (name: string) => {
    await expect(statusRow(page).getByText(name, { exact: true })).toBeVisible()
    await expect(announcementLink(page, title)).toHaveAccessibleName(new RegExp(`, ${name}$`))
  }
  try {
    // The browser's wall clock is already past the end. Only elapsed time should advance the server clock.
    await page.clock.install({ time: new Date(Date.now() + 800 * hour) })
    await page.goto(item)
    await adminHydrated(page)
    await status('Scheduled')
    // Hold the real list response across most of the wait. Applying its read time on arrival would restart the wait.
    const ids = serverFunctionIds('src/lib/admin-announcements.ts', 'getAnnouncements')
    await page.route(url => ids.some(id => url.pathname.endsWith(`/_serverFn/${id}`)), async route => {
      const response = await route.fetch()
      await page.clock.fastForward(400 * hour)
      await route.fulfill({ response })
    }, { times: 1 })
    await page.clock.fastForward(100 * hour)
    await publishing(page).getByLabel('Style').selectOption('warning')
    await publishing(page).getByRole('button', { name: 'Save changes' }).click()
    await expect(toasted(page, 'Saved.')).toBeVisible()
    await status('Scheduled')
    await page.clock.fastForward(221 * hour)
    await titleBox(page).fill(`${title} edited`)
    await status('Active')
    await page.clock.fastForward(24 * hour)
    await status('Ended')
    await expect(titleBox(page)).toHaveValue(`${title} edited`)
  } finally {
    await adminContext.request.delete(`${api}/content/announcements/tadoku/${item.split('/').pop()}`)
  }
})

test('a fresh list read advances both statuses after a suspended tab resumes', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  await proveBranch(adminContext)
  const title = `Webv3 suspended ${unique()}`
  const item = await futureAnnouncement(adminContext, title)
  const url = `${api}/content/announcements/tadoku/${item.split('/').pop()}`
  const page = await adminContext.newPage()
  try {
    // Freeze elapsed time while the server continues running.
    await page.clock.install({ time: new Date(Date.now() - hour) })
    await page.clock.pauseAt(Date.now())
    await page.goto(item)
    await adminHydrated(page)
    await expect(statusRow(page).getByText('Scheduled', { exact: true })).toBeVisible()
    await titleBox(page).fill(`${title} edited`)
    const current = await (await adminContext.request.get(url)).json() as Record<string, unknown>
    const changed = await adminContext.request.put(url, {
      data: { ...current, title: `${title} live`, content: 'Now live', starts_at: new Date().toISOString() },
    })
    expect(changed.ok()).toBe(true)
    // Make the reads stale without advancing the tab's monotonic clock.
    await page.clock.setSystemTime(Date.now() + 60_000)
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
    // Let both reads render before checking the window, whichever comes back first.
    await expect.poll(async () => {
      await page.clock.runFor(1)
      return await announcementLink(page, `${title} live`).isVisible() && await preview(page).getByText('Now live').isVisible()
    }).toBe(true)
    await expect(announcementLink(page, `${title} live`)).toHaveAccessibleName(/, Active$/)
    await expect(statusRow(page).getByText('Active', { exact: true })).toBeVisible()
    await expect(titleBox(page)).toHaveValue(`${title} edited`)
  } finally {
    await adminContext.request.delete(url)
  }
})

test('leaving an announcement with unsaved changes asks first', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  test.setTimeout(60_000)
  await proveBranch(adminContext)
  const title = `Webv3 unsaved announcement ${unique()}`
  const item = await futureAnnouncement(adminContext, title)
  const page = await adminContext.newPage()
  try {
    await page.goto(item)
    await adminHydrated(page)
    await titleBox(page).fill(`${title} edited`)
    await page.getByRole('link', { name: 'New announcement' }).click()
    const prompt = page.getByRole('dialog', { name: 'Discard unsaved changes?' })
    await prompt.getByRole('button', { name: 'Keep editing' }).click()
    await expect(page).toHaveURL(`${webv3}${item}`)
    await expect(titleBox(page)).toHaveValue(`${title} edited`)
    await page.getByRole('link', { name: 'New announcement' }).click()
    await prompt.getByRole('button', { name: 'Discard changes' }).click()
    await expect(page).toHaveURL(`${webv3}/admin/announcements/tadoku/new`)
  } finally {
    await adminContext.request.delete(`${api}/content/announcements/tadoku/${item.split('/').pop()}`)
  }
})

test('a style-only save keeps a newer window, title and link after saving surrounding spaces', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  test.setTimeout(90_000)
  await proveBranch(adminContext)
  const title = `Webv3 window ${unique()}`
  const item = await futureAnnouncement(adminContext, title)
  const url = `${api}/content/announcements/tadoku/${item.split('/').pop()}`
  const endsAt = new Date(Date.now() + 800 * hour)
  endsAt.setUTCSeconds(0, 0)
  const page = await adminContext.newPage()
  try {
    await page.clock.install()
    await page.goto(item)
    await adminHydrated(page)
    const link = publishing(page).getByRole('textbox', { name: /^Link/ })
    await titleBox(page).fill(` ${title} renamed `)
    // URL inputs already strip ordinary spaces. A nonbreaking space reaches the form.
    await link.fill('/blog/1\u00a0')
    await publishing(page).getByRole('button', { name: 'Save changes' }).click()
    await expect(toasted(page, 'Saved.')).toBeVisible()
    await expect(titleBox(page)).toHaveValue(`${title} renamed`)
    await expect(link).toHaveValue('/blog/1')
    const opened = await statusRow(page).innerText()
    const current = await (await adminContext.request.get(url)).json() as Record<string, unknown>
    const elsewhere = { title: `${title} elsewhere`, href: '/pages/manual' }
    const changed = await adminContext.request.put(url, { data: { ...current, ...elsewhere, ends_at: endsAt.toISOString() } })
    expect(changed.ok(), `the other administrator's change answered ${changed.status()}`).toBe(true)
    // The editor's read goes stale after 30 seconds and refreshes when the page regains focus.
    await page.clock.fastForward(31_000)
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
    await expect(statusRow(page)).not.toHaveText(opened, { useInnerText: true, timeout: 15_000 })
    await expect(titleBox(page)).toHaveValue(elsewhere.title)
    await expect(link).toHaveValue(elsewhere.href)
    // Opening the window starts from the refreshed one.
    await publishing(page).getByRole('button', { name: 'Edit window' }).click()
    await expect(publishing(page).getByLabel('Ends at (UTC)')).toHaveValue(endsAt.toISOString().slice(0, 16))
    await publishing(page).getByRole('button', { name: 'Cancel' }).click()
    await publishing(page).getByLabel('Style').selectOption('warning')
    await publishing(page).getByRole('button', { name: 'Save changes' }).click()
    await expect(toasted(page, 'Saved.')).toBeVisible()
    const saved = await (await adminContext.request.get(url)).json() as Record<string, string>
    expect(saved).toMatchObject({ ...elsewhere, style: 'warning' })
    expect(Date.parse(saved.ends_at)).toBe(endsAt.getTime())
  } finally {
    await adminContext.request.delete(url)
  }
})

test('an open editor takes up a change made elsewhere, keeps its own edits and saves both', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  test.setTimeout(90_000)
  await proveBranch(adminContext)
  const title = `Webv3 refill ${unique()}`
  const item = await futureAnnouncement(adminContext, title)
  const url = `${api}/content/announcements/tadoku/${item.split('/').pop()}`
  const page = await adminContext.newPage()
  try {
    await page.clock.install()
    await page.goto(item)
    await adminHydrated(page)
    await titleBox(page).fill(`${title} renamed`)
    await statusRow(page).getByRole('button', { name: 'Edit window' }).click()
    const endsAt = field(900 * hour)
    await publishing(page).getByLabel('Ends at (UTC)').fill(endsAt)
    const current = await (await adminContext.request.get(url)).json() as Record<string, unknown>
    const elsewhere = { title: `${title} elsewhere`, content: `Newer ${title}`, href: '/pages/manual' }
    const startsAt = new Date(Date.now() + 700 * hour)
    startsAt.setUTCSeconds(0, 0)
    const changed = await adminContext.request.put(url, { data: { ...current, ...elsewhere, starts_at: startsAt.toISOString() } })
    expect(changed.ok(), `the other administrator's change answered ${changed.status()}`).toBe(true)
    // The editor's read goes stale after 30 seconds and refreshes when the page regains focus.
    await page.clock.fastForward(31_000)
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
    await expect(preview(page).getByText(elsewhere.content)).toBeVisible({ timeout: 15_000 })
    await expect(publishing(page).getByRole('textbox', { name: /^Link/ })).toHaveValue(elsewhere.href)
    await expect(publishing(page).getByLabel('Starts at (UTC)')).toHaveValue(startsAt.toISOString().slice(0, 16))
    await expect(titleBox(page), 'a field with an unsaved edit keeps it').toHaveValue(`${title} renamed`)
    await expect(publishing(page).getByLabel('Ends at (UTC)'), 'a time being edited stays').toHaveValue(endsAt)
    await publishing(page).getByLabel('Style').selectOption('warning')
    await publishing(page).getByRole('button', { name: 'Save changes' }).click()
    await expect(toasted(page, 'Saved.')).toBeVisible()
    const saved = await (await adminContext.request.get(url)).json() as Record<string, string>
    expect(saved).toMatchObject({ ...elsewhere, title: `${title} renamed`, style: 'warning' })
    expect(Date.parse(saved.starts_at)).toBe(startsAt.getTime())
    expect(Date.parse(saved.ends_at)).toBe(Date.parse(`${endsAt}Z`))
  } finally {
    await adminContext.request.delete(url)
  }
})

test('on a phone the list and an announcement are separate pages, with a way back', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  test.setTimeout(60_000)
  await proveBranch(adminContext)
  const title = `Webv3 phone announcement ${unique()}`
  const item = await futureAnnouncement(adminContext, title)
  const page = await adminContext.newPage()
  try {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/admin/announcements/tadoku')
    await adminHydrated(page)
    await expect(page.getByRole('heading', { level: 1, name: 'Announcements' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Select an announcement' })).toBeHidden()
    expect(await fits(page), 'the list fits 390px').toBe(true)

    await announcementLink(page, title).click()
    await expect(page).toHaveURL(`${webv3}${item}`)
    await expect(documents(page, 'Announcements')).toBeHidden()
    await expect(titleBox(page)).toHaveValue(title)
    await expect(statusRow(page).getByText('Scheduled', { exact: true })).toBeVisible()
    expect(await fits(page), 'the announcement fits 390px').toBe(true)

    await page.getByRole('link', { name: 'Announcements', exact: true }).filter({ visible: true }).first().click()
    await expect(page).toHaveURL(`${webv3}/admin/announcements/tadoku`)
    await page.goto(`${item}?page=2`)
    await adminHydrated(page)
    await expect(page.getByRole('link', { name: 'Announcements', exact: true }).filter({ visible: true }).first(), 'the way back keeps the list’s page')
      .toHaveAttribute('href', '/admin/announcements/tadoku?page=2')
  } finally {
    await adminContext.request.delete(`${api}/content/announcements/tadoku/${item.split('/').pop()}`)
  }
})
