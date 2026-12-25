import type { Page } from '@playwright/test'
import { findAdminServerFunctions } from '../admin-server-functions.mjs'
import { serverFunctionId } from '../server-function-id.mjs'
import { admin, expect, hydrated, reader, test, viewerRead, webv3 } from './logging-fixtures'

/** The headers TanStack Start's client sends with every server function call. */
const clientHeaders = { 'x-tsr-serverFn': 'true', accept: 'application/x-tss-framed, application/x-ndjson, application/json' }

/** Every admin server function, by source file, variable and method, read from the `src/lib/admin-*.ts` modules. */
const adminServerFunctions = findAdminServerFunctions(new URL('../src/lib/', import.meta.url))

/** An admin page has hydrated once the account menu, server-rendered as a disclosure, becomes a menu button. */
const adminHydrated = (page: Page) =>
  expect(page.locator('header [aria-haspopup="menu"]')).toBeAttached({ timeout: 15_000 })

const adminSections = (page: Page) => page.getByRole('navigation', { name: 'Admin sections' })

test('a visitor who is not signed in is sent to log in and back', async ({ request }) => {
  test.skip(!webv3, 'Set WEBV3_BASE_URL')
  // Read the redirect without following it: in the container check the login host is production's account site.
  const response = await request.get('/admin', { maxRedirects: 0 })
  expect(response.status()).toBe(307)
  const login = new URL(response.headers().location)
  expect(login.pathname).toBe('/login')
  const returnTo = new URL(login.searchParams.get('return_to')!)
  expect(returnTo.host + returnTo.pathname).toBe(`${new URL(webv3!).host}/admin`)
})

test('an account that is not an administrator gets the site’s not-found page', async ({ readerContext }) => {
  test.skip(!webv3 || !reader.email, 'Set development fixture credentials')
  const page = await readerContext.newPage()
  for (const path of ['/admin', '/admin/users', '/admin/no-such-page']) {
    const response = await page.goto(path)
    expect(response?.status(), path).toBe(404)
    await expect(page.getByRole('heading', { level: 1, name: 'Page not found' }), path).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Main navigation' }), path).toBeAttached()
    await expect(adminSections(page), path).toHaveCount(0)
  }
})

test('admin server functions refuse every caller but an administrator', async ({ page, request, readerContext, adminContext }) => {
  // Room for a development server to compile each function on its first call.
  test.setTimeout(120_000)
  test.skip(!webv3 || !reader.email || !admin.email, 'Set development fixture credentials')
  // A client navigation to the leaderboard calls a server function without input, which gives this build's payload
  // encoding for one. Every admin server function takes it: one without input runs, and one with input answers its
  // validator's rejection, without side effects, once `adminOnly` has let the call through.
  await page.goto('/')
  await hydrated(page)
  const call = page.waitForRequest(each => each.url().includes('/_serverFn/') && each.method() === 'GET')
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Leaderboard', exact: true }).first().click()
  const payload = new URL((await call).url()).searchParams.get('payload')!

  // A development server knows a server function only once its module has loaded, so open each admin area first.
  const warm = await adminContext.newPage()
  for (const path of ['/admin', '/admin/users', '/admin/languages', '/admin/posts/tadoku', '/admin/announcements/tadoku']) {
    await warm.goto(path)
  }
  await warm.close()

  for (const [file, variable, method] of adminServerFunctions) {
    const call = (context: { fetch: typeof request.fetch }, id: string) => {
      const url = new URL(`/_serverFn/${id}`, webv3)
      if (method === 'GET') url.searchParams.set('payload', payload)
      return context.fetch(url.toString(), method === 'GET'
        ? { headers: clientHeaders }
        : { method, headers: { ...clientHeaders, origin: new URL(webv3!).origin, 'content-type': 'application/json' }, data: payload })
    }
    // A build knows the function by its hash; the development server by its encoded source location. Use the one
    // this server knows, which never answers 409.
    const candidates = [
      serverFunctionId(file, variable),
      Buffer.from(JSON.stringify({ file: `/${file}?tss-serverfn-split`, export: `${variable}_createServerFn_handler` }))
        .toString('base64url'),
    ]
    // A development server may still be compiling a module on its first call, so ask again until it answers.
    let known: string[] = []
    await expect.poll(async () => {
      const statuses = await Promise.all(candidates.map(async id => (await call(adminContext.request, id)).status()))
      known = candidates.filter((_, index) => statuses[index] === 200)
      return known.length
    }, { message: `${variable} is known to this server`, timeout: 30_000 }).toBe(1)

    expect((await call(adminContext.request, known[0])).status(), `${variable} as Dev Admin`).toBe(200)
    expect((await call(request, known[0])).status(), `${variable} without a session`).toBe(403)
    expect((await call(readerContext.request, known[0])).status(), `${variable} as Dev Reader`).toBe(403)
  }
})

test('an administrator gets the admin frame, with the sections and account in the header menu on a phone', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  const response = await page.goto('/admin')
  expect(response?.status()).toBe(200)
  await adminHydrated(page)
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible()
  // The brand returns to the site, and the header band is the site's.
  const header = page.getByRole('navigation', { name: 'Admin' })
  await expect(header.getByRole('link', { name: 'Tadoku' })).toHaveAttribute('href', '/')
  await expect(header.getByText('Admin', { exact: true }).filter({ visible: true })).toHaveCount(0)
  await expect(page.getByRole('term').filter({ hasText: 'Accounts' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toHaveCount(0)
  await expect(page.getByRole('contentinfo')).toHaveCount(0)
  await expect(adminSections(page).getByRole('link', { name: 'Dashboard', exact: true })).toHaveAttribute('aria-current', 'page')

  // The content column spans the window beside the sidebar instead of the site's centred frame.
  const main = await page.getByRole('main').boundingBox()
  expect(main!.x + main!.width).toBeGreaterThan(1280 - 2)

  await page.setViewportSize({ width: 390, height: 844 })
  await expect(adminSections(page)).toBeHidden()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits 390px').toBe(true)
  await expect(page.locator('header [aria-haspopup="menu"]')).toBeHidden()
  await page.getByRole('button', { name: 'Open menu', exact: true }).click()
  await expect(adminSections(page).getByRole('link', { name: 'Dashboard', exact: true })).toBeVisible()
  const account = page.getByRole('region', { name: 'Dev Admin account' })
  await expect(account.getByRole('button', { name: 'Log out' })).toBeVisible()
  // Inside the admin, the account's links lead Home rather than to the admin.
  await expect(account.getByRole('link', { name: 'Admin', exact: true })).toHaveCount(0)
  await account.getByRole('link', { name: 'Home', exact: true }).click()
  await expect(page).toHaveURL(`${webv3}/`)
})

test('admin pages close once the session belongs to an account that is not an administrator', async ({ browser, adminCookies, readerCookies }) => {
  test.skip(!webv3 || !admin.email || !reader.email, 'Set development fixture credentials')
  const context = await browser.newContext({ baseURL: webv3 })
  await context.addCookies(adminCookies)
  const page = await context.newPage()
  const notFound = page.getByRole('heading', { level: 1, name: 'Page not found' })

  // A client navigation back into the admin pages reads the viewer afresh instead of trusting the cached role.
  await page.goto('/admin')
  await adminHydrated(page)
  await context.addCookies(readerCookies)
  await page.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: 'Tadoku' }).click()
  await expect(page).toHaveURL(`${webv3}/`)
  // The admin frame is gone before Back, so the shell starts afresh.
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible()
  await expect(adminSections(page)).toHaveCount(0)
  await page.goBack()
  await expect(page).toHaveURL(`${webv3}/admin`)
  await expect(notFound).toBeVisible({ timeout: 15_000 })
  await expect(adminSections(page)).toHaveCount(0)

  // An open admin page closes when coming back to the tab refreshes the viewer.
  await context.addCookies(adminCookies)
  await page.goto('/admin')
  await adminHydrated(page)
  await context.addCookies(readerCookies)
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await expect(notFound).toBeVisible({ timeout: 15_000 })
  await expect(adminSections(page)).toHaveCount(0)
  await context.close()
})

test('the old admin’s bare section addresses open the default namespace', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  for (const kind of ['posts', 'pages', 'announcements']) {
    await page.goto(`/admin/${kind}`)
    await expect(page).toHaveURL(`${webv3}/admin/${kind}/tadoku`)
  }
})

test('the sidebar collapses to an icon rail that names each section and is still collapsed after a reload', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email, 'Set development fixture credentials')
  await adminContext.addCookies([{ name: 'admin_sidebar', value: 'expanded', url: webv3! }])
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/admin/announcements/tadoku')
  await adminHydrated(page)
  const sidebar = adminSections(page).filter({ visible: true })
  const announcements = sidebar.getByRole('link', { name: 'Announcements', exact: true })
  const icon = announcements.locator('svg')
  const width = async () => (await sidebar.boundingBox())!.width
  const expanded = await width()
  const iconX = (await icon.boundingBox())!.x

  await page.getByRole('button', { name: 'Collapse sidebar' }).click()
  await expect(page.getByRole('button', { name: 'Expand sidebar' })).toHaveAttribute('aria-expanded', 'false')
  await expect.poll(width, { message: 'the sidebar narrows to a rail' }).toBeLessThan(80)
  // The icons stay where they were, the links keep their names, and the current page stays marked.
  expect(Math.abs((await icon.boundingBox())!.x - iconX), 'the icon does not move').toBeLessThan(1)
  await expect(announcements).toHaveAttribute('aria-current', 'page')
  await expect(sidebar.getByText('Content', { exact: true }), 'section titles give way to dividers').toHaveCSS('opacity', '0')
  const main = (await page.getByRole('main').boundingBox())!
  expect(main.x, 'the content takes the width').toBeLessThan(expanded)

  // A section's name shows beside its icon on hover and on keyboard focus, one at a time, and Escape hides it.
  await sidebar.getByRole('link', { name: 'Pages', exact: true }).hover()
  await expect(page.getByRole('tooltip')).toHaveText('Pages')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  await page.mouse.move(main.x + main.width / 2, main.y + 200)
  await sidebar.getByRole('link', { name: 'Users', exact: true }).focus()
  await expect(page.getByRole('tooltip')).toHaveText('Users')

  // Leaving the admin and coming back in the same tab keeps the rail.
  await page.evaluate(() => { (window as { sameDocument?: boolean }).sameDocument = true })
  await page.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: 'Tadoku' }).click()
  await expect(page).toHaveURL(`${webv3}/`)
  // The admin frame is gone before Back, so the shell starts afresh.
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible()
  await expect(adminSections(page)).toHaveCount(0)
  await page.goBack()
  await expect(page).toHaveURL(`${webv3}/admin/announcements/tadoku`)
  expect(await page.evaluate(() => (window as { sameDocument?: boolean }).sameDocument), 'both moves are client navigations').toBe(true)
  await expect(page.getByRole('button', { name: 'Expand sidebar' }), 'the rail is kept on return').toBeVisible()

  // A new tab that opens the site and then the admin from the account menu also gets the rail.
  const site = await adminContext.newPage()
  await site.setViewportSize({ width: 1280, height: 800 })
  await site.goto('/')
  await hydrated(site)
  await expect(site.getByRole('button', { name: 'Dev Admin', exact: true })).toBeEnabled()
  await site.getByRole('button', { name: 'Dev Admin', exact: true }).click()
  await site.getByRole('menuitem', { name: 'Admin', exact: true }).click()
  await expect(site).toHaveURL(`${webv3}/admin`)
  await expect(site.getByRole('button', { name: 'Expand sidebar' }), 'the rail opens from the site').toBeVisible()
  await site.close()

  // The server renders the rail on the next load, so the page does not jump.
  const html = await (await adminContext.request.get('/admin/announcements/tadoku')).text()
  expect(html, 'the server renders the rail').toContain('Expand sidebar')
  await page.reload()
  await adminHydrated(page)
  await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible()
  await page.getByRole('button', { name: 'Expand sidebar' }).click()
  await expect(page.getByRole('button', { name: 'Collapse sidebar' })).toHaveAttribute('aria-expanded', 'true')
  await expect.poll(width, { message: 'the sidebar opens again' }).toBeGreaterThan(200)
})

test('entering the admin from the site shows the admin frame while it loads', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/')
  await hydrated(page)
  await expect(page.getByRole('button', { name: 'Dev Admin', exact: true })).toBeEnabled()
  // Hold the admin's access check and reads until the loading frame has been checked.
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  await page.route(/_serverFn|\/api\//, async route => {
    await held
    await route.continue()
  })
  await page.getByRole('button', { name: 'Dev Admin', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Admin', exact: true }).click()
  await expect(page.getByRole('main').getByText('Loading admin…'), 'the content column says what is loading').toBeVisible()
  await expect(page.getByRole('menu'), 'the account menu has closed').toHaveCount(0)
  await expect(page.getByRole('navigation', { name: 'Admin', exact: true }), 'the header shows while loading').toBeVisible()
  await expect(adminSections(page).filter({ visible: true }), 'the sidebar shows while loading').toBeVisible()
  release()
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible({ timeout: 20_000 })
})

/** Holds every server function call, the viewer's re-check among them, until `release`; `started` lists their URLs. */
async function holdServerFunctions(page: Page) {
  const started: string[] = []
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  await page.route(/\/_serverFn\//, async route => {
    started.push(route.request().url())
    await held
    await route.continue()
  })
  return { started, release }
}

/** The header's progress bar, which shows while a page loads. */
const progressBar = (page: Page) => page.getByRole('status').filter({ hasText: 'Loading navigation' })

test('moving between admin sections keeps the page on screen, marked busy, until the next one is ready', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/admin/users')
  await adminHydrated(page)
  const main = page.getByRole('main')
  const users = main.getByRole('heading', { name: 'Select a user' })
  await expect(users).toBeVisible()

  const { started, release } = await holdServerFunctions(page)
  const languages = adminSections(page).getByRole('link', { name: 'Languages', exact: true })
  await languages.click()
  // The access re-check runs alongside the section's own reads instead of before them.
  await expect.poll(() => started.some(viewerRead) && started.some(url => !viewerRead(url)),
    { message: 'the viewer and the section are read at the same time' }).toBe(true)

  // The old page stays, dimmed and out of reach, with a spinner on the destination and a thicker bar under the header.
  await expect(main, 'the page dims').toHaveCSS('opacity', '0.5')
  await expect(main).toHaveAttribute('inert', '')
  await expect(users).toBeVisible()
  await expect(main.getByRole('status').filter({ hasText: 'Loading' }), 'no skeleton replaces the page').toHaveCount(0)
  await expect(languages.getByRole('status', { includeHidden: true }), 'the destination shows a spinner').toBeVisible()
  expect((await progressBar(page).boundingBox())!.height, 'the bar is thicker than a hairline').toBeGreaterThanOrEqual(4)

  release()
  await expect(main.getByRole('heading', { name: 'Select a language' })).toBeVisible({ timeout: 20_000 })
  await expect(main).not.toHaveAttribute('inert')
  await expect(main).toHaveCSS('opacity', '1')
  await expect(languages.getByRole('status', { includeHidden: true })).toHaveCount(0)
})

test('a loading indicator shows only once a move takes a moment, and the section keeps its icon until then', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  await page.goto('/admin/users')
  await adminHydrated(page)
  const { release } = await holdServerFunctions(page)
  const languages = adminSections(page).getByRole('link', { name: 'Languages', exact: true })

  // Reads the bar, the spinner and the icon it covers in every frame, from the one in which the bar is added.
  const frames = await languages.evaluateHandle(link => {
    const seen: { at: number; bar: number; spinner: number; icon: number }[] = []
    const opacity = (element: Element | null | undefined) => element ? Number(getComputedStyle(element).opacity) : -1
    let start = 0
    const record = () => {
      const bar = [...document.querySelectorAll('header [role=status]')].find(each => each.textContent === 'Loading navigation')
      if (bar) {
        start ||= performance.now()
        seen.push({
          at: performance.now() - start,
          bar: opacity(bar),
          spinner: opacity(link.querySelector('[role=status] > [aria-hidden]')),
          icon: opacity(link.querySelector('svg')),
        })
      }
      if (!start || performance.now() - start < 1000) requestAnimationFrame(record)
    }
    requestAnimationFrame(record)
    return seen
  })
  await languages.click()
  await expect.poll(async () => (await frames.jsonValue()).at(-1)?.at ?? 0).toBeGreaterThan(900)
  const seen = await frames.jsonValue()
  const early = seen.filter(({ at }) => at < 100)
  expect(early.length, 'frames read in the first moment').toBeGreaterThan(1)
  for (const frame of early) expect(frame, 'nothing changes in the first moment').toMatchObject({ bar: 0, spinner: 0, icon: 1 })
  expect(seen.at(-1), 'then the bar and the spinner show in the icon’s place').toMatchObject({ bar: 1, spinner: 1, icon: 0 })
  release()
})

test('with reduced motion the loading indicators pulse instead of freezing', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/admin/users')
  await adminHydrated(page)
  const { release } = await holdServerFunctions(page)
  const languages = adminSections(page).getByRole('link', { name: 'Languages', exact: true })
  await languages.click()
  for (const indicator of [progressBar(page), languages.getByRole('status', { includeHidden: true })]) {
    await expect(indicator).toBeAttached()
    // A pulse runs on past the short fade it starts with.
    const pulses = () => indicator.evaluate(element => element.getAnimations({ subtree: true })
      .some(({ playState, effect }) => playState === 'running' && effect!.getComputedTiming().iterations === Infinity))
    expect(await pulses(), 'the indicator keeps moving').toBe(true)
  }
  release()
})

test('opening a user on a phone dims the list until their page is ready', async ({ adminContext }) => {
  test.skip(!webv3 || !admin.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/admin/users')
  await adminHydrated(page)
  const main = page.getByRole('main')
  const list = main.getByRole('list', { name: /^Users/ })
  await expect(list.getByRole('link').first()).toBeVisible()

  const { release } = await holdServerFunctions(page)
  await list.getByRole('link').first().click()
  await expect(main, 'the list dims').toHaveCSS('opacity', '0.5')
  await expect(main).toHaveAttribute('inert', '')
  await expect(progressBar(page)).toBeVisible()
  release()
  await expect(page).toHaveURL(url => /^\/admin\/users\/[0-9a-f-]{36}\/contests$/.test(url.pathname))
  await expect(main.getByRole('heading', { level: 2, name: 'Contests' }), 'the user’s page opens').toBeVisible({ timeout: 20_000 })
  await expect(main).toHaveCSS('opacity', '1')
})
