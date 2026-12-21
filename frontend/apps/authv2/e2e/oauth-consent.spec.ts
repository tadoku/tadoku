import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { expectContained, waitForHydration } from './support'
import {
  accountHeaders, asAccountHost, authorize, codePage, consent, forwarded, handOffCookie, host, nativePage, query, serveOAuthFixture, state, watchErrors,
} from './oauth-fixture'

// The authorize page at /oauth/authorize: consent for an app's sign-in, behind the oauth-apps flag.
// Failure modes: a page that shows while the API hides the operations; a guest who isn't sent to log in and back; a
// query string that reaches the API altered; an unknown app or redirect URL that redirects anywhere (rule 8); a
// consent whose title wraps, that hides the app's maker, review status or the account it reaches, doesn't set the app
// and the account apart, shows an app icon, lets a long name overflow or the review status spill out of its box, lists more or fewer permissions than asked,
// misses the limits as a list, the paste-back warning or the return-visit split; a full app that offers Allow; a page
// that can be framed or a decision accepted from another site (rule 9); an allowed request asked again, or an approval
// without asking that loses the request when it fails; a decision sent with anything but the query and the answer; a
// code-page answer without its hand-off cookie; a refusal that loses the request or the user.
serveOAuthFixture()

const main = (page: Page) => page.getByRole('main')
const list = (page: Page, name: string) => main(page).getByRole('list', { name, exact: true })
/** Whether the page's title takes a single line. */
const oneLine = (page: Page) => page.getByRole('heading', { level: 1 }).evaluate(title =>
  title.getBoundingClientRect().height < parseFloat(getComputedStyle(title).lineHeight) * 1.5)
/** The width of the box the page's title sits in: its nearest ancestor drawn with a border. */
const cardWidth = (page: Page) => page.getByRole('heading', { level: 1 }).evaluate(title => {
  let card = title
  while (card.parentElement && getComputedStyle(card).borderTopStyle === 'none') card = card.parentElement
  return card.getBoundingClientRect().width
})

/** The server's answer to the authorize page, without following a redirect. */
const load = (request: APIRequestContext) => request.get(authorize, { headers: accountHeaders, maxRedirects: 0 })

test('the API hiding the operations makes the authorize page a 404', async ({ page, request }) => {
  state.find = { status: 404, body: { message: 'not found' } }
  expect((await load(request)).status()).toBe(404)
  await page.goto(authorize)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found')
})

test('a guest gets a 404 while the API hides the page, and otherwise logs in first and comes back', async ({ request }) => {
  state.guest = true
  state.flag = false
  expect((await load(request)).status()).toBe(404)
  state.flag = true
  const response = await load(request)
  expect([302, 307]).toContain(response.status())
  const location = new URL(response.headers().location, `https://${host}`)
  expect(location.pathname).toBe('/login')
  expect(location.searchParams.get('return_to')).toBe(`https://${host}${authorize}`)
})

test('the page passes its query string unchanged and cannot be framed', async ({ request }) => {
  const response = await load(request)
  expect(response.status()).toBe(200)
  expect(state.finds).toEqual([query])
  expect(response.headers()['content-security-policy']).toBe("frame-ancestors 'none'")
  expect(response.headers()['x-frame-options']).toBe('DENY')
  expect(response.headers()['cache-control']).toBe('private, no-store')
  expect(response.headers()['referrer-policy']).toBe('same-origin')
  // Other account pages keep today's headers.
  const settings = await request.get('/settings', { headers: accountHeaders })
  expect(settings.headers()['x-frame-options']).toBeUndefined()
})

test('requests Tadoku refuses stay on an error page that never redirects', async ({ page, request }) => {
  const cases = [
    [{ code: 'unknown_client' }, 'We couldn’t find this app.'],
    [{ code: 'invalid_redirect_uri' }, 'This app’s return address isn’t registered with Tadoku. Contact the app developer.'],
    [{ code: 'app_not_active' }, 'This app isn’t available'],
    [{}, 'This link doesn’t work. Open a new one from the app.'],
  ] as const
  for (const [body, text] of cases) {
    state.find = { status: 400, body: { ...body, message: 'refused' } }
    const response = await load(request)
    expect.soft(response.headers().location, text).toBeUndefined()
    await page.goto(authorize)
    await expect.soft(main(page), text).toContainText(text)
    await expect.soft(page.getByRole('link', { name: 'Go to your account' })).toHaveAttribute('href', '/')
  }
})

test('a request the API answers with a redirect goes straight back to the app', async ({ request }) => {
  state.find = { status: 200, body: { redirect: { location: 'http://127.0.0.1:8765/callback?error=invalid_scope&state=s' } } }
  const response = await load(request)
  expect([302, 307]).toContain(response.status())
  expect(response.headers().location).toBe('http://127.0.0.1:8765/callback?error=invalid_scope&state=s')
})


test('a request the user already allowed is approved without asking, also for the code page', async ({ request }) => {
  state.find = consent({ granted: true, granted_scopes: ['profile:read', 'logs:read'] })
  const response = await load(request)
  expect([302, 307]).toContain(response.status())
  expect(response.headers().location).toBe('http://127.0.0.1:8765/callback?code=c0de&state=s&iss=https%3A%2F%2Faccount.tadoku.lab')
  expect(state.writes).toEqual([forwarded('POST', '/identity/oauth/authorization', { query, allow: true })])
  expect(response.headers()['set-cookie']).toBeUndefined()

  state.writes = []
  state.find = consent({ granted: true, granted_scopes: ['profile:read', 'logs:read'], code_page: true })
  state.decide = { status: 200, body: { location: codePage } }
  const toCodePage = await load(request)
  expect(toCodePage.headers().location).toBe(codePage)
  for (const attribute of handOffCookie) expect(toCodePage.headers()['set-cookie']).toMatch(attribute)
  expect(state.writes).toHaveLength(1)
})

test('an approval without asking that fails keeps the request', async ({ page, request }) => {
  state.find = consent({ granted: true, granted_scopes: ['profile:read', 'logs:write'] })
  state.decide = { status: 401, body: { code: 'stale_session', message: 'stale' } }
  const login = new URL((await load(request)).headers().location!, `https://${host}`)
  expect(`${login.pathname}?reauth=${login.searchParams.get('reauth')}`).toBe('/login?reauth=1')
  expect(login.searchParams.get('return_to')).toBe(`https://${host}${authorize}`)
  state.decide = { status: 503, body: { message: 'down' } }
  await asAccountHost(page)
  await page.goto(authorize)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Something went wrong on our side. Try again in a moment.')
  await expect(page.getByRole('link', { name: 'Try again' })).toHaveAttribute('href', `https://${host}${authorize}`)
})

test('a full app offers no Allow on a new connection', async ({ page }) => {
  state.find = consent({ full: true })
  await page.goto(authorize)
  await expect(main(page)).toContainText('Reading Tracker CLI can’t accept more than 25 users until Tadoku approves it. Nothing was shared with it.')
  await expect(page.getByRole('button', { name: 'Allow' })).toHaveCount(0)
})

for (const javaScriptEnabled of [true, false]) {
  test.describe(javaScriptEnabled ? 'hydrated' : 'without JavaScript', () => {
    test.use({ javaScriptEnabled })

    test('a first sign-in asks for exactly the requested permissions', async ({ page }, testInfo) => {
      const errors = watchErrors(page)
      await page.goto(authorize)
      if (javaScriptEnabled) await waitForHydration(page)
      // Reloading must send the same request, so the router may not rewrite the address.
      expect(new URL(page.url()).search).toBe(`?${query}`)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Connect an app to your account')
      // Two labelled parties: the app asking, with its maker and review status and no icon, and the account it reaches.
      const app = main(page).getByRole('region', { name: 'App', exact: true })
      await expect(app.getByText('Reading Tracker CLI', { exact: true })).toBeVisible()
      await expect(app).toContainText('by kana_dev')
      await expect(app.getByText('Not reviewed by Tadoku', { exact: true })).toBeVisible()
      await expect(app.locator('img, svg')).toHaveCount(0)
      const account = main(page).getByRole('region', { name: 'Your account', exact: true })
      const switchAccount = account.getByRole('button', { name: 'Switch account' })
      await expect(account.getByText('Reader', { exact: true })).toBeVisible()
      await expect(account.getByText('reader@example.test', { exact: true })).toBeVisible()
      // Signing out stays a POST, so the switch is a submit button drawn as a link.
      await expect(switchAccount).toHaveCSS('text-decoration-line', 'underline')
      await expect(main(page)).not.toContainText('Logged in as')
      await expect(list(page, 'Reading Tracker CLI can').getByRole('listitem')).toHaveText(['See your display name and user ID', 'Read and export your logs'])
      await expect(list(page, 'Reading Tracker CLI can’t').getByRole('listitem')).toHaveText([
        'Add, edit or delete logs', 'See your email or password', 'Change your settings or delete your account',
      ])
      await expect(main(page)).not.toContainText('It can’t')
      await expect(main(page)).not.toContainText('Only continue if')
      await expect(page.getByRole('link', { name: 'Connected apps' })).toHaveAttribute('href', '/settings?tab=apps')
      await expect(page.getByRole('button', { name: 'Deny' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Allow' })).toBeVisible()
      for (const colorScheme of ['light', 'dark'] as const) {
        for (const [width, height] of [[1280, 900], [390, 844]]) {
          await page.emulateMedia({ colorScheme })
          await page.setViewportSize({ width, height })
          await expectContained(page)
          // The consent card has room for its lists on a wide screen instead of a login-form column.
          if (width === 1280) expect(await cardWidth(page)).toBeGreaterThanOrEqual(560)
          if (width === 1280) expect(await oneLine(page)).toBe(true)
          // Side by side on a wide screen, the app first; stacked on a phone.
          const [appBox, accountBox] = [(await app.boundingBox())!, (await account.boundingBox())!]
          if (width === 1280) expect(appBox.x + appBox.width).toBeLessThan(accountBox.x)
          else expect(appBox.y + appBox.height).toBeLessThan(accountBox.y)
          await page.screenshot({ path: testInfo.outputPath(`consent-${colorScheme}-${width}.png`), fullPage: true })
        }
      }
      expect(errors).toEqual([])
    })

    test('a return visit separates new permissions from the ones already allowed', async ({ page }, testInfo) => {
      state.find = consent({ reviewed: true, scopes: ['profile:read', 'logs:write'], granted_scopes: ['profile:read'], code_page: true })
      await page.goto(authorize)
      if (javaScriptEnabled) await waitForHydration(page)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Give this app more access')
      expect(await oneLine(page)).toBe(true)
      const app = main(page).getByRole('region', { name: 'App', exact: true })
      await expect(app.getByText('Reviewed by Tadoku', { exact: true })).toBeVisible()
      await expect(main(page)).not.toContainText('Not reviewed')
      await expect(list(page, 'New permissions').getByRole('listitem')).toHaveText([
        'Add, edit and delete any of your logs, including ones you added yourself',
        'Choose which of your logs count toward contests you’ve joined',
      ])
      await expect(list(page, 'Already allowed').getByRole('listitem')).toHaveText(['See your display name and user ID'])
      await expect(list(page, 'Reading Tracker CLI can’t').getByRole('listitem')).toHaveText([
        'Read or export your logs', 'Join contests for you', 'See your email or password', 'Change your settings or delete your account',
      ])
      await expect(main(page)).toContainText('Only continue if you started this in Reading Tracker CLI.')
      await page.screenshot({ path: testInfo.outputPath('consent-more.png'), fullPage: true })
    })
  })
}

test('a long app name is cut off in its box and keeps the title on one line', async ({ page }, testInfo) => {
  const name = 'Reading Tracker CLI for Extensive Reading Clubs and Their Many Members'
  state.find = consent({ app_name: name })
  await page.goto(authorize)
  expect(await oneLine(page)).toBe(true)
  const shown = main(page).getByRole('region', { name: 'App', exact: true }).getByText(name, { exact: true })
  await expect(shown).toHaveCSS('text-overflow', 'ellipsis')
  expect(await shown.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true)
  await expectContained(page)
  await page.screenshot({ path: testInfo.outputPath('consent-long-name.png'), fullPage: true })
})

test('between a phone and a laptop the parties stack and the review status stays inside the app’s box', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 500, height: 900 })
  await page.goto(authorize)
  const app = main(page).getByRole('region', { name: 'App', exact: true })
  const account = main(page).getByRole('region', { name: 'Your account', exact: true })
  const [appBox, accountBox, tagBox] = [
    (await app.boundingBox())!, (await account.boundingBox())!, (await app.getByText('Not reviewed by Tadoku', { exact: true }).boundingBox())!,
  ]
  expect(tagBox.x + tagBox.width).toBeLessThanOrEqual(appBox.x + appBox.width)
  expect(appBox.y + appBox.height).toBeLessThan(accountBox.y)
  await expectContained(page)
  await page.screenshot({ path: testInfo.outputPath('consent-500.png'), fullPage: true })
})

test('the longest app name without spaces wraps everywhere it is repeated on a phone', async ({ page }, testInfo) => {
  const name = 'ReadingTrackerForExtensiveReadingClubsXY'
  expect(name).toHaveLength(40)
  state.find = consent({ app_name: name, code_page: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(authorize)
  await expect(main(page)).toContainText(`Only continue if you started this in ${name}.`)
  await expectContained(page)
  await page.screenshot({ path: testInfo.outputPath('consent-unbroken-name.png'), fullPage: true })
})

test('Allow and Deny send the query and the answer from the account host only', async ({ browser, request }, testInfo) => {
  const native = await nativePage(browser, testInfo)
  for (const [button, allow] of [['Allow', true], ['Deny', false]] as const) {
    await native.page.goto(authorize)
    const decided = await native.submit(button)
    expect(decided.to).toBe('http://127.0.0.1:8765/callback?code=c0de&state=s&iss=https%3A%2F%2Faccount.tadoku.lab')
    expect(decided.cookies).toEqual([])
    expect(state.writes).toEqual([forwarded('POST', '/identity/oauth/authorization', { query, allow })])
  }

  const forged = await request.post('/actions/oauth-decide', {
    form: { query, allow: 'true' }, headers: { Host: host, Origin: 'https://evil.example' }, maxRedirects: 0,
  })
  expect(forged.status()).toBe(403)
  expect(state.writes).toHaveLength(1)
  await native.context.close()
})

test('the browser sends its own origin with a decision, so the Origin check can pass', async ({ page }) => {
  await asAccountHost(page)
  const origins: string[] = []
  await page.route('**/actions/*', async route => {
    origins.push((await route.request().allHeaders()).origin ?? 'none')
    await route.fulfill({ status: 204 })
  })
  for (const button of ['Deny', 'Allow', 'Switch account']) {
    await page.goto(authorize)
    await page.getByRole('button', { name: button }).click()
    await expect.poll(() => origins.length).toBe(['Deny', 'Allow', 'Switch account'].indexOf(button) + 1)
  }
  expect(origins).toEqual(Array(3).fill(new URL(page.url()).origin))
})

test('Switch account logs out and comes back to the request', async ({ browser }, testInfo) => {
  const native = await nativePage(browser, testInfo)
  await native.page.goto(authorize)
  const switched = await native.submit('Switch account')
  const login = new URL(switched.to, `https://${host}`)
  expect(login.pathname).toBe('/login')
  expect(login.searchParams.get('return_to')).toBe(`https://${host}${authorize}`)
  await native.context.close()
})

test('refused decisions keep the user on Tadoku', async ({ browser }, testInfo) => {
  const native = await nativePage(browser, testInfo)
  const decide = async (answer: { status: number; body?: unknown }) => {
    await native.page.goto(authorize)
    state.decide = answer
    return new URL((await native.submit('Allow')).to, `https://${host}`)
  }
  const back = `https://${host}${authorize}`
  const login = await decide({ status: 401, body: { code: 'stale_session', message: 'stale' } })
  expect(`${login.pathname}?reauth=${login.searchParams.get('reauth')}`).toBe('/login?reauth=1')
  expect(login.searchParams.get('return_to')).toBe(back)
  expect((await decide({ status: 409, body: { code: 'app_full', message: 'full' } })).href).toBe(back)
  for (const [answer, code] of [
    [{ status: 403, body: { code: 'banned_account', message: 'banned' } }, 'banned_account'],
    [{ status: 503, body: { message: 'down' } }, 'unavailable'],
  ] as const) {
    const error = await decide(answer)
    expect(error.pathname).toBe('/oauth/error')
    expect(error.searchParams.get('error')).toBe(code)
    expect(error.searchParams.get('return_to')).toBe(back)
  }
  await native.context.close()
})

test('a refused approval explains itself and offers a retry only when one can help', async ({ page, request }) => {
  await asAccountHost(page)
  const back = encodeURIComponent(`https://${host}${authorize}`)
  const headers = (await request.get(`/oauth/error?error=unavailable&return_to=${back}`, { headers: accountHeaders })).headers()
  expect(headers['x-frame-options']).toBe('DENY')
  expect(headers['content-security-policy']).toBe("frame-ancestors 'none'")
  expect(headers['referrer-policy']).toBe('same-origin')
  await page.goto(`/oauth/error?error=banned_account&form=oauth-decide&return_to=${back}`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your account is banned, so you can’t connect or create apps. Nothing changed.')
  await expect(page.getByRole('link', { name: 'Try again' })).toHaveCount(0)
  await page.goto(`/oauth/error?error=unavailable&form=oauth-decide&return_to=${back}`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Something went wrong on our side. Try again in a moment.')
  await expect(page.getByRole('link', { name: 'Try again' })).toHaveAttribute('href', `https://${host}${authorize}`)
  await page.goto(`/oauth/error?error=device_code_used&form=oauth-decide&return_to=${back}`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('We couldn’t connect the app. Nothing changed. Try again.')
  await page.goto('/oauth/error?error=unavailable&return_to=https%3A%2F%2Faccount.tadoku.lab%2Fsettings')
  await expect(page.getByRole('link', { name: 'Try again' })).toHaveCount(0)
  state.flag = false
  await page.goto('/oauth/error?error=unavailable')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found')
})
