import { test, expect, type Page } from '@playwright/test'
import { expectContained } from './support'
import { accountHeaders, forwarded, host, nativePage, seedConsent, serveOAuthFixture, state, watchErrors } from './oauth-fixture'

// The device page at /device, where a user enters the code a device sign-in shows, behind the oauth-apps flag.
// Failure modes: a page that shows while the API hides the operations; a guest who isn't sent to log in and back; a
// page that can be framed or sends its URL on; a code that reaches the API other than as typed, or an empty one sent
// at all; a consent that doesn't set apart the code to compare or show the remote warning, or that a long app name overflows; a result card with empty space under its text; a refusal
// (unknown, expired, used, throttled with its wait) that loses the form or shows the wrong words; a full app that
// offers Allow; a decision sent with anything but the code and the answer; a decision that doesn't land on a page
// naming the app, or a stale session that loses the code; a decision refusal that shows nothing.
serveOAuthFixture()

const main = (page: Page) => page.getByRole('main')
const heading = (page: Page) => page.getByRole('heading', { level: 1 })
const withCode = '/device?user_code=bcdf+ghjk'

test('the API hiding the operations makes the device page a 404', async ({ page, request }) => {
  state.flag = false
  expect((await request.get('/device', { headers: accountHeaders })).status()).toBe(404)
  expect((await request.get(withCode, { headers: accountHeaders })).status()).toBe(404)
  await page.goto('/device')
  await expect(heading(page)).toHaveText('Page not found')
  expect(state.deviceFinds).toEqual([])
})

test('a code the URL parser reads as a literal still reaches the API as typed', async ({ page }) => {
  state.device = { status: 400, body: { code: 'device_code_invalid', message: 'no' } }
  for (const typed of ['true', 'null', '12345678']) {
    await page.goto(`/device?user_code=${typed}`)
    await expect.soft(main(page), typed).toContainText('Check the code in your app or on your device and try again.')
    await expect.soft(page.getByLabel('Code'), typed).toHaveValue(typed)
  }
  expect(state.deviceFinds).toEqual(['true', 'null', '12345678'])
})

test('a guest logs in first and comes back to the code they entered', async ({ request }) => {
  state.guest = true
  for (const path of ['/device', withCode]) {
    const response = await request.get(path, { headers: accountHeaders, maxRedirects: 0 })
    expect([302, 307]).toContain(response.status())
    const location = new URL(response.headers().location, `https://${host}`)
    expect(location.pathname).toBe('/login')
    expect(location.searchParams.get('return_to')).toBe(`https://${host}${path}`)
  }
})

test('the code is entered natively, reaches the API as typed, and the consent shows it to compare', async ({ browser, request }, testInfo) => {
  const entry = await request.get('/device', { headers: accountHeaders })
  expect(entry.status()).toBe(200)
  for (const response of [entry, await request.get(withCode, { headers: accountHeaders })]) {
    expect(response.headers()['content-security-policy']).toBe("frame-ancestors 'none'")
    expect(response.headers()['x-frame-options']).toBe('DENY')
    expect(response.headers()['referrer-policy']).toBe('same-origin')
    expect(response.headers()['cache-control']).toBe('private, no-store')
  }
  state.deviceFinds = []

  const native = await nativePage(browser, testInfo)
  await native.page.goto('/device')
  await expect(heading(native.page)).toHaveText('Connect an app or device')
  await expect(main(native.page)).toContainText('Enter the code from the app or device you’re connecting.')
  await expect(native.page.getByRole('link', { name: 'Cancel' })).toHaveAttribute('href', '/')
  await native.page.getByLabel('Code').fill('bcdf ghjk')
  await native.page.getByRole('button', { name: 'Continue' }).click()
  await expect(heading(native.page)).toHaveText('Connect an app to your account')
  expect(state.deviceFinds).toEqual(['bcdf ghjk'])
  const app = main(native.page).getByRole('region', { name: 'App', exact: true })
  await expect(app.getByText('Reading Tracker CLI', { exact: true })).toBeVisible()
  await expect(app).toContainText('by kana_dev')
  await expect(main(native.page).getByRole('region', { name: 'Your account', exact: true })).toContainText('Reader')
  // The code to compare stands apart under its question: monospace and larger than the text around it.
  const code = main(native.page).getByRole('region', { name: 'Does Reading Tracker CLI show this code?' }).getByText('BCDF-GHJK', { exact: true })
  await expect(code).toBeVisible()
  await expect(code).toHaveCSS('font-family', /monospace/)
  expect(parseFloat(await code.evaluate(element => getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(24)
  await expect(main(native.page)).not.toContainText('If the codes don’t match')
  await expect(main(native.page)).toContainText('Only continue if you started this in Reading Tracker CLI.')
  await expect(main(native.page)).toContainText('See your display name and user ID')
  await expect(main(native.page)).toContainText('Read and export your logs')
  await native.context.close()
})

test('an empty code is refused without asking the API', async ({ page }) => {
  await page.goto('/device?user_code=+')
  await expect(heading(page)).toHaveText('Connect an app or device')
  await expect(main(page)).toContainText('Enter a code.')
  expect(state.deviceFinds).toEqual([])
})

test('refused codes stay on the entry form with the code and the reason', async ({ page }) => {
  const cases = [
    [{ status: 400, body: { code: 'device_code_invalid', message: 'no' } }, 'Check the code in your app or on your device and try again.'],
    [{ status: 400, body: { code: 'device_code_expired', message: 'no' } }, 'This code has expired. Get a new one from the app or device.'],
    [{ status: 409, body: { code: 'device_code_used', message: 'no' } }, 'This code has already been used. Get a new one from the app or device.'],
    [{ status: 429, body: { code: 'throttled', message: 'no' }, headers: { 'Retry-After': '840' } }, 'Too many attempts. Try again in 14 minutes.'],
    [{ status: 429, body: { code: 'throttled', message: 'no' }, headers: { 'Retry-After': '1' } }, 'Too many attempts. Try again in 1 second.'],
    [{ status: 503, body: { message: 'down' } }, 'Something went wrong on our side. Try again in a moment.'],
  ] as const
  for (const [answer, text] of cases) {
    state.device = answer
    await page.goto(withCode)
    await expect.soft(heading(page), text).toHaveText('Connect an app or device')
    await expect.soft(main(page), text).toContainText(text)
    await expect.soft(page.getByLabel('Code'), text).toHaveValue('bcdf ghjk')
  }
})

test('a full app is refused without offering Allow', async ({ page }) => {
  state.device = { status: 200, body: { ...seedConsent(), full: true } }
  await page.goto(withCode)
  await expect(heading(page)).toHaveText('Reading Tracker CLI can’t accept more than 25 users until Tadoku approves it. Nothing was shared with it.')
  await expect(page.getByRole('button', { name: 'Allow' })).toHaveCount(0)
})

test('allowing sends only the code and the answer and names the app afterwards', async ({ browser, page }, testInfo) => {
  const native = await nativePage(browser, testInfo)
  await native.page.goto(withCode)
  const allowed = await native.submit('Allow')
  expect(state.writes).toEqual([forwarded('POST', '/identity/oauth/device', { user_code: 'BCDF-GHJK', allow: true })])
  expect(allowed.to).toBe('/device?result=connected')
  expect(allowed.cookies).toHaveLength(1)
  for (const attribute of [/^tadoku-oauth-device=/, /HttpOnly/i, /SameSite=Strict/i, /Path=\/device(;|$)/, /Max-Age=60/, /Secure/]) {
    expect(allowed.cookies[0]).toMatch(attribute)
  }
  await native.context.close()

  const [name, value] = allowed.cookies[0]!.split(';')[0]!.split('=') as [string, string]
  await page.context().addCookies([{ name, value, domain: '127.0.0.1', path: '/device' }])
  const errors = watchErrors(page)
  await page.goto('/device?result=connected')
  await expect(heading(page)).toHaveText('You’ve connected Reading Tracker CLI.')
  await expect(main(page)).toContainText('You can close this tab and go back to Reading Tracker CLI.')
  // The card ends with its text: the space under the lead matches the space above the title.
  const lead = await main(page).getByText('You can close this tab and go back to Reading Tracker CLI.').boundingBox()
  const [above, below] = await heading(page).evaluate((title, leadBottom) => {
    let card = title
    while (card.parentElement && getComputedStyle(card).borderTopStyle === 'none') card = card.parentElement
    const box = card.getBoundingClientRect()
    return [title.getBoundingClientRect().top - box.top, box.bottom - leadBottom]
  }, lead!.y + lead!.height)
  expect(Math.abs(below - above)).toBeLessThanOrEqual(8)
  await page.goto('/device?result=denied')
  await expect(heading(page)).toHaveText('You denied access to Reading Tracker CLI.')
  await expect(main(page)).toContainText('You can close this tab.')
  expect(errors).toEqual([])
  await page.context().clearCookies()
  await page.goto('/device?result=connected')
  await expect(heading(page)).toHaveText('You’ve connected this app.')
})

test('denying sends the answer, and a denial of more access says nothing changed', async ({ browser }, testInfo) => {
  const native = await nativePage(browser, testInfo)
  await native.page.goto(withCode)
  const denied = await native.submit('Deny')
  expect(state.writes).toEqual([forwarded('POST', '/identity/oauth/device', { user_code: 'BCDF-GHJK', allow: false })])
  expect(denied.to).toBe('/device?result=denied')

  state.device = { status: 200, body: { ...seedConsent(), granted_scopes: ['profile:read'], scopes: ['profile:read', 'logs:read'] } }
  await native.page.goto(withCode)
  await expect(heading(native.page)).toHaveText('Give this app more access')
  expect((await native.submit('Deny')).to).toBe('/device?result=unchanged')
  await native.page.goto('/device?result=unchanged')
  await expect(heading(native.page)).toHaveText('You didn’t give this app any new permissions. Its existing access hasn’t changed.')
  await native.context.close()
})

test('a code the user already allowed is still confirmed, as a first connection', async ({ page }) => {
  state.device = { status: 200, body: { ...seedConsent(), granted: true, granted_scopes: ['profile:read', 'logs:read'] } }
  await page.goto(withCode)
  await expect(heading(page)).toHaveText('Connect an app to your account')
  await expect(page.getByRole('button', { name: 'Allow' })).toBeVisible()
})

test('the longest app name without spaces fits the code question on a phone', async ({ page }, testInfo) => {
  const name = 'ReadingTrackerForExtensiveReadingClubsXY'
  state.device = { status: 200, body: { ...seedConsent(), app_name: name } }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(withCode)
  await expect(main(page).getByRole('region', { name: `Does ${name} show this code?` })).toBeVisible()
  await expectContained(page)
  await page.screenshot({ path: testInfo.outputPath('device-unbroken-name.png'), fullPage: true })
})

test('a refused decision keeps the code: a stale session logs in again, others show why', async ({ browser }, testInfo) => {
  const native = await nativePage(browser, testInfo)
  const consentAnswer = state.device
  await native.page.goto(withCode)
  state.refuse = { status: 401, body: { code: 'stale_session', message: 'stale' } }
  const stale = await native.submit('Allow')
  const login = new URL(stale.to, `https://${host}`)
  expect(login.pathname).toBe('/login')
  expect(login.searchParams.get('reauth')).toBe('1')
  expect(login.searchParams.get('return_to')).toBe(`https://${host}/device?user_code=BCDF-GHJK`)

  await native.page.goto(withCode)
  state.refuse = { status: 403, body: { code: 'banned_account', message: 'banned' } }
  const banned = await native.submit('Allow')
  expect(new URL(banned.to, `https://${host}`).searchParams.get('error')).toBe('banned_account')
  await native.page.goto(banned.to)
  await expect(heading(native.page)).toHaveText('Your account is banned, so you can’t connect or create apps. Nothing changed.')
  await expect(native.page.getByRole('link', { name: 'Try again' })).toHaveCount(0)

  await native.page.goto(withCode)
  state.refuse = { status: 503, body: { message: 'down' } }
  const down = await native.submit('Allow')
  await native.page.goto(down.to)
  await expect(heading(native.page)).toHaveText('Something went wrong on our side. Try again in a moment.')
  await expect(native.page.getByRole('link', { name: 'Try again' })).toHaveAttribute('href', /\/device\?user_code=BCDF-GHJK$/)
  state.device = { status: 409, body: { code: 'device_code_used', message: 'no' } }
  await native.page.goto(down.to)
  await expect(main(native.page)).toContainText('This code has already been used.')
  await expect(main(native.page)).not.toContainText('Nothing changed')
  state.device = consentAnswer

  await native.page.goto(withCode)
  const throttled = { status: 429, body: { code: 'throttled', message: 'no' }, headers: { 'Retry-After': '840' } }
  state.refuse = throttled
  const refused = await native.submit('Allow')
  state.device = throttled
  await native.page.goto(refused.to)
  await expect(main(native.page)).toContainText('Nothing changed. Too many attempts. Try again in 14 minutes.')
  await expect(native.page.getByLabel('Code')).toHaveValue('BCDF-GHJK')

  await native.page.goto(`${withCode}&error=device_code_used`)
  await expect(native.page.getByRole('alert')).toHaveText('Too many attempts. Try again in 14 minutes. Trying again didn’t change the original decision.')

  state.device = consentAnswer
  await native.page.goto(withCode)
  state.refuse = { status: 200, headers: { 'Content-Type': 'application/json' } }
  const unanswered = await native.submit('Allow')
  expect(new URL(unanswered.to, `https://${host}`).searchParams.get('error')).toBe('unconfirmed')
  state.device = { status: 409, body: { code: 'device_code_used', message: 'no' } }
  await native.page.goto(unanswered.to)
  await expect(main(native.page)).toContainText('This code has already been used.')
  await expect(main(native.page)).not.toContainText('Nothing changed')
  await native.context.close()
})

test('the device pages fit and hydrate without errors', async ({ page }, testInfo) => {
  const errors = watchErrors(page)
  for (const [name, path] of [['entry', '/device'], ['consent', withCode]] as const) {
    await page.goto(path)
    for (const colorScheme of ['light', 'dark'] as const) {
      for (const [width, height] of [[1280, 900], [390, 844]]) {
        await page.emulateMedia({ colorScheme })
        await page.setViewportSize({ width, height })
        await expectContained(page)
        await page.screenshot({ path: testInfo.outputPath(`device-${name}-${colorScheme}-${width}.png`), fullPage: true })
      }
    }
  }
  expect(errors).toEqual([])
})
