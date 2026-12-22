import type { Page, Request } from '@playwright/test'
import { expect, hydrated, test, webv3 } from './logging-fixtures'

const endpoint = '/client-error'

/** Every report the page sends from now on. */
function reports(page: Page) {
  const sent: Request[] = []
  page.on('request', request => { if (new URL(request.url()).pathname === endpoint) sent.push(request) })
  return sent
}

// `frontend/scripts/smoke-webv3-image.mjs` finds the `client_error` lines these reports write in the container's log.
test('an uncaught error and an unhandled rejection in the browser are each reported once, without the query', async ({ page }) => {
  test.skip(!webv3, 'Set WEBV3_BASE_URL')
  const sent = reports(page)
  await page.goto('/?token=e2e-secret')
  await hydrated(page)

  await page.evaluate(() => { setTimeout(() => { throw new Error('e2e client error') }) })
  await expect.poll(() => sent.length).toBe(1)
  await page.evaluate(() => { void Promise.reject(new Error('e2e client rejection')) })
  await expect.poll(() => sent.length).toBe(2)

  expect(sent.map(request => request.postDataJSON())).toMatchObject([
    { kind: 'error', message: 'e2e client error', path: '/', stack: expect.any(String), build: expect.any(String) },
    { kind: 'unhandledrejection', message: 'e2e client rejection', path: '/' },
  ])
  for (const request of sent) {
    expect(request.postData()).not.toContain('e2e-secret')
    expect((await request.response())?.status()).toBe(204)
  }
})

// Safari cancels the scripts a page is still loading when its visitor leaves, and fails their imports.
test('leaving a page while a script loads reports nothing', async ({ page }) => {
  test.skip(!webv3, 'Set WEBV3_BASE_URL')
  const sent = reports(page)
  await page.route('**/e2e-entry.js', route => route.fulfill({ contentType: 'text/javascript', body: "import('/e2e-slow.js')" }))
  await page.route('**/e2e-slow.js', () => {})
  await page.goto('/')
  await hydrated(page)

  const loading = page.waitForRequest('**/e2e-slow.js')
  await page.addScriptTag({ url: '/e2e-entry.js', type: 'module' })
  await loading
  await page.goto('/blog/1')
  await hydrated(page)
  expect(sent.map(request => request.postData())).toEqual([])
})

test('errors are reported again when leaving a page is called off', async ({ page }) => {
  test.skip(!webv3, 'Set WEBV3_BASE_URL')
  const sent = reports(page)
  // The browser stays on the page when an address answers 204.
  await page.route('**/e2e-stay', route => route.fulfill({ status: 204 }))
  await page.goto('/')
  await hydrated(page)
  await page.evaluate(() => { location.assign('/e2e-stay') })
  await expect.poll(async () => {
    await page.evaluate(() => { setTimeout(() => { throw new Error('e2e error after staying') }) })
    return sent.length
  }, { timeout: 10_000 }).toBe(1)
})

// The smoke script checks the line this writes: none of `SECRET`, `token=` or the address, with the frames' coordinates.
test('a report is accepted with tokens in its URLs and an email address, which the server redacts', async ({ request }) => {
  test.skip(!webv3, 'Set WEBV3_BASE_URL')
  const urls = [
    'https://example.com/?return_to=https://other.example/?token=SECRET',
    'https://example.com/#access_token=prefix:SECRET',
    '/logs/new?token=SECRET',
    '?token=SECRET',
  ]
  const response = await request.post(endpoint, {
    data: JSON.stringify({
      kind: 'error',
      message: `e2e redaction ${urls.join(' ')} Invalid email alice@example.com`,
      stack: [
        'Error: Invalid email alice@example.com',
        '    at render (https://tadoku.app/assets/index-abc.js:12:34)',
        '    at https://tadoku.app/assets/index-abc.js?token=SECRET:56:78',
        `    at load (${urls[0]})`,
        'submit@https://tadoku.app/assets/index-abc.js#token=SECRET:9:10',
      ].join('\n'),
      path: '/logs/new',
      build: 'e2e',
    }),
    headers: { 'content-type': 'text/plain' },
  })
  expect(response.status()).toBe(204)
})

test('the report endpoint answers 400 to a report it cannot accept, never a 5xx', async ({ request }) => {
  test.skip(!webv3, 'Set WEBV3_BASE_URL')
  const valid = { kind: 'error', message: 'e2e rejected report', path: '/', build: 'e2e' }
  const invalid = [
    'not json',
    '[]',
    JSON.stringify({ ...valid, kind: 'other' }),
    JSON.stringify({ ...valid, path: 'https://tadoku.app/' }),
    JSON.stringify({ ...valid, extra: true }),
    JSON.stringify({ ...valid, message: 'x'.repeat(20_000) }),
    'x'.repeat(1_000_000),
  ]
  for (const data of invalid) {
    const response = await request.post(endpoint, { data, headers: { 'content-type': 'text/plain' } })
    expect(response.status(), data.slice(0, 40)).toBe(400)
  }
})
