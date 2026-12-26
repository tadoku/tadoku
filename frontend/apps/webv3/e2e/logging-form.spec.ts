import type { Browser, BrowserContext, Locator, Page } from '@playwright/test'
import {
  addTags,
  amountInput,
  api,
  branch,
  chooseLogAction,
  contestStepUrl,
  createLog,
  expect,
  fillDraft,
  isSaveRequest,
  openForm,
  reader,
  saveButton,
  savedLogId,
  savedLogUrl,
  statValue,
  test,
  webv3,
} from './logging-fixtures'
import { score } from './standings'

const tagsInput = (page: Page) => page.getByRole('combobox', { name: /^Tags \(/ })
const chip = (page: Page, tag: string) => page.getByRole('button', { name: `Remove ${tag}`, exact: true })
const language = (page: Page) => page.getByLabel('Language', { exact: true })
const activity = (page: Page) => page.getByLabel('Activity', { exact: true })
// Required for timed activities, when its label also shows the required mark.
const timeSpent = (page: Page) => page.getByRole('spinbutton', { name: /^Time spent/ })

function fitsViewport(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
}

async function record(context: BrowserContext, id: string) {
  const response = await context.request.get(`${api}/immersion/logs/${id}`)
  expect(response.headers()['x-dev-selected']).toBe(branch)
  return response.json()
}

/** The form as the server renders it for this browser's cookies, which is what the browser paints first. */
async function expectFirstPaint(browser: Browser, context: BrowserContext, languageCode: string, activityName: 'Reading' | 'Listening') {
  const scriptless = await browser.newContext({ baseURL: webv3, javaScriptEnabled: false })
  try {
    await scriptless.addCookies(await context.cookies())
    const page = await scriptless.newPage()
    await page.goto('/logs/new')
    await expect(activity(page).locator('option:checked')).toHaveText(activityName)
    await expect(language(page)).toHaveValue(languageCode)
    await expect(timeSpent(page)).toBeVisible()
    await expect(amountInput(page)).toHaveCount(activityName === 'Listening' ? 0 : 1)
  } finally {
    await scriptless.close()
  }
}

test('tags are chips with the viewer\'s own tags and usage counts suggested by the API', async ({ page, readerContext }) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  const tag = `sugg${Date.now()}`
  await openForm(page)
  await expect(page.getByRole('link', { name: 'Cancel', exact: true })).toHaveAttribute('href', '/')
  await amountInput(page).fill('2')
  await addTags(page, [tag, 'dropped'])
  await expect(tagsInput(page)).toHaveAccessibleDescription(`Chosen: ${tag}, dropped`)
  await tagsInput(page).press('Backspace')
  await expect(page.getByRole('status').filter({ hasText: 'Chosen:' })).toHaveText(`Chosen: ${tag}`)
  await expect(chip(page, tag)).toBeVisible()
  const first = await createLog(page)
  expect((await record(readerContext, first)).tags).toEqual([tag])

  await openForm(page)
  await amountInput(page).fill('3')
  await tagsInput(page).pressSequentially(tag.slice(0, -2))
  const suggestion = page.getByRole('option', { name: `${tag} (1×)`, exact: true })
  // Only the API knows the count.
  await expect(suggestion).toBeVisible()
  await suggestion.click()
  await expect(chip(page, tag)).toBeVisible()
  await expect(tagsInput(page)).toHaveValue('')

  const second = await createLog(page)
  expect((await record(readerContext, second)).tags).toEqual([tag])
})

test('Add stays highlighted when tag suggestions arrive before Enter', async ({ newcomer }) => {
  const page = await newcomer.context.newPage()
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route(url => url.pathname.includes('/_serverFn/') && url.search.includes('query'), async route => {
    await pending
    await route.continue()
  })
  await openForm(page)
  const input = tagsInput(page)
  await input.fill('pod')
  await input.press('ArrowUp')
  const add = page.getByRole('option', { name: 'Add “pod”' })
  await expect(input).toHaveAttribute('aria-activedescendant', (await add.getAttribute('id'))!)
  release()
  await expect(page.getByRole('option', { name: 'podcast' })).toBeVisible()
  await expect(input).toHaveAttribute('aria-activedescendant', (await add.getAttribute('id'))!)
  await input.press('Enter')
  await expect(chip(page, 'pod')).toBeVisible()
})

for (const action of ['Tab', 'the matching sidebar button', 'Log activity']) {
  test(`a typed tag survives ${action} without Enter`, async ({ page, readerContext }) => {
    test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
    await openForm(page)
    await language(page).selectOption('jpn')
    await activity(page).selectOption({ label: 'Reading' })
    await page.getByLabel('Unit', { exact: true }).selectOption('pages')
    const estimate = page.getByText(/^Estimated score:/).getByRole('strong')
    const manga = page.locator('aside').getByText('manga', { exact: true })
    await addTags(page, ['manga'])
    await fillDraft(page, '100', `Typed tag ${action} ${Date.now()}`)
    await expect(estimate).toHaveText(/\d/)
    const confirmed = await estimate.innerText()
    await manga.click()
    await expect(chip(page, 'manga')).toHaveCount(0)
    await expect(estimate).not.toHaveText(confirmed)
    await expect(estimate).toHaveText(/\d/)

    await tagsInput(page).fill('manga')
    await expect(tagsInput(page)).toHaveAttribute('aria-expanded', 'true')
    if (action !== 'Log activity') {
      if (action === 'Tab') await tagsInput(page).press('Tab')
      else await manga.click()
      await expect(chip(page, 'manga')).toBeVisible()
      await expect(manga).toHaveAttribute('aria-pressed', 'true')
      await expect(estimate).toHaveText(confirmed)
    }

    // While suggestions are open, Base UI hides the rest of the form from role queries.
    await page.locator('form').getByText('Log activity', { exact: true }).click()
    await page.waitForURL(url => savedLogUrl.test(url.href) || contestStepUrl.test(url.href))
    const id = savedLogId(page)
    const saved = await record(readerContext, id)
    expect(saved.tags).toEqual(['manga'])
    await page.goto(`/logs/${id}`)
    await expect(statValue(page, 'Score')).toContainText(score.format(saved.score))
  })
}

test('the tag sidebar toggles tags, stops at ten and follows the activity, beside or below the form', async ({ readerContext }, testInfo) => {
  test.skip(!webv3 || !reader.email, 'Set development fixture credentials')
  const page = await readerContext.newPage()
  await page.setViewportSize({ width: 1280, height: 900 })
  await openForm(page)
  await activity(page).selectOption({ label: 'Reading' })
  const aside = page.getByRole('complementary', { name: 'Suggested tags' })
  const modifiers = aside.getByRole('region', { name: 'Score modifiers' })
  await expect(modifiers).toBeVisible()
  await expect(aside.getByRole('region', { name: 'Common tags' }).getByRole('button', { name: 'ebook' })).toBeVisible()

  const manga = modifiers.getByRole('button', { name: 'manga', exact: true })
  const restingWidth = (await manga.boundingBox())!.width
  await manga.click()
  await expect(chip(page, 'manga')).toBeVisible()
  await expect(manga).toHaveAttribute('aria-pressed', 'true')
  expect((await manga.boundingBox())!.width, 'choosing a tag keeps its width').toBe(restingWidth)
  await page.screenshot({ path: testInfo.outputPath('new-1280.png'), fullPage: true })
  expect(await fitsViewport(page)).toBe(true)
  await manga.click()
  await expect(chip(page, 'manga')).toHaveCount(0)
  await expect(manga).toHaveAttribute('aria-pressed', 'false')

  await manga.click()
  await addTags(page, Array.from({ length: 9 }, (_, index) => `limit${index}`))
  await expect(page.getByRole('button', { name: /^Remove / })).toHaveCount(10)
  await expect(tagsInput(page)).toHaveAttribute('placeholder', 'Maximum tags reached')
  await expect(modifiers.getByRole('button', { name: 'comic', exact: true })).toBeDisabled()
  // A selected tag can still be removed from the sidebar at the limit.
  await expect(manga).toBeEnabled()
  await manga.click()
  await expect(modifiers.getByRole('button', { name: 'comic', exact: true })).toBeEnabled()

  await activity(page).selectOption({ label: 'Listening' })
  await expect(modifiers.getByRole('button', { name: 'dense', exact: true })).toBeVisible()
  await expect(modifiers.getByRole('button', { name: 'manga', exact: true })).toHaveCount(0)

  // Narrow screens show the same lists inside the form, below the tags.
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(aside).toBeHidden()
  const narrow = page.locator('form').getByRole('region', { name: 'Score modifiers' })
  await expect(narrow.getByRole('button', { name: 'dense', exact: true })).toBeVisible()
  const below = (await narrow.boundingBox())!.y > (await tagsInput(page).boundingBox())!.y
  expect(below).toBe(true)
  expect(await fitsViewport(page)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('new-390.png'), fullPage: true })

  // On the narrowest phones the tags field still ends where the other fields do.
  await page.setViewportSize({ width: 320, height: 800 })
  const right = async (control: Locator) => control.evaluate(element => element.getBoundingClientRect().right)
  expect(await right(tagsInput(page).locator('..'))).toBeCloseTo(await right(page.getByLabel(/^Description/)), 0)
})

test('the last logged language and activity are restored for the next log, and `?amount=` still prefills', async ({ page, readerContext, browser }) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  const consoleErrors: string[] = []
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
  await openForm(page)
  const initial = await language(page).inputValue()
  const codes = await language(page).locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value))
  const [listened, read] = [...new Set(codes)].filter(code => code && code !== initial)

  await language(page).selectOption(listened)
  await activity(page).selectOption({ label: 'Listening' })
  await timeSpent(page).fill('20')
  const timed = await createLog(page)
  expect(await record(readerContext, timed)).toMatchObject({ language: { code: listened }, activity: { name: 'Listening' } })

  // A remembered timed activity starts without an amount, even when `?amount=` asks for one.
  await page.goto('/logs/new?amount=12')
  await expect(page.getByRole('button', { name: 'Log activity', exact: true })).toBeEnabled({ timeout: 15_000 })
  await expect(language(page)).toHaveValue(listened)
  await expect(activity(page)).toHaveValue(String((await record(readerContext, timed)).activity.id))
  await expect(amountInput(page)).toHaveCount(0)
  await expect(timeSpent(page)).toHaveValue('')
  await expectFirstPaint(browser, readerContext, listened, 'Listening')

  await language(page).selectOption(read)
  await activity(page).selectOption({ label: 'Reading' })
  await amountInput(page).fill('4')
  await createLog(page)

  await page.goto('/logs/new?amount=12')
  await expect(page.getByRole('button', { name: 'Log activity', exact: true })).toBeEnabled({ timeout: 15_000 })
  await expect(language(page)).toHaveValue(read)
  await expect(activity(page).locator('option:checked')).toHaveText('Reading')
  await expect(amountInput(page)).toHaveValue('12')
  expect(consoleErrors.filter(error => /hydrat/i.test(error))).toEqual([])
})

test('choices remembered in browser storage before the cookie existed are adopted once', async ({ page, readerContext, browser }) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  const stored = () => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('log-form-v2:')))
  const remember = (languageCode: string, activityId: string) => page.evaluate(([languageCode, activityId]) => {
    localStorage.setItem('log-form-v2:last-logged-language', languageCode)
    localStorage.setItem('log-form-v2:last-logged-activity', activityId)
  }, [languageCode, activityId])
  await openForm(page)
  const initial = await language(page).inputValue()
  const codes = await language(page).locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value))
  const other = codes.find(code => code && code !== initial)!
  const listening = await activity(page).locator('option', { hasText: 'Listening' }).getAttribute('value')

  await remember(other, listening!)
  await openForm(page)
  await expect(language(page)).toHaveValue(other)
  await expect(activity(page)).toHaveValue(listening!)
  expect(await stored()).toEqual([])
  await expectFirstPaint(browser, readerContext, other, 'Listening')

  // The cookie is newer than anything still in storage.
  await remember(initial, '1')
  await openForm(page)
  await expect(language(page)).toHaveValue(other)
  await expect(activity(page)).toHaveValue(listening!)
})

test('a remembered choice that is malformed or no longer offered starts the form from its defaults', async ({ page, readerContext }) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await openForm(page)
  const initial = await language(page).inputValue()
  for (const value of ['zzz.99', '%3Cscript%3E.2', 'jpn', '%E0%A4%A.1']) {
    await readerContext.addCookies([{ name: 'last_logged', value, url: webv3! }])
    await openForm(page)
    await expect(language(page)).toHaveValue(initial)
    await expect(activity(page).locator('option:checked')).toHaveText('Reading')
  }
  expect(errors).toEqual([])
})

test('without browser storage the form saves and still remembers the choices', async ({ readerContext }) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  const page = await readerContext.newPage()
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Storage disabled', 'SecurityError') } })
  })
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await openForm(page)
  await activity(page).selectOption({ label: 'Listening' })
  await timeSpent(page).fill('5')
  await saveButton(page).click()
  await page.waitForURL(url => savedLogUrl.test(url.href) || contestStepUrl.test(url.href))
  expect((await record(readerContext, savedLogId(page))).duration_seconds).toBe(300)
  // Without a reload, the form's cached options predate the save.
  await page.getByRole('banner').getByRole('link', { name: 'Log activity', exact: true }).click()
  await expect(page).toHaveURL(/\/logs\/new$/)
  await expect(activity(page).locator('option:checked')).toHaveText('Listening')
  expect(errors).toEqual([])
})

test('edit keeps the activity fixed, uses the same tags and sidebar and returns to the log', async ({ page, readerContext }, testInfo) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  await openForm(page)
  await activity(page).selectOption({ label: 'Reading' })
  await amountInput(page).fill('6')
  await addTags(page, ['book'])
  const id = await createLog(page)

  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(`/logs/${id}/edit`)
  const save = page.getByRole('button', { name: 'Save', exact: true })
  await expect(save).toBeEnabled({ timeout: 15_000 })
  // An edit can't change the activity, so the header states it and the form offers no control for it. This log is
  // submitted to no contest, so its language can still change.
  const { language: logLanguage, activity: logActivity } = await record(readerContext, id)
  await expect(page.getByText(`${logLanguage.name} · ${logActivity.name}`, { exact: true })).toBeVisible()
  await expect(language(page)).toHaveCount(1)
  await expect(activity(page)).toHaveCount(0)
  await expect(chip(page, 'book')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Cancel', exact: true })).toHaveAttribute('href', `/logs/${id}`)
  const aside = page.getByRole('complementary', { name: 'Suggested tags' })
  await aside.getByRole('button', { name: 'manga', exact: true }).click()
  await expect(chip(page, 'manga')).toBeVisible()
  await expect(page.getByText(/^Estimated score:/)).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('edit-1280.png'), fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await fitsViewport(page)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('edit-390.png'), fullPage: true })

  await save.click()
  await expect(page).toHaveURL(`${webv3}/logs/${id}`)
  expect([...(await record(readerContext, id)).tags].sort()).toEqual(['book', 'manga'])
})

test('a learner without ongoing registrations chooses a language, then goes from Create straight to the saved log', async ({ learner }) => {
  const page = await learner.context.newPage()
  const ongoing = await page.request.get(`${api}/immersion/contests/ongoing-registrations`)
  expect((await ongoing.json()).registrations).toEqual([])

  // With no language used before and none remembered, the form asks for one instead of picking the first.
  await openForm(page)
  await expect(language(page)).toHaveValue('')
  await amountInput(page).fill('3')
  await page.getByRole('button', { name: 'Log activity', exact: true }).click()
  await expect(page.getByText('Choose a language.', { exact: true })).toBeVisible()
  await expect(language(page)).toHaveAttribute('aria-invalid', 'true')
  await expect(page).toHaveURL(/\/logs\/new$/)

  await language(page).selectOption('jpn')
  await expect(page.getByText('Choose a language.', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Log activity', exact: true }).click()
  await expect(page).toHaveURL(savedLogUrl)
  const saved = await record(page.context(), new URL(page.url()).pathname.split('/')[2])
  expect(saved).toMatchObject({ amount: 3, registrations: [], language: { code: 'jpn' } })
})

test('an incomplete number cannot clear the time on a reading log', async ({ page, readerContext }, testInfo) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  await openForm(page)
  await activity(page).selectOption({ label: 'Reading' })
  await fillDraft(page, '5', `edit-minutes-${Date.now()}`)
  const minutes = timeSpent(page)
  await minutes.fill('30')
  const id = await createLog(page)
  await expect(page.getByText('30 min', { exact: true })).toBeVisible()

  await chooseLogAction(page, 'Edit log')
  const save = page.getByRole('button', { name: 'Save', exact: true })
  await expect(save).toBeEnabled({ timeout: 15_000 })
  await expect(minutes).toHaveValue('30')
  let saves = 0
  page.on('request', request => { if (isSaveRequest(request)) saves++ })
  await minutes.press('End')
  await minutes.press('e')
  expect(await minutes.evaluate((input: HTMLInputElement) => input.validity.badInput)).toBe(true)
  await save.click()
  await expect(minutes).toHaveAccessibleDescription('Enter minutes.')
  await expect(minutes).toBeFocused()
  expect(saves).toBe(0)
  expect((await record(readerContext, id)).duration_seconds).toBe(1800)
  await page.screenshot({ path: testInfo.outputPath('invalid-minutes.png'), fullPage: true })

  await minutes.press('ControlOrMeta+a')
  await minutes.press('Backspace')
  await expect(minutes).not.toHaveAttribute('aria-invalid', 'true')
  await save.click()
  await expect(page).toHaveURL(`${webv3}/logs/${id}`)
  await page.reload()
  expect(saves).toBe(1)
  await expect(page.getByText('30 min', { exact: true })).toHaveCount(0)
  const cleared = await record(readerContext, id)
  expect(cleared.id).toBe(id)
  expect(cleared.duration_seconds).toBeUndefined()
})

// Firefox keeps pasted whitespace, which empties a number input; Chromium and WebKit trim it natively. The suite runs
// neither Firefox nor a real clipboard, so the test sends the paste event Firefox would and lets the form handle it.
async function paste(input: Locator, text: string) {
  await input.evaluate((element, value) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', value)
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  }, text)
}

const label = (text: string) => JSON.stringify(text).replaceAll('\u00a0', '\\u00a0')

for (const [amount, minutes] of [[' 12 ', '30\n'], ['12\n', '\u00a030\t']]) {
  test(`a pasted amount ${label(amount)} and time ${label(minutes)} are trimmed and saved`, async ({ page, readerContext }) => {
    test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
    await openForm(page)
    await activity(page).selectOption({ label: 'Reading' })

    await paste(amountInput(page), amount)
    await paste(timeSpent(page), minutes)
    await expect(amountInput(page)).toHaveValue('12')
    await expect(timeSpent(page)).toHaveValue('30')

    const id = await createLog(page)
    expect(await record(readerContext, id)).toMatchObject({ amount: 12, duration_seconds: 1800 })
  })
}
