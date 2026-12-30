import { createServer, type ServerResponse } from 'node:http'
import { test, expect, type Route } from '@playwright/test'
import { settingRow, stubAvatars, waitForHydration } from './support'

// Registration, recovery and deletion against controlled identity API answers. `build-frontend-authv2` runs this file
// against the image it is about to release. Registration covers both submission paths. The native form route only
// accepts an https account origin, so the server runs with TADOKU_WEB_URL=https://tadoku.lab and TADOKU_API_URL
// pointing at the fixture below. Browser calls to that web host's API are answered in the test and never leave it.
const enabled = process.env.AUTHV2_REGISTRATION_FIXTURE === 'true'
const host = 'account.tadoku.lab'
const identity = 'https://tadoku.lab/api/internal/identity'
const api = `${identity}/registration`

type Answer = { readonly status: number; readonly body?: string; readonly type?: string; readonly cookie?: string }
const json = (value: unknown) => JSON.stringify(value)
const created = json({
  account: {
    id: '00000000-0000-4000-8000-000000000001',
    email: 'reader@example.test',
    display_name: 'Reader',
    created_at: '2026-01-01T00:00:00Z',
    authenticated_at: '2026-01-01T00:00:00Z',
  },
  recent_login: true,
})
const cookie = 'tadoku_session_fixture=created; Path=/; HttpOnly; Secure; SameSite=Lax'
const unavailable = 'Something went wrong on our side. Try again in a moment.'

// Each answer the API can give, or that something between it and authv2 could, and what the visitor must see.
const failures: readonly {
  name: string
  answer: Answer | 'reset'
  message: string
  field?: 'email' | 'password'
  /** The message after a native submission, whose redirect carries the code but not the password. */
  native?: string
}[] = [
  {
    name: 'registration budget spent (429)',
    answer: { status: 429, body: json({ code: 'throttled', message: 'too many registration attempts; try again later' }) },
    message: 'Too many sign-up attempts from your network. Wait 15 minutes, then try again.',
  },
  {
    name: 'email taken (409)',
    answer: { status: 409, body: json({ code: 'email_taken', message: 'email is already registered' }) },
    message: 'This email is already registered. Log in or reset your password instead.',
    field: 'email',
  },
  {
    name: 'password rejected (400)',
    answer: { status: 400, body: json({ code: 'invalid_password', message: 'password is too similar to email' }) },
    message: 'This password is too similar to your email. Choose something else.',
    field: 'password',
    native: 'Use 8 or more characters, at most 72 bytes, that aren’t too similar to your email.',
  },
  { name: 'admission unavailable (503)', answer: { status: 503, body: json({ message: 'identity service unavailable' }) }, message: unavailable },
  { name: 'admission timeout (504, undocumented)', answer: { status: 504, body: '' }, message: unavailable },
  { name: 'cancelled (499, undocumented)', answer: { status: 499, body: '' }, message: unavailable },
  { name: 'proxy page with 429', answer: { status: 429, body: '<!doctype html><title>Busy</title>', type: 'text/html' }, message: unavailable },
  { name: 'malformed 201', answer: { status: 201, body: json({ account: { id: 'x' } }), cookie }, message: unavailable },
  { name: 'undocumented 200', answer: { status: 200, body: created, cookie }, message: unavailable },
  { name: 'connection reset', answer: 'reset', message: unavailable },
]

const guest = json({ account: null, recent_login: false })
let session: string | undefined = guest
const sessionReads: number[] = []
let answer: Answer | 'reset' = { status: 201, body: created, cookie }
const sent: { method?: string; origin?: string; cookie?: string; branch?: string; realIp?: string; type?: string; body: unknown }[] = []

function reply(response: ServerResponse) {
  if (answer === 'reset') return response.socket?.destroy()
  const headers: Record<string, string> = { 'Content-Type': answer.type ?? 'application/json' }
  if (answer.cookie) headers['Set-Cookie'] = answer.cookie
  response.writeHead(answer.status, headers).end(answer.body)
}

const fixture = createServer((request, response) => {
  if (request.url === '/api/internal/identity/session') {
    const status = session === undefined ? 503 : 200
    sessionReads.push(status)
    response.writeHead(status, { 'Content-Type': 'application/json' }).end(session)
    return
  }
  if (request.url !== '/api/internal/identity/registration' || request.method !== 'POST') {
    response.writeHead(404).end()
    return
  }
  const chunks: Buffer[] = []
  request.on('data', chunk => chunks.push(chunk))
  request.on('end', () => {
    const { origin, cookie, 'x-dev-branch': branch, 'x-real-ip': realIp, 'content-type': type } = request.headers
    sent.push({ origin, cookie, branch: branch?.toString(), realIp: realIp?.toString(), type, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) })
    reply(response)
  })
})

async function answerBrowser(route: Route) {
  const request = route.request()
  const cors = { 'Access-Control-Allow-Origin': await request.headerValue('origin') ?? '*', 'Access-Control-Allow-Credentials': 'true' }
  if (request.method() === 'OPTIONS') {
    return route.fulfill({ status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'POST, PUT', 'Access-Control-Allow-Headers': 'content-type' } })
  }
  sent.push({ method: request.method(), type: await request.headerValue('content-type') ?? undefined, body: request.postDataJSON() })
  if (answer === 'reset') return route.abort('connectionreset')
  const headers: Record<string, string> = { ...cors }
  if (answer.status === 201 && answer.body === created) session = created
  if (answer.cookie) headers['Set-Cookie'] = answer.cookie
  return route.fulfill({ status: answer.status, contentType: answer.type ?? 'application/json', headers, body: answer.body })
}

const values = { display_name: 'Reader', email: 'reader@example.test', password: 'a-long-reading-passphrase' }

test.beforeAll(async () => {
  if (enabled) await new Promise<void>(resolve => fixture.listen(5195, '127.0.0.1', resolve))
})

test.afterAll(async () => {
  if (enabled) await new Promise<void>((resolve, reject) => fixture.close(error => error ? reject(error) : resolve()))
})

test.beforeEach(() => {
  test.skip(!enabled, 'needs the local registration fixture')
  session = guest
  sessionReads.length = 0
  sent.length = 0
})

test('Skip to content and Shift+Tab from Email keep registration focus below the sticky header', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 400 })
  await page.goto('/register')
  await waitForHydration(page)
  const headerBottom = await page.getByRole('banner').evaluate(header => header.getBoundingClientRect().bottom)

  await page.getByRole('link', { name: 'Skip to content' }).press('Enter')
  const main = page.getByRole('main')
  await expect(main).toBeFocused()
  await expect(main).toBeInViewport()
  expect((await main.boundingBox())!.y).toBeGreaterThanOrEqual(headerBottom)

  await page.getByLabel('Email').focus()
  const displayName = page.getByLabel('Display name')
  await displayName.evaluate(input => window.scrollBy(0, input.getBoundingClientRect().top))
  expect((await displayName.boundingBox())!.y).toBeLessThan(headerBottom)
  await page.keyboard.press('Shift+Tab')
  await expect(displayName).toBeFocused()
  await expect(displayName).toBeInViewport({ ratio: 1 })
  expect((await displayName.boundingBox())!.y).toBeGreaterThanOrEqual(headerBottom)
})

test.describe('account header on a phone with a cutout', () => {
  test.use({ viewport: { width: 640, height: 360 }, isMobile: true })

  test('Log in opens the account header clear of the cutout', async ({ page }, testInfo) => {
    await page.goto('/register')
    const session = await page.context().newCDPSession(page)
    await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { left: 48, right: 48, top: 32 } })
    await page.getByRole('link', { name: 'Log in', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Log in', exact: true })).toBeVisible()
    await expect(page.locator('meta[name=viewport]')).toHaveAttribute('content', /viewport-fit=cover/)
    const brand = page.getByRole('banner').getByRole('link', { name: /Tadoku/ })
    const { left, top } = await brand.evaluate(node => node.getBoundingClientRect().toJSON())
    expect(left).toBeGreaterThanOrEqual(48)
    expect(top).toBeGreaterThanOrEqual(32)
    await page.screenshot({ path: testInfo.outputPath('login-cutout.png') })

    await session.send('Emulation.setSafeAreaInsetsOverride', { insets: {} })
    const withoutCutout = await brand.evaluate(node => node.getBoundingClientRect().top)
    expect(top).toBe(withoutCutout + 32)
  })
})

test('hydrated registration shows each answer and only leaves the form on success', async ({ page }, testInfo) => {
  await page.route(api, answerBrowser)
  const form = page.locator('form#register')
  // A fresh page per answer, so a message left by the previous answer can't satisfy the next one.
  const submit = async (answered: Answer | 'reset') => {
    await page.goto('/register')
    await waitForHydration(page)
    answer = answered
    sent.length = 0
    await form.getByLabel('Display name').fill(values.display_name)
    await form.getByLabel('Email').fill(values.email)
    await form.getByLabel('Password').fill(values.password)
    await form.getByRole('button', { name: 'Create account' }).click()
    await expect.poll(() => sent.length).toBe(1)
  }

  for (const failure of failures) {
    await test.step(failure.name, async () => {
      await submit(failure.answer)
      const shown = failure.field ? page.locator(`#register-${failure.field}-error`) : form.locator('.paper-flash--danger')
      await expect.soft(shown).toHaveText(failure.message)
      await expect.soft(form.getByRole('button', { name: 'Create account' })).toBeEnabled()
      expect.soft(new URL(page.url()).pathname, 'stays on the form').toBe('/register')
      await expect.soft(form.getByLabel('Email')).toHaveValue(values.email)
      expect.soft(sent, 'one request, no automatic retry').toEqual([{ method: 'POST', type: 'application/json', body: values }])
      if (failure.name.startsWith('registration budget')) {
        await page.screenshot({ path: testInfo.outputPath('hydrated-429.png'), fullPage: true })
        await page.setViewportSize({ width: 390, height: 844 })
        expect.soft(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits 390px').toBe(true)
        await page.screenshot({ path: testInfo.outputPath('hydrated-429-390.png'), fullPage: true })
        await page.setViewportSize({ width: 1280, height: 844 })
      }
    })
  }

  await test.step('201 with a session continues to the account', async () => {
    await stubAvatars(page)
    await submit({ status: 201, body: created, cookie })
    await expect(page.getByRole('heading', { name: 'Account settings', exact: true })).toBeVisible()
    expect.soft(sent).toEqual([{ method: 'POST', type: 'application/json', body: values }])
  })
})

// The edge sets X-Real-IP to the browser's address; without it the API records authv2's pod as the client.
test('native registration forwards the request and only passes on a successful session cookie', async ({ page, request }, testInfo) => {
  const post = () => request.post('/actions/register', {
    form: values,
    headers: { Host: host, Origin: `https://${host}`, Cookie: 'tadoku_session_fixture=visitor', 'X-Dev-Branch': 'w2-register', 'X-Real-IP': '203.0.113.7' },
    maxRedirects: 0,
  })
  const forwarded = { origin: `https://${host}`, cookie: 'tadoku_session_fixture=visitor', branch: 'w2-register', realIp: '203.0.113.7', type: 'application/json', body: values }

  for (const failure of failures) {
    await test.step(failure.name, async () => {
      answer = failure.answer
      sent.length = 0
      const response = await post()
      expect.soft(response.status()).toBe(303)
      expect.soft(response.headers()['cache-control']).toBe('private, no-store')
      expect.soft(response.headers()['set-cookie'], 'no session cookie').toBeUndefined()
      const location = new URL(response.headers().location)
      expect.soft(location.pathname).toBe('/register')
      expect.soft(location.searchParams.get('form')).toBe('register')
      expect.soft(sent, 'one forwarded request, no automatic retry').toEqual([forwarded])

      // A native rejection is shown on the form, not on a field: the redirect carries only the error code.
      await page.goto(`/register${location.search}`)
      await expect.soft(page.locator('form#register .paper-flash--danger')).toHaveText(failure.native ?? failure.message)
      if (failure.name.startsWith('registration budget')) {
        await page.screenshot({ path: testInfo.outputPath('native-429.png'), fullPage: true })
      }
    })
  }

  await test.step('201 with a session passes its cookie on and continues', async () => {
    answer = { status: 201, body: created, cookie }
    sent.length = 0
    const response = await post()
    expect.soft(response.status()).toBe(303)
    expect.soft(response.headers().location).toBe(`https://${host}/`)
    expect.soft(response.headers()['set-cookie']).toBe(cookie)
    expect.soft(response.headers()['cache-control']).toBe('private, no-store')
    expect.soft(sent).toEqual([forwarded])
  })
})

// Bots fill every field they find; people, keyboards and screen readers never reach the decoy, and the API bans an
// account whose sign-up filled it. A sign-up that leaves it empty sends the same body as before.
test('only a filled decoy field reaches the API, from either submission path', async ({ page, request }) => {
  await page.route(api, answerBrowser)
  await page.goto('/register')
  await waitForHydration(page)
  const form = page.locator('form#register')
  const decoy = form.locator('input[name="favorite_book"]')
  await expect(decoy).toHaveCount(1)
  await expect(form.getByRole('textbox')).toHaveCount(3)
  expect(await decoy.evaluate(input => input.getBoundingClientRect().right <= 0), 'off-screen').toBe(true)
  await form.getByLabel('Password').focus()
  await page.keyboard.press('Tab')
  await expect(form.getByRole('button', { name: 'Create account' })).toBeFocused()

  const filled = { ...values, favorite_book: 'Buy cheap pills' }
  answer = { status: 201, body: created, cookie }
  await form.getByLabel('Display name').fill(values.display_name)
  await form.getByLabel('Email').fill(values.email)
  await form.getByLabel('Password').fill(values.password)
  await decoy.fill(filled.favorite_book)
  await form.getByRole('button', { name: 'Create account' }).click()
  await expect.poll(() => sent.length).toBe(1)
  expect.soft(sent[0]?.body, 'hydrated').toEqual(filled)

  sent.length = 0
  const response = await request.post('/actions/register', {
    form: filled,
    headers: { Host: host, Origin: `https://${host}` },
    maxRedirects: 0,
  })
  expect.soft(response.status()).toBe(303)
  expect.soft(response.headers()['set-cookie']).toBe(cookie)
  expect.soft(sent[0]?.body, 'native').toEqual(filled)

  // A browser without JavaScript posts the empty decoy too.
  sent.length = 0
  await request.post('/actions/register', {
    form: { ...values, favorite_book: '' },
    headers: { Host: host, Origin: `https://${host}` },
    maxRedirects: 0,
  })
  expect.soft(sent[0]?.body, 'native, empty decoy').toEqual(values)
})

test('a session outage after sending a recovery link keeps the confirmation focused', async ({ page }) => {
  await stubAvatars(page)
  await page.route(`${identity}/recovery`, async route => {
    if (route.request().method() === 'POST') session = undefined
    await answerBrowser(route)
  })
  await page.goto('/recovery')
  await waitForHydration(page)
  await page.getByLabel('Email').fill(values.email)
  expect(sessionReads).toContain(200)
  answer = { status: 202 }
  await page.getByRole('button', { name: 'Send recovery link' }).click()
  await expect(page.getByRole('heading', { name: 'Check your email', level: 1 })).toBeFocused()
  await expect(page.getByRole('main').getByRole('status')).toContainText('If an account uses that address')
  expect(sessionReads.at(-1)).toBe(503)
  expect(sent).toHaveLength(1)
  await page.getByRole('link', { name: 'send another link' }).click()
  await expect(page.getByRole('heading', { name: 'We can’t reach your account right now' })).toBeVisible()
  expect(sent).toHaveLength(1)
})

test('recovery asks for a link, then saves a new password and continues', async ({ page }) => {
  const destination = 'https://tadoku.lab/leaderboard'
  await stubAvatars(page)
  await page.route(`${identity}/recovery`, answerBrowser)
  await page.route(destination, route => route.fulfill({ contentType: 'text/html', body: '<title>Leaderboard</title>' }))

  await page.goto(`/recovery?return_to=${encodeURIComponent(destination)}`)
  await waitForHydration(page)
  const documentStart = await page.evaluate(() => performance.timeOrigin)
  const send = page.getByRole('button', { name: 'Send recovery link' })
  answer = { status: 503 }
  await page.getByLabel('Email').fill(values.email)
  await send.click()
  await expect(page.getByText(unavailable)).toBeVisible()
  await expect(page).toHaveTitle('Reset your password · Tadoku')
  await expect(page.getByLabel('Email')).toHaveValue(values.email)

  answer = { status: 202 }
  sent.length = 0
  await send.click()
  await expect(page.getByRole('heading', { level: 1, name: 'Check your email' })).toBeFocused()
  await expect(page).toHaveTitle('Check your email · Tadoku')
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStart)
  await expect(page).toHaveURL(url => url.pathname === '/recovery' && url.searchParams.get('sent') === '1'
    && url.searchParams.get('return_to') === destination)
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: 'send another link' })).toBeFocused()
  expect(sent).toEqual([{ method: 'POST', type: 'application/json', body: { email: values.email, return_to: destination } }])

  // The API answers the emailed link with a session and a redirect to this address.
  session = created
  sent.length = 0
  await page.unroute(`${identity}/recovery`)
  await page.route(`${identity}/settings/password`, answerBrowser)
  await page.goto(`/?edit=password&return_to=${encodeURIComponent(destination)}`)
  await waitForHydration(page)
  answer = { status: 204 }
  await settingRow(page, 'Password').getByLabel('New password').fill(values.password)
  await settingRow(page, 'Password').getByRole('button', { name: 'Save password and continue' }).click()
  await page.waitForURL(destination)
  expect(sent).toEqual([{ method: 'PUT', type: 'application/json', body: { password: values.password } }])
})

test('deletion requires the account email and shows confirmation when accepted', async ({ page }) => {
  session = created
  answer = { status: 202 }
  await stubAvatars(page)
  await page.route(`${identity}/settings/account-deletion`, answerBrowser)
  await page.goto('/settings?tab=security')
  await waitForHydration(page)
  await page.getByRole('link', { name: 'Delete account', exact: true }).click()
  const email = page.getByLabel('Type your email address to confirm')
  const submit = page.getByRole('button', { name: 'Delete my account' })
  await email.fill('other@example.test')
  await expect(submit).toBeDisabled()
  await email.fill(values.email)
  await submit.click()
  await expect(page.getByRole('heading', { level: 1, name: 'Your account is deleted' })).toBeVisible()
  expect(sent).toEqual([{ method: 'POST', type: 'application/json', body: { email: values.email } }])
})
