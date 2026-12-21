import { test, expect, type Page } from '@playwright/test'
import { expectContained } from './support'
import { accountHeaders, authorize, codePage, consent, handOffCookie, nativePage, serveOAuthFixture, state, watchErrors } from './oauth-fixture'

// The code page at /oauth/code, where a paste-back sign-in's code lands, behind the oauth-apps flag.
// Failure modes: a page that shows while the API hides the operations; a code page that can be framed or sends its URL
// on; an approval that doesn't name the app or count down; a hand-off that names its app for another code or a denial,
// or counts with a wrong browser clock; a page that needs the hand-off to show the code or a denial.
serveOAuthFixture()

const main = (page: Page) => page.getByRole('main')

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
  await expect(page.getByRole('button', { name: 'Copy code', exact: true })).toHaveText('Copy', { useInnerText: true })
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
