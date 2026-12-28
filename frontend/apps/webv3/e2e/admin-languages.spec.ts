import { join } from 'node:path'
import type { BrowserContext, Page, Route } from '@playwright/test'
import type { ImmersionLanguage } from 'api-client'
import { pressWhileClosing } from './admin-content-helpers'
import { faultyWebv3, type Fault } from './fault-server'
import { admin, api, branch, expect, isSaveRequest, test, webv3 } from './logging-fixtures'

const refusal = 'Every tenant shares the language list, so only an administrator in production can change it. Nothing changed.'

// The local Vite server can still be compiling the language form after its HTML is visible.
const adminHydrated = (page: Page) =>
  expect(page.locator('header [aria-haspopup="menu"]')).toBeAttached({ timeout: 30_000 })

async function proveBranch(context: BrowserContext) {
  // Writes go to this branch's tenant only.
  expect((await context.request.get(`${api}/authz/current-user/role`)).headers()['x-dev-selected']).toBe(branch)
}

const languageList = (page: Page) => page.getByRole('list', { name: /^Languages/ })
const languageLinks = (page: Page) => languageList(page).getByRole('link')
const inspector = (page: Page) => page.getByRole('complementary', { name: 'Language settings' })
const detailTitle = (page: Page) => page.getByRole('heading', { level: 1 })

async function openLanguages(page: Page, path = '/admin/languages') {
  await page.goto(path)
  await adminHydrated(page)
}

test('an administrator searches languages by name or code and opens one at its own address', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  await proveBranch(adminContext)
  const page = await adminContext.newPage()
  await openLanguages(page)
  await expect(page.getByRole('heading', { level: 1, name: 'Languages' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Admin sections' }).getByRole('link', { name: 'Languages', exact: true }))
    .toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('heading', { name: 'Select a language' })).toBeVisible()
  const search = page.getByRole('searchbox', { name: 'Name or code' })

  await search.fill('jpn')
  await expect(languageLinks(page)).toHaveCount(1)
  await expect(languageLinks(page).first()).toContainText('Japanese')
  await expect(page).toHaveURL(/\/admin\/languages\?q=jpn$/)
  await search.fill('japan')
  await expect(languageLinks(page)).toHaveCount(1)
  await search.fill(`no-such-language-${Date.now()}`)
  await expect(page.getByText('No languages match this search.')).toBeVisible()
  await page.getByRole('button', { name: 'Clear search' }).click()
  await expect(search).toBeFocused()
  expect(await languageLinks(page).count()).toBeGreaterThan(1)
  await expect(page).toHaveURL(/\/admin\/languages$/)

  // A language opens beside the list with the search kept, and the browser's Back returns to the one before.
  await search.fill('jpn')
  await languageLinks(page).first().click()
  await expect(page).toHaveURL(/\/admin\/languages\/jpn\?q=jpn$/)
  await expect(detailTitle(page)).toHaveText('Japanese')
  await expect(languageLinks(page).first()).toHaveAttribute('aria-current', 'page')
  const facts = page.getByRole('region', { name: 'Language', exact: true })
  await expect(facts.getByRole('definition')).toHaveText(['Japanese', 'jpn', 'Japanese', 'ISO 639:jpn'])
  await expect(facts.getByRole('link', { name: 'ISO 639:jpn' })).toHaveAttribute('href', 'https://en.wikipedia.org/wiki/ISO_639:jpn')
  await expect(inspector(page).getByRole('button', { name: 'Rename' })).toBeVisible()
  await expect(inspector(page)).not.toContainText('jpn')

  await search.fill('eng')
  await languageLinks(page).filter({ hasText: 'English' }).click()
  await expect(detailTitle(page)).toHaveText('English')
  await page.goBack()
  await expect(detailTitle(page)).toHaveText('Japanese')
  // The search follows the address back to the list it filtered, and forward again.
  await page.goBack()
  await expect(search).toHaveValue('jpn')
  await expect(languageLinks(page)).toHaveCount(1)
  await page.goForward()
  await expect(search).toHaveValue('eng')
  await expect(detailTitle(page)).toHaveText('Japanese')

  await page.goto('/admin/languages/zz-unknown')
  await expect(page.getByRole('heading', { level: 1, name: 'Language not found' })).toBeVisible()
})

test('a new language is picked from ISO 639-3 or typed, and its fields are checked', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  await proveBranch(adminContext)
  const page = await adminContext.newPage()
  await openLanguages(page, '/admin/languages?q=jpn')
  await page.getByRole('link', { name: 'Add language' }).click()
  await expect(page).toHaveURL(/\/admin\/languages\/new-language\?q=jpn$/)
  await expect(detailTitle(page)).toHaveText('New language')
  const form = page.getByRole('form', { name: 'New language' })
  // The ISO trigger changes from a combobox to a button when this form hydrates.
  const showOptions = form.getByRole('button', { name: 'Show search iso 639-3 languages options' })
  await expect(showOptions).toBeVisible({ timeout: 30_000 })

  await inspector(page).getByRole('button', { name: 'Add language' }).click()
  await expect(form.getByText('Enter a code.')).toBeVisible()
  await expect(form.getByText('Enter a name.')).toBeVisible()

  const search = form.getByRole('combobox', { name: 'Search ISO 639-3 languages' })
  await search.fill('cym')
  await expect(page.getByRole('listbox', { name: 'Search ISO 639-3 languages' }).getByRole('option', { name: 'Welsh (cym)' })).toBeVisible()
  await search.press('Enter')
  await expect(form.getByRole('textbox', { name: 'Code (ISO 639-3)' })).toHaveValue('cym')
  await expect(form.getByRole('textbox', { name: 'Display name' })).toHaveValue('Welsh')
  await expect(form.getByText('Can’t be changed once added.')).toBeVisible()
  // Reopening after a choice lists the languages again rather than searching for the chosen label.
  await showOptions.click()
  await expect(page.getByRole('option')).toHaveCount(50)
  await page.keyboard.press('Escape')

  // A dot segment would make the language's address another page's.
  await form.getByRole('textbox', { name: 'Code (ISO 639-3)' }).fill('..')
  await inspector(page).getByRole('button', { name: 'Add language' }).click()
  await expect(form.getByText('A code can’t be “.” or “..”.')).toBeVisible()

  const code = `x${Date.now().toString(36)}`.slice(0, 10)
  await form.getByRole('textbox', { name: 'Code (ISO 639-3)' }).fill(code)
  await expect(form.getByText('Not an ISO 639-3 code.')).toBeVisible()
  await expect(form.getByRole('link', { name: `ISO 639:${code}` })).toHaveAttribute('href', `https://en.wikipedia.org/wiki/ISO_639:${code}`)
})

test('a branch tenant may not change the shared list, and the refusal keeps what was typed', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  // Languages are shared by every tenant, so the API lets only production administrators change them.
  await proveBranch(adminContext)
  const code = `x${Date.now().toString(36)}`.slice(0, 10)
  const page = await adminContext.newPage()
  await openLanguages(page, '/admin/languages/new-language')

  const form = page.getByRole('form', { name: 'New language' })
  await form.getByRole('textbox', { name: 'Code (ISO 639-3)' }).fill(code)
  await form.getByRole('textbox', { name: 'Display name' }).fill(`Webv3 check ${code}`)
  await inspector(page).getByRole('button', { name: 'Add language' }).click()
  await expect(inspector(page).getByRole('alert')).toHaveText(refusal)
  await expect(form.getByRole('textbox', { name: 'Code (ISO 639-3)' })).toHaveValue(code)
  await expect(form.getByRole('textbox', { name: 'Display name' })).toHaveValue(`Webv3 check ${code}`)

  await page.getByRole('searchbox', { name: 'Name or code' }).fill(code)
  await expect(page.getByText('No languages match this search.')).toBeVisible()
  await page.getByRole('searchbox', { name: 'Name or code' }).fill('jpn')
  await languageLinks(page).filter({ hasText: 'Japanese' }).click()
  await inspector(page).getByRole('button', { name: 'Rename' }).click()
  const name = inspector(page).getByRole('textbox', { name: 'Display name' })
  await expect(name).toBeFocused()
  await expect(name).toHaveValue('Japanese')
  await name.fill('')
  await name.press('Enter')
  await expect(inspector(page).getByText('Enter a name.')).toBeVisible()
  await name.fill('Japanese (renamed)')
  await page.route('**/_serverFn/**', async route => {
    if (!isSaveRequest(route.request())) return route.continue()
    const response = await route.fetch()
    const body = await response.text()
    expect(body).toContain('"forbidden"')
    await route.fulfill({ response, body: body.replace('"forbidden"', '"new-server-reason"') })
  })
  await name.press('Enter')
  await expect(inspector(page).getByRole('alert')).toHaveText('Couldn’t confirm the language change. Reload to check before trying again.')
  await expect(name).toHaveValue('Japanese (renamed)')
  await page.unroute('**/_serverFn/**')
  await name.press('Enter')
  await expect(inspector(page).getByRole('alert')).toHaveText(refusal)
  await expect(name).toHaveValue('Japanese (renamed)')
  await name.press('Escape')
  await expect(inspector(page).getByRole('button', { name: 'Rename' })).toBeFocused()
  await expect(inspector(page)).toContainText('Japanese')

  await page.reload()
  await adminHydrated(page)
  await expect(detailTitle(page)).toHaveText('Japanese')
  await expect(languageLinks(page).first()).not.toContainText('renamed')
})

test('on a phone the list and a language are separate pages', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  await proveBranch(adminContext)
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 390, height: 844 })
  await openLanguages(page, '/admin/languages?q=jpn')
  await expect(page.getByRole('heading', { level: 1, name: 'Languages' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Select a language' })).toBeHidden()

  await languageLinks(page).first().click()
  await expect(detailTitle(page)).toHaveText('Japanese')
  await expect(page.getByRole('searchbox', { name: 'Name or code' })).toBeHidden()
  await expect(inspector(page).getByRole('button', { name: 'Rename' })).toBeVisible()
  await page.getByRole('link', { name: 'Languages', exact: true }).last().click()
  await expect(page).toHaveURL(/\/admin\/languages\?q=jpn$/)
  await expect(page.getByRole('searchbox', { name: 'Name or code' })).toHaveValue('jpn')
})

/**
 * Only production administrators can change the shared language list, so a branch can't run a successful change. These
 * run a local Webv3 against the branch's API with stand-in answers for the language writes and the list they reread.
 */
test.describe('successful changes', () => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  test.describe.configure({ timeout: 90_000 })
  let server: Awaited<ReturnType<typeof faultyWebv3>>
  const inject = (...faults: Fault[]) => server.faults.splice(0, server.faults.length, ...faults)

  test.beforeAll(async () => {
    test.setTimeout(150_000)
    // The page is served over plain HTTP, so its writes come from an `http:` origin.
    server = await faultyWebv3(join(test.info().project.testDir, '..'), api!, { TADOKU_WEB_URL: 'http://localhost' })
  })
  test.afterAll(async () => server?.close())
  test.beforeEach(() => { inject() })

  /** A page on the local server signed in as Dev Admin, and the branch's languages. */
  async function localAdmin(context: BrowserContext, path = '/admin/languages/jpn') {
    // Browsers keep a Secure cookie from plain-HTTP `localhost` as they would over HTTPS, but not from an IP address.
    const origin = server.url.replace('127.0.0.1', 'localhost')
    await context.addCookies((await context.cookies()).filter(cookie => cookie.name.startsWith('tadoku_session'))
      .map(({ name, value }) => ({ name, value, url: origin })))
    const { languages } = await (await context.request.get(`${api}/immersion/languages`)).json() as { languages: ImmersionLanguage[] }
    // Compile the first page outside the journey's API deadline. A signed-out request would redirect to login.
    const url = origin + path
    await context.request.get(url)
    const page = await context.newPage()
    await openLanguages(page, url)
    return { page, origin, languages }
  }

  test('a rename confirms with a toast whose Undo writes the earlier name back', async ({ adminContext }) => {
    await proveBranch(adminContext)
    const { page, languages } = await localAdmin(adminContext)
    const renamed = languages.map(language => language.code === 'jpn' ? { ...language, name: 'Japanese (renamed)' } : language)
    const write: Fault & { kind: 'json' } = { path: /^\/immersion\/languages\/jpn$/, kind: 'json', body: {} }
    const list: Fault = { path: /^\/immersion\/languages$/, kind: 'json', body: { languages: renamed } }

    await inspector(page).getByRole('button', { name: 'Rename' }).click()
    inject(write, list)
    await inspector(page).getByRole('textbox', { name: 'Display name' }).fill('Japanese (renamed)')
    await inspector(page).getByRole('textbox', { name: 'Display name' }).press('Enter')
    const toast = page.getByText('Renamed to Japanese (renamed)')
    await expect(toast).toBeVisible()
    await expect(detailTitle(page)).toHaveText('Japanese (renamed)')
    await expect(languageList(page).getByRole('link', { name: /Japanese \(renamed\)/ })).toHaveAttribute('aria-current', 'page')
    await expect(inspector(page).getByRole('button', { name: 'Rename' })).toBeFocused()
    expect(write.bodies).toEqual([JSON.stringify({ name: 'Japanese (renamed)' })])

    // Renaming waits for an Undo, so the next Undo still knows the name before it.
    write.delayMs = 1000
    inject(write)
    await page.getByRole('button', { name: 'Undo' }).dblclick()
    await expect(inspector(page).getByRole('button', { name: 'Rename' })).toBeDisabled()
    await expect(page.getByText('Name restored to Japanese')).toBeVisible()
    await expect(inspector(page).getByRole('button', { name: 'Rename' })).toBeEnabled()
    // An Undo is spent once pressed.
    await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0)
    await expect(detailTitle(page)).toHaveText('Japanese')
    expect(write.bodies).toEqual([JSON.stringify({ name: 'Japanese (renamed)' }), JSON.stringify({ name: 'Japanese' })])
  })

  test('leaving a language uses its Undo up, even while its toast is still closing', async ({ adminContext }) => {
    await proveBranch(adminContext)
    const { page } = await localAdmin(adminContext)
    const write: Fault & { kind: 'json' } = { path: /^\/immersion\/languages\/jpn$/, kind: 'json', body: {} }

    await inspector(page).getByRole('button', { name: 'Rename' }).click()
    inject(write)
    await inspector(page).getByRole('textbox', { name: 'Display name' }).fill('Japanese (renamed)')
    await inspector(page).getByRole('textbox', { name: 'Display name' }).press('Enter')
    const undo = page.getByRole('button', { name: 'Undo' })
    await expect(undo).toBeVisible()
    await pressWhileClosing(undo, () => languageList(page).getByRole('link', { name: /English/ }).click())
    await expect(detailTitle(page)).toHaveText('English')
    await page.reload()
    await adminHydrated(page)
    expect(write.bodies, 'the late press wrote nothing').toEqual([JSON.stringify({ name: 'Japanese (renamed)' })])
  })

  async function openEnglishDuringSave(page: Page, submit: () => Promise<void>) {
    let hold!: (route: Route) => void
    const pending = new Promise<Route>(resolve => { hold = resolve })
    // The route stays: removing it can leave the list reread that follows the save paused for good.
    await page.route('**/_serverFn/**', route => isSaveRequest(route.request()) ? hold(route) : route.continue())
    await submit()
    const save = await pending
    await languageList(page).getByRole('link', { name: /English/ }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'English', exact: true })).toBeVisible()
    await save.continue()
    expect((await save.request().response())?.ok()).toBe(true)
  }

  test('a save finishing after its language was left confirms without moving or offering an Undo', async ({ adminContext }) => {
    await proveBranch(adminContext)
    const { page, origin, languages } = await localAdmin(adminContext)

    await inspector(page).getByRole('button', { name: 'Rename' }).click()
    inject({ path: /^\/immersion\/languages\/jpn$/, kind: 'json', body: {} })
    await inspector(page).getByRole('textbox', { name: 'Display name' }).fill('Japanese (renamed)')
    await openEnglishDuringSave(page, () => inspector(page).getByRole('textbox', { name: 'Display name' }).press('Enter'))
    await expect(page.getByText('Renamed to Japanese (renamed)')).toBeVisible()
    // Counted once, as a toast left unhovered closes on its own.
    expect(await page.getByRole('button', { name: 'Undo' }).count()).toBe(0)
    await expect(detailTitle(page)).toHaveText('English')

    await openLanguages(page, `${origin}/admin/languages/new-language`)
    const form = page.getByRole('form', { name: 'New language' })
    await form.getByRole('textbox', { name: 'Code (ISO 639-3)' }).fill('cym')
    await form.getByRole('textbox', { name: 'Display name' }).fill('Welsh')
    inject({
      path: /^\/immersion\/languages$/,
      kind: 'json',
      body: { languages: [...languages, { code: 'cym', name: 'Welsh' }] },
    })
    await openEnglishDuringSave(page, () => inspector(page).getByRole('button', { name: 'Add language' }).click())
    await expect(page.getByText('Welsh added')).toBeVisible()
    await expect(page).toHaveURL(`${origin}/admin/languages/eng`)
  })

  test('an added language opens with a toast, and a duplicate code is refused beside what was typed', async ({ adminContext }) => {
    await proveBranch(adminContext)
    // A search that would hide the new language is dropped once it is added.
    const { page, origin, languages } = await localAdmin(adminContext, '/admin/languages/new-language?q=jpn')
    expect(languages.map(language => language.code)).not.toContain('cym')
    const form = page.getByRole('form', { name: 'New language' })

    await form.getByRole('textbox', { name: 'Code (ISO 639-3)' }).fill('jpn')
    await form.getByRole('textbox', { name: 'Display name' }).fill('Japanese again')
    inject({ path: /^\/immersion\/languages$/, kind: 'status', status: 409 })
    await inspector(page).getByRole('button', { name: 'Add language' }).click()
    await expect(inspector(page).getByRole('alert')).toHaveText('A language with this code already exists.')
    await expect(form.getByRole('textbox', { name: 'Code (ISO 639-3)' })).toHaveValue('jpn')
    await expect(form.getByRole('textbox', { name: 'Display name' })).toHaveValue('Japanese again')

    await form.getByRole('combobox', { name: 'Search ISO 639-3 languages' }).fill('Welsh')
    await page.getByRole('option', { name: 'Welsh (cym)' }).click()
    // One stand-in answers the add and the list it rereads.
    const add: Fault = { path: /^\/immersion\/languages$/, kind: 'json', body: { languages: [...languages, { code: 'cym', name: 'Welsh' }] } }
    inject(add)
    await inspector(page).getByRole('button', { name: 'Add language' }).click()
    await expect(page.getByText('Welsh added')).toBeVisible()
    await expect(page).toHaveURL(`${origin}/admin/languages/cym`)
    await expect(detailTitle(page)).toHaveText('Welsh')
    await expect(languageList(page).getByRole('link', { name: /Welsh/ })).toHaveAttribute('aria-current', 'page')
    expect(add.bodies?.[0]).toBe(JSON.stringify({ code: 'cym', name: 'Welsh' }))
  })
})
