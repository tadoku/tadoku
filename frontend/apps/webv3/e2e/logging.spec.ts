import type { Page } from '@playwright/test'
import { captureFullPage } from './capture'
import {
  accountId,
  addTags,
  admin,
  amountInput,
  api,
  branch,
  chooseLogAction,
  contestStepUrl,
  createLog,
  expect,
  fillDraft,
  hydrated,
  isSaveRequest,
  logDescription,
  logFormAlert,
  logsDescribed,
  openForm,
  reader,
  saveButton,
  savedLogId,
  statValue,
  test,
  webv3,
} from './logging-fixtures'
import { rate } from './standings'

test('the activity form asks an anonymous visitor to sign in, and guests get no header Log activity', async ({ page }) => {
  test.skip(!webv3, 'Set WEBV3_BASE_URL')
  // Guests get Log in and Sign up in the header instead.
  await page.goto('/pages/manual')
  await expect(page.getByRole('banner').getByRole('link', { name: 'Sign up', exact: true })).toBeVisible()
  await expect(page.getByRole('banner').getByRole('link', { name: 'Log activity', exact: true })).toHaveCount(0)

  await page.goto('/logs/new')
  await expect(page.getByRole('heading', { name: 'Sign in to log activity' })).toBeVisible()
})

for (const activity of ['Reading', 'Listening']) {
  test(`${activity}: validation, one save, the contest step, persisted API detail and reload`, async ({ page, readerContext }, testInfo) => {
    test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
    const timed = activity === 'Listening'
    const quantity = timed ? page.getByRole('spinbutton', { name: /^Time spent/ }) : amountInput(page)
    const description = page.getByLabel(/^Description/)
    await openForm(page)
    await expect(description).toHaveAttribute('placeholder', 'e.g. One Piece volume 45')
    await page.getByLabel('Activity', { exact: true }).selectOption({ label: activity })
    await page.getByLabel('Language', { exact: true }).selectOption('jpn')

    await saveButton(page).click()
    await expect(logFormAlert(page).first()).toBeVisible()
    await expect(quantity).toBeFocused()

    await quantity.fill(timed ? '2.5' : '17')
    await description.fill('x'.repeat(256))
    await saveButton(page).click()
    await expect(description).toBeFocused()

    const text = `webv3-e2e-${activity}-${Date.now()}`
    await description.fill(text)
    await addTags(page, ['book', 'fiction'])

    // Two submissions in the same tick, each delayed at the browser boundary, must make one save.
    let saves = 0
    await page.route('**/*', async route => {
      if (isSaveRequest(route.request())) {
        saves++
        await new Promise(resolve => setTimeout(resolve, 600))
      }
      await route.continue()
    })
    await page.evaluate(() => {
      const form = document.querySelector<HTMLFormElement>('form[aria-busy]')!
      form.requestSubmit()
      form.requestSubmit()
    })
    // The Dev Reader has ongoing registrations, so the contest step follows with every eligible one selected.
    await expect(page).toHaveURL(contestStepUrl)
    expect(saves).toBe(1)
    await page.unrouteAll()
    const id = savedLogId(page)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Submit to contests')
    const save = page.getByRole('button', { name: 'Save submissions', exact: true })
    await expect(save).toBeEnabled({ timeout: 15_000 })
    const eligible = page.getByRole('checkbox', { disabled: false })
    expect(await eligible.count()).toBeGreaterThan(0)
    for (const contest of await eligible.all()) await expect(contest).toBeChecked()
    await save.click()

    await expect(page).toHaveURL(`${webv3}/logs/${id}`)
    await expect(logDescription(page)).toHaveText(text)
    await page.reload()
    await expect(logDescription(page)).toHaveText(text)

    const response = await readerContext.request.get(`${api}/immersion/logs/${id}`)
    expect(response.status()).toBe(200)
    expect(response.headers()['x-dev-selected']).toBe(branch)
    const record = await response.json()
    expect(record).toMatchObject({ id, description: text, tags: ['book', 'fiction'] })
    expect(record.language.code).toBe('jpn')
    expect(record.activity.name).toBe(activity)
    if (timed) expect(record.duration_seconds).toBe(150)
    else expect(record.amount).toBe(17)
    expect(record.registrations.length).toBeGreaterThan(0)
    await expect(logDescription(page)).toHaveText(text)
    if (timed) await expect(statValue(page, 'Score')).not.toContainText('modifier')
    else {
      const modifier = rate.format(record.score / record.amount)
      await expect(statValue(page, 'Score')).toContainText(`17 ${record.unit_name.toLowerCase()}s × ${modifier} modifier`)
    }
    for (const registration of record.registrations) {
      await expect(page.getByRole('link', { name: registration.title, exact: true })).toBeVisible()
    }
    expect(await logsDescribed(readerContext, record.user_id, text)).toHaveLength(1)

    await testInfo.attach('persisted-record', { body: JSON.stringify(record, null, 2), contentType: 'application/json' })
    await page.screenshot({ path: testInfo.outputPath(`${activity}-saved.png`), fullPage: true })
  })
}

test('text limits follow the API: description and normalized tags count Unicode code points', async ({ page, readerContext }) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  const tags = page.getByRole('combobox', { name: /^Tags \(/ })
  await openForm(page)
  await amountInput(page).fill('1')

  // 128 emoji are 256 UTF-16 units but 128 characters; the API allows 255 characters.
  const description = `${'😀'.repeat(128)}${Date.now()}`
  await page.getByLabel(/^Description/).fill(description)
  const atLimit = '本'.repeat(49) + '📚'
  const long = atLimit + '本'
  await addTags(page, [long])
  await saveButton(page).click()
  await expect(tags).toBeFocused()
  await expect(logFormAlert(page)).toContainText('50')
  await expect(page.getByLabel(/^Description/)).not.toHaveAttribute('aria-invalid', 'true')
  await page.getByRole('button', { name: `Remove ${long}`, exact: true }).click()

  await addTags(page, [`\u0085${atLimit}`])
  await expect(logFormAlert(page)).toHaveCount(0)

  // Go trims U+0085, maps 'İ' to 'i' and lowercases 'Σ' to 'σ' wherever it stands.
  await addTags(page, ['Book', 'book', 'BOOK', 'Fiction', '\u0085fiction\u2003', 'İ'.repeat(17), 'ΟΣ', 'οσ'])
  // The last entry is a duplicate, so its suggestions stay open until dismissed.
  await tags.press('Escape')
  await expect(page.getByRole('button', { name: /^Remove / })).toHaveCount(5)
  const id = await createLog(page)

  const record = await (await readerContext.request.get(`${api}/immersion/logs/${id}`)).json()
  expect(record.description).toBe(description)
  expect([...record.tags].sort()).toEqual(['book', 'fiction', 'i'.repeat(17), 'οσ', atLimit].sort())
})

test('activity titles use the log language for non-Latin letters only', async ({ page, readerContext }) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  const suffix = Date.now()
  const titles = [
    { code: 'jpn', text: `Book 日本語 ${suffix}`, lang: 'ja' },
    { code: 'ara', text: `كتاب ${suffix}`, lang: 'ar' },
    { code: 'kor', text: `Book 한글 ${suffix}`, lang: 'ko' },
    { code: 'jpn', text: `Café ☕ ${suffix}`, lang: 'en' },
    { code: 'jpn', text: `Book ℹ️ ${suffix}`, lang: 'en' },
    { code: 'jpn', text: `Hawaiʻi ${suffix}`, lang: 'en' },
  ]
  for (const { code, text } of titles) {
    const response = await readerContext.request.post(`${api}/immersion/logs`, {
      data: { language_code: code, activity_id: 1, unit_key: 'pages', amount: 1, description: text, tags: [] },
    })
    expect(response.status()).toBe(200)
  }

  await page.goto(`/profile/${await accountId(readerContext)}/updates/1`)
  const activity = page.getByRole('list', { name: 'Activity', exact: true })
  for (const { text, lang } of titles) {
    const link = activity.getByRole('link', { name: text, exact: true })
    await expect(link).toBeVisible()
    const title = activity.getByText(text, { exact: true })
    expect(await title.evaluate(element => element.closest('[lang]')?.getAttribute('lang'))).toBe(lang)
    if (lang !== 'en') {
      await expect(title).toHaveCSS('unicode-bidi', 'isolate')
      if (lang === 'ar') await expect(title).toHaveCSS('direction', 'rtl')
    }
  }
  await activity.getByRole('link', { name: titles[0].text }).click()
  await expect(logDescription(page).getByText(titles[0].text)).toHaveAttribute('lang', 'ja')
})

for (const width of [320, 390]) {
  test(`long descriptions wrap on create and edit at ${width}px and keep line breaks`, async ({ readerContext }) => {
    test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
    const page = await readerContext.newPage()
    await page.setViewportSize({ width, height: 844 })
    await openForm(page)
    const note = page.getByLabel(/^Description/)
    const firstLine = `Reading ${Date.now()} `.padEnd(253, 'x')
    await fillDraft(page, '5', firstLine)
    const overflow = () => note.evaluate(field => field.scrollWidth - field.clientWidth)
    expect(await fitsViewport(page)).toBe(true)
    expect(await overflow()).toBe(0)
    await note.press('Enter')
    await page.keyboard.insertText('📚')
    const original = `${firstLine}\n📚`
    await expect(note).toHaveValue(original)
    const id = await createLog(page)
    await expect.poll(() => logDescription(page).innerText()).toBe(original)

    await chooseLogAction(page, 'Edit log')
    await expect(note).toBeEditable()
    await expect(note).toHaveValue(original)
    expect(await overflow()).toBe(0)
    expect(await fitsViewport(page)).toBe(true)
    const save = page.getByRole('button', { name: 'Save', exact: true })
    await note.fill(`${original}!`)
    await save.click()
    await expect(note).toBeFocused()
    await expect(logFormAlert(page)).toContainText('255')

    const edited = `${firstLine}\n📖`
    await note.fill(edited)
    await save.click()
    await expect(page).toHaveURL(`${webv3}/logs/${id}`)
    await page.reload()
    await expect.poll(() => logDescription(page).innerText()).toBe(edited)
    await chooseLogAction(page, 'Edit log')
    await expect(note).toHaveValue(edited)
  })
}

test('a description keeps its line breaks on the log\'s page, NSFW ones too once revealed', async ({ page, readerContext }) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  const description = `first ${Date.now()}\nsecond\n\nthird`
  const save = async (tags: string[]) => {
    const created = await readerContext.request.post(`${api}/immersion/logs`, {
      data: { language_code: 'jpn', activity_id: 1, unit_key: 'pages', amount: 1, description, tags },
    })
    expect(created.ok(), `save answered ${created.status()}`).toBe(true)
    return (await created.json() as { id: string }).id
  }

  // innerText follows the rendered lines; toHaveText would collapse them.
  await page.goto(`/logs/${await save([])}`)
  await expect.poll(() => logDescription(page).innerText()).toBe(description)

  await page.goto(`/logs/${await save(['nsfw'])}`)
  await hydrated(page)
  const badge = logDescription(page).getByText('NSFW', { exact: true })
  await expect(badge).toBeVisible()
  await page.getByRole('button', { name: 'Reveal NSFW description', exact: true }).click()
  await expect.poll(() => logDescription(page).innerText()).toBe(description)
  await expect(badge).toBeHidden()
})

test('`?amount=` prefills a positive whole amount and ignores anything else', async ({ readerContext }) => {
  test.skip(!webv3 || !reader.email, 'Set development fixture credentials')
  const page = await readerContext.newPage()
  for (const [query, expected] of [['12', '12'], ['0', ''], ['-3', ''], ['1.5', ''], ['many', '']]) {
    await page.goto(`/logs/new?amount=${query}`)
    await expect(saveButton(page)).toBeEnabled({ timeout: 15_000 })
    await expect(amountInput(page)).toHaveValue(expected)
  }
})

test('changing the activity clears the quantity entered for the previous one', async ({ readerContext }) => {
  test.skip(!webv3 || !reader.email, 'Set development fixture credentials')
  const page = await readerContext.newPage()
  const activity = page.getByLabel('Activity', { exact: true })
  const quantity = page.getByRole('spinbutton').first()
  await openForm(page)

  for (const [from, to] of [['Reading', 'Writing'], ['Listening', 'Speaking']]) {
    await activity.selectOption({ label: from })
    await quantity.fill('20')
    await activity.selectOption({ label: to })
    await expect(quantity).toHaveValue('')
  }
})

test('transport failure keeps values and never navigates or claims success', async ({ readerContext }) => {
  test.skip(!webv3 || !reader.email, 'Set development fixture credentials')
  const page = await readerContext.newPage()
  await openForm(page)
  await amountInput(page).fill('12')
  await page.getByLabel(/^Description/).fill('preserve my draft')
  await page.route('**/*', route => isSaveRequest(route.request()) ? route.abort() : route.continue())

  await saveButton(page).press('Enter')
  await expect(logFormAlert(page)).toContainText(/check your activity/i)
  await expect(amountInput(page)).toHaveValue('12')
  await expect(page.getByLabel(/^Description/)).toHaveValue('preserve my draft')
  await expect(page).toHaveURL(/\/logs\/new$/)
  await expect(saveButton(page)).toBeFocused()
  const retry = page.waitForRequest(isSaveRequest)
  await amountInput(page).press('Enter')
  await retry
  await expect(saveButton(page)).toBeEnabled()
  await expect(amountInput(page)).toBeFocused()
})

for (const width of [390, 1280]) {
  test(`keyboard-only activity form at ${width}px`, async ({ readerContext }, testInfo) => {
    test.skip(!webv3 || !reader.email, 'Set development fixture credentials')
    const page = await readerContext.newPage()
    await page.setViewportSize({ width, height: 900 })
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await openForm(page)

    await page.getByLabel('Language', { exact: true }).focus()
    await page.keyboard.press('j')
    await page.keyboard.press('Tab')
    await expect(page.getByLabel('Activity', { exact: true })).toBeFocused()
    await page.keyboard.press('Home')
    await page.keyboard.press('Tab')
    await expect(amountInput(page)).toBeFocused()
    await page.keyboard.type('3')
    await page.keyboard.press('Tab')
    await expect(page.getByLabel('Unit', { exact: true })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByLabel(/^Time spent/)).toBeFocused()
    await page.keyboard.press('Tab')
    const description = `keyboard-${width}-${Date.now()}`
    await page.keyboard.type(description)
    await page.keyboard.press('Tab')
    await expect(page.getByRole('combobox', { name: /^Tags \(/ })).toBeFocused()
    await page.keyboard.type('keyboard')
    await expect(page.getByRole('listbox', { name: /^Tags \(/ })).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('button', { name: 'Remove keyboard', exact: true })).toBeVisible()
    await tabTo(page, saveButton(page))
    expect(await fitsViewport(page)).toBe(true)
    await captureFullPage(page, testInfo.outputPath(`keyboard-${width}-form.png`))

    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(contestStepUrl)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Submit to contests')
    expect(await fitsViewport(page)).toBe(true)
    expect(errors).toEqual([])
    await captureFullPage(page, testInfo.outputPath(`keyboard-${width}-saved.png`))
  })
}

test('API rejection preserves entered activity instead of showing success', async ({ readerContext }) => {
  test.skip(!webv3 || !reader.email, 'Set development fixture credentials')
  const page = await readerContext.newPage()
  await openForm(page)
  await amountInput(page).fill('8')
  await page.getByLabel(/^Description/).fill('rejected activity draft')
  let changed = false
  await page.route('**/*', async route => {
    if (!isSaveRequest(route.request())) return route.continue()
    changed = true
    await route.continue({ postData: withUnknownLanguage(route.request().postData()!) })
  })

  await saveButton(page).click()
  await expect(logFormAlert(page)).toContainText('Check the language')
  expect(changed).toBe(true)
  await expect(amountInput(page)).toHaveValue('8')
  await expect(page.getByLabel(/^Description/)).toHaveValue('rejected activity draft')
  await expect(page).toHaveURL(/\/logs\/new$/)
})

test('public detail hides contest management and the canonical tenant cannot read branch activity', async ({ page, readerContext, browser }) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development fixture credentials')
  await openForm(page)
  await amountInput(page).fill('6')
  const description = `isolation-${Date.now()}`
  await page.getByLabel(/^Description/).fill(description)
  const id = await createLog(page)
  await expect(page.getByRole('link', { name: 'Manage contest submissions' })).toBeVisible()

  const publicContext = await browser.newContext({ baseURL: webv3 })
  try {
    const publicPage = await publicContext.newPage()
    await publicPage.goto(`${webv3}/logs/${id}`)
    await expect(logDescription(publicPage)).toHaveText(description)
    await expect(publicPage.getByRole('link', { name: 'Manage contest submissions' })).toHaveCount(0)
    const publicRecord = await publicContext.request.get(`${api}/immersion/logs/${id}`)
    expect((await publicRecord.json()).registrations).toEqual([])
  } finally {
    await publicContext.close()
  }
  const otherTenant = await readerContext.request.get(`https://tadoku.lab/api/internal/immersion/logs/${id}`)
  expect(otherTenant.status()).toBe(404)
})

test('a different signed-in learner cannot change another learner\'s activity', async ({ page, readerContext, adminContext }) => {
  test.skip(!webv3 || !api || !reader.email || !admin.email, 'Set both development fixture identities')
  const adminPage = await adminContext.newPage()
  await openForm(adminPage)
  await amountInput(adminPage).fill('9')
  const description = `ownership-${Date.now()}`
  await adminPage.getByLabel(/^Description/).fill(description)
  const id = await createLog(adminPage)

  await page.goto(`${webv3}/logs/${id}`)
  await expect(logDescription(page)).toHaveText(description)
  await expect(page.getByRole('link', { name: 'Manage contest submissions' })).toHaveCount(0)

  const path = `${api}/immersion/logs/${id}`
  const before = await (await readerContext.request.get(path)).json()
  expect(before.registrations).toEqual([])
  const change = {
    language_code: before.language.code,
    activity_id: before.activity.id,
    amount: 99,
    unit_key: before.unit_key,
    tags: [],
    description: 'unauthorized change',
  }
  expect((await readerContext.request.put(path, { data: change })).status()).toBe(403)
  expect((await readerContext.request.delete(path)).status()).toBe(403)
  expect(await (await readerContext.request.get(path)).json()).toEqual(before)
})

/**
 * Replaces the save's language with a code the API doesn't offer, inside TanStack Start's serialized server-function
 * payload, so that the API itself rejects the save.
 */
function withUnknownLanguage(postData: string) {
  const payload = JSON.parse(postData)
  const log = payload.t.p.v[0]
  log.p.v[log.p.k.indexOf('languageCode')].s = 'zzz'
  return JSON.stringify(payload)
}

async function tabTo(page: Page, target: ReturnType<Page['locator']>) {
  for (let step = 0; step < 30 && !await target.evaluate(element => element === document.activeElement); step++) {
    await page.keyboard.press('Tab')
  }
  await expect(target).toBeFocused()
}

function fitsViewport(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
}
