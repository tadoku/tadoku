import type { BrowserContext, Page, Request, Route } from '@playwright/test'
import {
  addTags,
  createLog,
  admin,
  amountInput,
  chooseLogAction,
  api,
  branch,
  expect,
  fillDraft,
  isSaveRequest,
  joinedContest,
  logActions,
  logDescription,
  openForm,
  reader,
  logFormAlert,
  saveButton,
  sessionCookie,
  test,
  webv3,
} from './logging-fixtures'

const estimate = (page: Page) => page.getByText(/^Estimated score:/).getByRole('strong')
const timeSpent = (page: Page) => page.getByLabel(/^Time spent/)
const description = (page: Page) => page.getByLabel(/^Description/)
const saveChanges = (page: Page) => page.getByRole('button', { name: 'Save', exact: true })
const isPreviewRequest = (request: Request) => request.method() === 'GET' && request.url().includes('_serverFn')

async function createReadingLog(page: Page, text: string, amount = '5') {
  await openForm(page)
  await fillDraft(page, amount, text)
  return createLog(page)
}

async function readRecord(context: BrowserContext, id: string) {
  const response = await context.request.get(`${api}/immersion/logs/${id}`)
  expect(response.headers()['x-dev-selected']).toBe(branch)
  return response
}

/** The API's own estimate for the draft the form shows, formatted as saved scores are. */
async function apiEstimate(page: Page, context: BrowserContext, body: Record<string, unknown>) {
  const response = await context.request.post(`${api}/immersion/logs/score-preview`, { data: body })
  expect(response.status()).toBe(200)
  const { platform } = await response.json() as { platform: { score: number } }
  return new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(platform.score)
}

test('owner edits a saved log, sees the estimate and the persisted change after reload', async ({ page, readerContext }, testInfo) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  const id = await createReadingLog(page, `edit-before-${Date.now()}`)
  const before = await (await readRecord(readerContext, id)).json()

  await chooseLogAction(page, 'Edit log')
  await expect(page).toHaveURL(`${webv3}/logs/${id}/edit`)
  await expect(saveChanges(page)).toBeEnabled({ timeout: 15_000 })
  // The activity can't change on an edit, so the form states it instead of offering a control.
  await expect(page.getByText(`${before.language.name} · ${before.activity.name}`, { exact: true })).toBeVisible()
  await expect(page.getByLabel('Activity', { exact: true })).toHaveCount(0)
  await expect(amountInput(page)).toHaveValue('5')
  await expect(page.getByLabel('Unit', { exact: true })).toHaveValue(before.unit_key)
  await expect(page.getByRole('group', { name: 'Contests' })).toHaveCount(0)

  const text = `edit-after-${Date.now()}`
  await amountInput(page).fill('12')
  await timeSpent(page).fill('30')
  await description(page).fill(text)
  await addTags(page, ['Edited', 'e2e'])
  const expected = await apiEstimate(page, readerContext, {
    language_code: before.language.code,
    activity_id: before.activity.id,
    amount: 12,
    unit_key: before.unit_key,
    duration_seconds: 1800,
    tags: ['edited', 'e2e'],
  })
  await expect(estimate(page)).toHaveText(expected)
  // A screen reader announces the label with the number, not the changed number alone.
  const live = page.getByText(/^Estimated score:/)
  await expect(live).toHaveAttribute('aria-atomic', 'true')
  await expect(live).toHaveAttribute('aria-live', 'polite')
  await page.screenshot({ path: testInfo.outputPath('edit-form.png'), fullPage: true })

  let saves = 0
  page.on('request', request => { if (isSaveRequest(request)) saves++ })
  await saveChanges(page).click()
  await expect(page).toHaveURL(`${webv3}/logs/${id}`)
  await expect(logDescription(page)).toHaveText(text)
  await page.reload()
  await expect(logDescription(page)).toHaveText(text)
  await expect(page.getByText(`12 ${before.unit_name.toLowerCase()}s`, { exact: true })).toBeVisible()
  await expect(page.getByText('30 min', { exact: true })).toBeVisible()
  expect(saves).toBe(1)

  const after = await (await readRecord(readerContext, id)).json()
  expect(after).toMatchObject({ id, description: text, amount: 12, duration_seconds: 1800, unit_key: before.unit_key })
  expect([...after.tags].sort()).toEqual(['e2e', 'edited'])
  expect(after.language.code).toBe(before.language.code)
  expect(after.activity.id).toBe(before.activity.id)
  expect(after.registrations.map((registration: { contest_id: string }) => registration.contest_id))
    .toEqual(before.registrations.map((registration: { contest_id: string }) => registration.contest_id))
  await testInfo.attach('edited-record', { body: JSON.stringify({ before, after }, null, 2), contentType: 'application/json' })
})

for (const [activity, activityId] of [['Reading', 1], ['Writing', 3]] as const) {
  test(`editing a time-only ${activity} log preserves its duration without an amount`, async ({ page, readerContext }, testInfo) => {
    test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
    const data = { language_code: 'jpn', activity_id: activityId, duration_seconds: 1200, tags: [] }
    const created = await readerContext.request.post(`${api}/immersion/logs`, { data })
    expect(created.status()).toBe(200)
    const { id } = await created.json()
    await page.goto(`/logs/${id}`)
    await expect(page.getByText('20 min', { exact: true })).toBeVisible()
    await expect(page.getByText('Amount', { exact: true })).toHaveCount(0)

    await chooseLogAction(page, 'Edit log')
    await expect(saveChanges(page)).toBeEnabled({ timeout: 15_000 })
    await expect(page.getByRole('spinbutton', { name: /^Amount/ })).toHaveValue('')
    await expect(estimate(page)).toHaveText(await apiEstimate(page, readerContext, data))
    await timeSpent(page).fill('0')
    await saveChanges(page).click()
    await expect(timeSpent(page)).toBeFocused()
    await timeSpent(page).fill('20')
    const amount = page.getByRole('spinbutton', { name: /^Amount/ })
    let saves = 0
    page.on('request', request => { if (isSaveRequest(request)) saves++ })
    await amount.pressSequentially('1e')
    expect(await amount.evaluate((input: HTMLInputElement) => input.validity.badInput)).toBe(true)
    await saveChanges(page).click()
    await page.screenshot({ path: testInfo.outputPath('amount-after-save.png') })
    await expect(amount).toHaveAccessibleDescription('Enter an amount.')
    expect(saves).toBe(0)
    await expect(amount).toBeFocused()
    await amount.press('ControlOrMeta+a')
    await amount.press('Backspace')
    await expect(amount).not.toHaveAttribute('aria-invalid', 'true')
    const text = `edited-${activity}-${Date.now()}`
    await description(page).fill(text)
    await saveChanges(page).click()
    await expect(page).toHaveURL(`${webv3}/logs/${id}`)
    await page.reload()
    await expect(logDescription(page)).toHaveText(text)
    await expect(page.getByText('20 min', { exact: true })).toBeVisible()
    await expect(page.getByText('Amount', { exact: true })).toHaveCount(0)
  })
}

test('a new Reading log still requires an amount when time is filled in', async ({ readerContext }) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  const page = await readerContext.newPage()
  await openForm(page)
  await page.getByLabel('Language', { exact: true }).selectOption('jpn')
  await page.getByLabel('Activity', { exact: true }).selectOption({ label: 'Reading' })
  await timeSpent(page).fill('20')
  await saveButton(page).click()
  await expect(amountInput(page)).toBeFocused()
  await expect(logFormAlert(page).first()).toBeVisible()
})

test('owner changes the language of a log submitted to no contest', async ({ page, readerContext }, testInfo) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  const id = await createReadingLog(page, `edit-language-${Date.now()}`)
  const before = await (await readRecord(readerContext, id)).json()
  expect(before.registrations ?? []).toEqual([])

  await page.goto(`/logs/${id}/edit`)
  await expect(saveChanges(page)).toBeEnabled({ timeout: 15_000 })
  const language = page.getByLabel('Language', { exact: true })
  await expect(language).toHaveValue(before.language.code)
  const options = await language.locator('option').evaluateAll(nodes => nodes.map(node => (node as HTMLOptionElement).value))
  const target = options.find(code => code !== before.language.code)!
  // Every language offers Reading's units, so the chosen unit and its amount keep their meaning.
  const unit = page.getByLabel('Unit', { exact: true })
  await unit.selectOption('sentences')
  await language.selectOption(target)
  await expect(unit).toHaveValue('sentences')
  await timeSpent(page).fill('30')
  await page.screenshot({ path: testInfo.outputPath('edit-language.png'), fullPage: true })
  await saveChanges(page).click()
  await expect(page).toHaveURL(`${webv3}/logs/${id}`)

  const after = await (await readRecord(readerContext, id)).json()
  expect(after.language.code).toBe(target)
  expect(after).toMatchObject({ id, amount: before.amount, unit_key: 'sentences', activity: before.activity, description: before.description })
  await testInfo.attach('language-change', { body: JSON.stringify({ before, after }, null, 2), contentType: 'application/json' })

  await page.goto(`/logs/${id}/edit`)
  await expect(saveChanges(page)).toBeEnabled({ timeout: 15_000 })
  await expect(unit).toHaveValue('sentences')
  await expect(timeSpent(page)).toHaveValue('30')
})

test('a log submitted to a contest keeps its language: the edit form offers no language control', async ({ page, readerContext, adminContext }) => {
  test.skip(!webv3 || !api || !reader.email || !admin.email, 'Set both development fixture identities')
  await joinedContest(adminContext, readerContext)
  await openForm(page)
  await page.getByLabel('Language', { exact: true }).selectOption('jpn')
  await page.getByLabel('Activity', { exact: true }).selectOption({ label: 'Reading' })
  await fillDraft(page, '6', `edit-attached-${Date.now()}`)
  const id = await createLog(page)
  await page.goto(`/logs/${id}/contests?preselect=1`)
  const save = page.getByRole('button', { name: 'Save submissions', exact: true })
  await expect(save).toBeEnabled({ timeout: 15_000 })
  await save.click()
  await expect(page).toHaveURL(`${webv3}/logs/${id}`)
  const before = await (await readRecord(readerContext, id)).json()
  expect(before.registrations.length).toBeGreaterThan(0)

  await page.goto(`/logs/${id}/edit`)
  await expect(saveChanges(page)).toBeEnabled({ timeout: 15_000 })
  await expect(page.getByLabel('Language', { exact: true })).toHaveCount(0)
  await expect(page.getByText(`Japanese · ${before.activity.name}`, { exact: true })).toBeVisible()

  const refused = await readerContext.request.put(`${api}/immersion/logs/${id}`, {
    data: { language_code: 'eng', amount: before.amount, unit_key: before.unit_key, tags: [] },
  })
  expect(refused.status()).toBe(400)
  expect((await (await readRecord(readerContext, id)).json()).language.code).toBe('jpn')
})

test('editing only the description keeps a comma tag and a 50-character Japanese tag', async ({ page, readerContext }) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  const id = await createReadingLog(page, `edit-comma-${Date.now()}`)
  const before = await (await readRecord(readerContext, id)).json()
  const tags = ['reading, fiction', '本'.repeat(50)]
  const changed = await readerContext.request.put(`${api}/immersion/logs/${id}`, {
    data: { amount: before.amount, unit_key: before.unit_key, tags, description: before.description },
  })
  expect(changed.status()).toBe(200)

  await page.goto(`/logs/${id}/edit`)
  await expect(saveChanges(page)).toBeEnabled({ timeout: 15_000 })
  const text = `edit-comma-after-${Date.now()}`
  await description(page).fill(text)
  await saveChanges(page).click()
  await expect(logDescription(page)).toHaveText(text)

  expect((await (await readRecord(readerContext, id)).json()).tags).toEqual(tags)
})

// As in the API, time spent has no daily cap.
test('a timed log longer than a day saves from the form, and its tags change on edit', async ({ page, readerContext }) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  await openForm(page)
  await page.getByLabel('Activity', { exact: true }).selectOption({ label: 'Listening' })
  await page.getByLabel('Language', { exact: true }).selectOption('jpn')
  await timeSpent(page).fill('1500')
  await description(page).fill(`long-timed-${Date.now()}`)
  const id = await createLog(page)
  expect((await (await readRecord(readerContext, id)).json()).duration_seconds).toBe(90_000)

  await page.goto(`/logs/${id}/edit`)
  await expect(saveChanges(page)).toBeEnabled({ timeout: 15_000 })
  await expect(timeSpent(page)).toHaveValue('1500')
  await addTags(page, ['marathon'])
  await saveChanges(page).click()
  await expect(page).toHaveURL(`${webv3}/logs/${id}`)

  expect(await (await readRecord(readerContext, id)).json()).toMatchObject({ duration_seconds: 90_000, tags: ['marathon'] })
})

test('a timed log longer than a day saved through the API opens valid and keeps its time', async ({ page, readerContext }) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  const created = await readerContext.request.post(`${api}/immersion/logs`, {
    data: { language_code: 'jpn', activity_id: 2, duration_seconds: 100_000, tags: [], description: `long-api-${Date.now()}` },
  })
  expect(created.status()).toBe(200)
  const { id } = await created.json() as { id: string }

  await page.goto(`/logs/${id}/edit`)
  await expect(saveChanges(page)).toBeEnabled({ timeout: 15_000 })
  await addTags(page, ['marathon'])
  await saveChanges(page).click()
  await expect(page).toHaveURL(`${webv3}/logs/${id}`)

  expect(await (await readRecord(readerContext, id)).json()).toMatchObject({ duration_seconds: 100_000, tags: ['marathon'] })
})

test('an expired session keeps the edit and changes nothing', async ({ page, readerContext }) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  const id = await createReadingLog(page, `edit-expired-${Date.now()}`)
  const before = await (await readRecord(readerContext, id)).json()
  await page.goto(`/logs/${id}/edit`)
  await expect(saveChanges(page)).toBeEnabled({ timeout: 15_000 })
  await amountInput(page).fill('21')
  await readerContext.addCookies([{ ...await sessionCookie(readerContext), value: 'expired' }])

  const [save] = await Promise.all([
    page.waitForResponse(response => isSaveRequest(response.request())),
    saveChanges(page).click(),
  ])
  await save.finished()
  await expect(logFormAlert(page)).toContainText('Your session ended')
  await expect(amountInput(page)).toHaveValue('21')
  await expect(page).toHaveURL(`${webv3}/logs/${id}/edit`)
  expect((await (await page.request.get(`${api}/immersion/logs/${id}`)).json()).amount).toBe(before.amount)
})

test('owner deletes a log after confirming, and its detail is gone', async ({ page, readerContext }, testInfo) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  const id = await createReadingLog(page, `delete-${Date.now()}`)
  const { user_id: userId } = await (await readRecord(readerContext, id)).json()
  const dialog = page.getByRole('dialog', { name: 'Delete this log?' })

  await chooseLogAction(page, 'Delete log')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Keep log' })).toBeFocused()
  await expect(dialog).toHaveAccessibleDescription(/You can’t undo this\./)
  await page.screenshot({ path: testInfo.outputPath('delete-confirmation.png'), fullPage: true })
  await dialog.getByRole('button', { name: 'Keep log' }).click()
  await expect(dialog).toBeHidden()
  expect((await readRecord(readerContext, id)).status()).toBe(200)

  await chooseLogAction(page, 'Delete log')
  await page.route('**/*', route => isSaveRequest(route.request()) ? route.abort() : route.fallback())
  const confirm = dialog.getByRole('button', { name: 'Delete log', exact: true })
  await confirm.press('Enter')
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(confirm).toBeFocused()
  await page.unroute('**/*')
  await page.keyboard.press('Enter')
  await page.waitForURL(new RegExp(`/profile/${userId}/statistics`), { waitUntil: 'commit' })

  expect((await readRecord(readerContext, id)).status()).toBe(404)
  await page.goto(`${webv3}/logs/${id}`)
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
})

test('visitors see no owner actions and cannot open the edit page for another learner\'s log', async ({ readerContext, adminContext, browser }) => {
  test.skip(!webv3 || !api || !reader.email || !admin.email, 'Set both development fixture identities')
  const adminPage = await adminContext.newPage()
  const description = `visitor-${Date.now()}`
  const id = await createReadingLog(adminPage, description)
  await expect(logActions(adminPage)).toBeVisible()

  const readerPage = await readerContext.newPage()
  await readerPage.goto(`/logs/${id}`)
  await expect(logDescription(readerPage)).toHaveText(description)
  await expect(logActions(readerPage)).toHaveCount(0)
  await readerPage.goto(`/logs/${id}/edit`)
  await expect(readerPage.getByRole('heading', { name: 'This is someone else\'s record' })).toBeVisible()
  await expect(saveChanges(readerPage)).toHaveCount(0)

  const anonymous = await browser.newContext({ baseURL: webv3 })
  try {
    const anonymousPage = await anonymous.newPage()
    await anonymousPage.goto(`/logs/${id}`)
    await expect(logDescription(anonymousPage)).toHaveText(description)
    await expect(logActions(anonymousPage)).toHaveCount(0)
    await anonymousPage.goto(`/logs/${id}/edit`)
    await expect(anonymousPage.getByRole('heading', { name: 'Sign in to edit activity' })).toBeVisible()
  } finally {
    await anonymous.close()
  }
})

test('score preview shows the API estimate, and a dash while incomplete or failed', async ({ page, readerContext }, testInfo) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  await page.setViewportSize({ width: 1280, height: 900 })
  await openForm(page)
  await expect(estimate(page)).toHaveText('—')
  const left = async () => (await page.getByText(/^Estimated score:/).boundingBox())!.x
  await page.evaluate(() => document.fonts.ready)
  const resting = await left()
  const body = async (amount: number) => ({
    language_code: await page.getByLabel('Language', { exact: true }).inputValue(),
    activity_id: Number(await page.getByLabel('Activity', { exact: true }).inputValue()),
    amount,
    unit_key: await page.getByLabel('Unit', { exact: true }).inputValue(),
    tags: [],
  })

  await amountInput(page).fill('7')
  await expect(estimate(page)).toHaveText(await apiEstimate(page, readerContext, await body(7)))
  expect(await left(), 'the estimate keeps its place when a score appears').toBe(resting)
  await amountInput(page).fill('70000')
  await expect(estimate(page)).toHaveText(await apiEstimate(page, readerContext, await body(70_000)))
  expect(await left(), 'the estimate keeps its place as the score grows').toBe(resting)

  await page.route('**/*', route => isPreviewRequest(route.request()) ? route.abort() : route.continue())
  await amountInput(page).fill('8')
  await expect(estimate(page)).toHaveText('—')
  await page.unroute('**/*')

  const preview = page.waitForRequest(isPreviewRequest)
  await amountInput(page).fill('9')
  const path = new URL((await preview).url()).pathname
  await expect(estimate(page)).toHaveText(await apiEstimate(page, readerContext, await body(9)))
  await amountInput(page).fill('')
  await expect(estimate(page)).toHaveText('—')

  let hold!: (route: Route) => void
  const pending = new Promise<Route>(resolve => { hold = resolve })
  await page.route(url => url.pathname === path, hold, { times: 1 })
  await amountInput(page).fill('10')
  expect(await estimate(page).innerText()).toBe('—')
  const request = await pending
  await page.screenshot({ path: testInfo.outputPath('pending-score.png'), fullPage: true })
  expect(await estimate(page).innerText()).toBe('—')
  await request.continue()
  await expect(estimate(page)).toHaveText(await apiEstimate(page, readerContext, await body(10)))
})
