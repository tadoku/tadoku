import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { expectContained, waitForHydration } from './support'
import { asAccountHost, forwarded, host, nativePage, seedConsent, serveOAuthFixture, state, watchErrors } from './oauth-fixture'

// The authorize page at /oauth/authorize: consent for an app's sign-in, behind the oauth-apps flag.
// Failure modes: a page that shows while the API hides the operations; a guest who isn't sent to log in and back; a
// query string that reaches the API altered; an unknown app or redirect URL that redirects anywhere (rule 8); a
// consent that lists more or fewer permissions than asked, misses the review notice, the limits, the paste-back
// warning or the return-visit split; a full app that offers Allow; a page that can be framed or a decision accepted
// from another site (rule 9); an allowed request asked again, or an approval without asking that loses the request
// when it fails; a decision sent with anything but the query and the answer; a code-page answer without its hand-off
// cookie, or a hand-off that names its app for another code or another clock; a refusal that loses the request or the
// user.
serveOAuthFixture()

const query = 'response_type=code&client_id=tdk_app_9q3r7t2m&redirect_uri=http%3A%2F%2F127.0.0.1%3A8765%2Fcallback'
  + '&scope=profile%3Aread+logs%3Aread&state=a%2Bb%20c&state=again&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'
  + '&code_challenge_method=S256'
const authorize = `/oauth/authorize?${query}`
const accountHeaders = { Host: host, Cookie: 'tadoku_session_fixture=visitor' }
const consent = (changes: Partial<ReturnType<typeof seedConsent>>) => ({ status: 200, body: { consent: { ...seedConsent(), ...changes } } })
const main = (page: Page) => page.getByRole('main')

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

const codePage = `https://${host}/oauth/code?code=ABCD-1234&state=s&iss=https%3A%2F%2Faccount.tadoku.lab`
const handOffCookie = [/^tadoku-oauth-code=/, /HttpOnly/i, /SameSite=Lax/i, /Path=\/oauth\/code(;|$)/, /Max-Age=300/, /Secure/]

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
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('We couldn’t connect the app. Nothing changed. Try again.')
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
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Allow Reading Tracker CLI to access your Tadoku account?')
      await expect(main(page)).toContainText('By kana_dev · Not reviewed by Tadoku')
      await expect(main(page)).toContainText('You’re logged in as Reader.')
      await expect(page.getByRole('button', { name: 'Switch account' })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Requested permissions' })).toBeVisible()
      await expect(main(page).getByRole('listitem')).toHaveText(['See your display name and user ID', 'Read and export your logs'])
      await expect(main(page)).toContainText('It can’t add, edit or delete logs.')
      await expect(main(page)).toContainText('It can’t see your email or password, change your settings or delete your account.')
      await expect(main(page)).not.toContainText('Only continue if')
      await expect(page.getByRole('link', { name: 'Connected apps' })).toHaveAttribute('href', '/connected-apps')
      await expect(page.getByRole('button', { name: 'Deny' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Allow' })).toBeVisible()
      for (const colorScheme of ['light', 'dark'] as const) {
        for (const [width, height] of [[1280, 900], [390, 844]]) {
          await page.emulateMedia({ colorScheme })
          await page.setViewportSize({ width, height })
          await expectContained(page)
          await page.screenshot({ path: testInfo.outputPath(`consent-${colorScheme}-${width}.png`), fullPage: true })
        }
      }
      expect(errors).toEqual([])
    })

    test('a return visit separates new permissions from the ones already allowed', async ({ page }, testInfo) => {
      state.find = consent({ reviewed: true, scopes: ['profile:read', 'logs:write'], granted_scopes: ['profile:read'], code_page: true })
      await page.goto(authorize)
      if (javaScriptEnabled) await waitForHydration(page)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Give Reading Tracker CLI more access?')
      await expect(main(page)).not.toContainText('Not reviewed')
      const list = (name: string) => main(page).getByRole('list', { name })
      await expect(list('New permissions').getByRole('listitem')).toHaveText([
        'Add, edit and delete any of your logs, including ones you added yourself',
        'Choose which of your logs count toward contests you’ve joined',
      ])
      await expect(list('Already allowed').getByRole('listitem')).toHaveText(['See your display name and user ID'])
      await expect(main(page)).toContainText('It can’t read or export your logs.')
      await expect(main(page)).toContainText('It can’t join contests for you.')
      await expect(main(page)).toContainText('Only continue if you started this in Reading Tracker CLI.')
      await page.screenshot({ path: testInfo.outputPath('consent-more.png'), fullPage: true })
    })
  })
}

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
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your account is banned, so you can’t connect or create apps.')
  await expect(page.getByRole('link', { name: 'Try again' })).toHaveCount(0)
  await page.goto(`/oauth/error?error=unavailable&form=oauth-decide&return_to=${back}`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('We couldn’t connect the app. Nothing changed. Try again.')
  await expect(page.getByRole('link', { name: 'Try again' })).toHaveAttribute('href', `https://${host}${authorize}`)
  await page.goto('/oauth/error?error=unavailable&return_to=https%3A%2F%2Faccount.tadoku.lab%2Fsettings')
  await expect(page.getByRole('link', { name: 'Try again' })).toHaveCount(0)
  state.flag = false
  await page.goto('/oauth/error?error=unavailable')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found')
})

test('the code page shows the code for the app that asked, and its time left', async ({ browser, page, request }, testInfo) => {
  state.find = consent({ code_page: true })
  state.decide = { status: 200, body: { location: codePage } }
  const native = await nativePage(browser, testInfo)
  await native.page.goto(authorize)
  const decided = await native.submit('Allow')
  expect(decided.to).toBe(new URL(codePage).pathname + new URL(codePage).search)
  expect(decided.cookies).toHaveLength(1)
  for (const attribute of handOffCookie) expect(decided.cookies[0]).toMatch(attribute)
  await native.context.close()

  const [name, value] = decided.cookies[0]!.split(';')[0]!.split('=') as [string, string]
  await page.context().addCookies([{ name, value, domain: '127.0.0.1', path: '/oauth/code' }])
  await page.clock.install()
  const errors = watchErrors(page)
  const code = '/oauth/code?code=ABCD-1234&state=s&iss=https%3A%2F%2Faccount.tadoku.lab'
  const response = await request.get(code, { headers: accountHeaders })
  expect(response.headers()['x-frame-options']).toBe('DENY')
  expect(response.headers()['content-security-policy']).toBe("frame-ancestors 'none'")
  expect(response.headers()['referrer-policy']).toBe('same-origin')
  await page.goto(code)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Paste this code into Reading Tracker CLI')
  await expect(main(page).getByText('ABCD-1234', { exact: true })).toBeVisible()
  await expect(main(page)).toContainText('Only paste this into Reading Tracker CLI, where you started. Don’t send it to anyone.')
  await expect(main(page)).toContainText('This code works once and expires in 5 minutes.')
  await expect(main(page)).toContainText(/[45]:\d\d left/)
  await expect(page.getByRole('button', { name: 'Copy code' })).toBeVisible()
  for (const colorScheme of ['light', 'dark'] as const) {
    for (const [width, height] of [[1280, 900], [390, 844]]) {
      await page.emulateMedia({ colorScheme })
      await page.setViewportSize({ width, height })
      await expectContained(page)
      await page.screenshot({ path: testInfo.outputPath(`code-${colorScheme}-${width}.png`), fullPage: true })
    }
  }
  await page.clock.fastForward('05:01')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('This code has expired.')
  await expect(main(page)).toContainText('Go back to Reading Tracker CLI and start again.')
  await expect(main(page)).not.toContainText('ABCD-1234')
  // The hand-off is for its own answer: another code, or a denial, opened with it doesn't name the app.
  await page.goto('/oauth/code?code=WXYZ-9876&state=s')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Paste this code into this app')
  await expect(main(page)).not.toContainText('left')
  await page.goto('/oauth/code?error=access_denied&state=s')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('You denied access to this app.')
  expect(errors).toEqual([])

  // A browser clock 10 minutes ahead of the server still counts down the server's 5 minutes.
  const skewed = await browser.newContext({ baseURL: testInfo.project.use.baseURL })
  await skewed.addCookies([{ name, value, domain: '127.0.0.1', path: '/oauth/code' }])
  const ahead = await skewed.newPage()
  await ahead.clock.install({ time: Date.now() + 600_000 })
  await ahead.goto(code)
  // The server renders 4:59; ten browser seconds later the hydrated page counts 4:4x, not an expired code.
  await expect.poll(async () => {
    await ahead.clock.runFor(1_000)
    return main(ahead).textContent()
  }, { timeout: 30_000, intervals: [250] }).toMatch(/^Paste this code into Reading Tracker CLI.*4:4\d left$/)
  await skewed.close()
})

test('the code page works without the hand-off and shows a denial', async ({ page }) => {
  await page.goto('/oauth/code?code=ABCD-1234&state=s')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Paste this code into this app')
  await expect(main(page)).not.toContainText('left')
  await page.goto('/oauth/code?error=access_denied&state=s')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('You denied access to this app.')
  await expect(main(page)).toContainText('You can close this tab.')
  await page.goto('/oauth/code?error=invalid_scope&state=s')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('This link doesn’t work. Open a new one from the app.')
  state.flag = false
  await page.goto('/oauth/code?code=ABCD-1234')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found')
})
