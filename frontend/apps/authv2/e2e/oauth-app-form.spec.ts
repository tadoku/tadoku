import { test, expect, type Page } from '@playwright/test'
import { waitForHydration } from './support'
import { forwarded, host, id, nativePage, state, serveOAuthFixture, watchErrors } from './oauth-fixture'

// Create app: scope-first permissions, the client type, and the redirect URL editor.
// Failure modes: a scope card that leads with prose instead of its identifier or misstates what it grants; logs:write
// without logs:read that hides what it can't do; a client type without its archetypes; a row error shown before the row
// is left or that survives the fix; more than 10 URLs; built-in callbacks listed for a server app; a server app without URLs that
// doesn't say users can't sign in; a refusal shown on the wrong row or field; a write with extra or missing fields; a
// client secret that isn't shown after create, or is shown again on reload.
serveOAuthFixture()

const heading = (page: Page) => page.getByRole('heading', { level: 1 })
const url = (page: Page, n: number) => page.getByRole('textbox', { name: `Redirect URL ${n}`, exact: true })

test('the redirect URL editor checks each URL as the API does', async ({ page }) => {
  const errors = watchErrors(page)
  await page.goto('/apps/new')
  await waitForHydration(page)
  await expect(page.getByRole('list', { name: 'Built-in' }).getByRole('listitem')).toHaveCount(3)
  await expect(page.getByText('No custom URLs')).toBeVisible()
  await expect(page.getByText('Signs in through')).toHaveCount(0)

  await page.getByRole('button', { name: 'Add URL' }).click()
  await expect(url(page, 1)).toBeFocused()
  // A loopback URL on a public app is already covered.
  await url(page, 1).fill('http://127.0.0.1:8080/callback')
  await url(page, 1).blur()
  await expect(url(page, 1)).toHaveAccessibleDescription('Covered by the built-in loopback callback')
  await expect(url(page, 1)).not.toHaveAttribute('aria-invalid')
  // A row's message waits until the row is left, and clears once it is fixed.
  await page.getByRole('button', { name: 'Add URL' }).click()
  await url(page, 2).fill('http://127.0.0.1:8080/callback')
  await expect(url(page, 2)).toHaveAccessibleDescription('')
  // Tab moves to the row's Remove button; the message shows straight away.
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Remove redirect URL 2' })).toBeFocused()
  await expect(url(page, 2)).toHaveAccessibleDescription('Already added')
  await expect(url(page, 2)).toHaveAttribute('aria-invalid', 'true')
  await url(page, 2).fill('http://127.0.0.1:9090/callback')
  await url(page, 2).blur()
  await expect(url(page, 2)).toHaveAccessibleDescription('Covered by the built-in loopback callback')
  await expect(url(page, 2)).not.toHaveAttribute('aria-invalid')
  await page.getByRole('button', { name: 'Remove redirect URL 2' }).click()
  await expect(url(page, 2)).toHaveCount(0)
  await expect(url(page, 1)).toBeFocused()

  await page.getByRole('radio', { name: /Runs on your server/ }).check()
  await expect(page.getByRole('list', { name: 'Built-in' })).toHaveCount(0)
  await expect(url(page, 1)).toHaveAccessibleDescription('')
  await page.getByRole('button', { name: 'Remove redirect URL 1' }).click()
  await expect(page.getByText('Add a redirect URL so users can sign in')).toBeVisible()

  for (let n = 1; n <= 10; n++) await page.getByRole('button', { name: 'Add URL' }).click()
  await expect(page.getByRole('button', { name: 'Add URL' })).toBeDisabled()
  await expect(page.getByRole('textbox', { name: /^Redirect URL \d+$/ })).toHaveCount(10)
  await expect(page.getByText('0 of 10')).toBeVisible()
  expect(errors).toEqual([])
})

test('Create app leads each permission with its scope and each client type with who keeps the secret', async ({ page }) => {
  await page.goto('/apps/new')
  await waitForHydration(page)
  const permissions = page.getByRole('group', { name: 'Choose only the permissions your app needs.' }).getByRole('checkbox')
  await expect(permissions).toHaveCount(3)
  for (const [n, scope] of ['profile:read', 'logs:read', 'logs:write'].entries()) await expect(permissions.nth(n)).toHaveAccessibleName(scope)
  const write = page.getByRole('checkbox', { name: 'logs:write' })
  await expect(write).toHaveAccessibleDescription(/Create, edit and delete logs.*Score preview.*Contest submission.*Join contests.*Read or export logs/)
  await page.getByRole('checkbox', { name: 'logs:read' }).check()
  await expect(write).not.toHaveAccessibleDescription(/Read or export logs/)
  await expect(page.getByRole('checkbox', { name: 'profile:read' })).toHaveAccessibleDescription(/User ID and display name.*Email, password and settings/)
  const publicClient = page.getByRole('radio', { name: /Runs on users’ devices/ })
  await expect(publicClient).toBeChecked()
  await expect(publicClient).toHaveAccessibleName(/Desktop, mobile, command-line or browser-only app.*No client secret.*Loopback and code-page callbacks built in/)
  await expect(page.getByRole('radio', { name: /Runs on your server/ }))
    .toHaveAccessibleName(/Web app with a backend, or a bot you host.*Client secret stays on your server.*Your exact redirect URLs only/)
  await expect(page.getByText('Same permissions, PKCE and refresh tokens for both.')).toBeVisible()
})

test('Create app focuses Name from Settings and reveals the created app heading', async ({ page }) => {
  await page.setViewportSize({ width: 1140, height: 500 })
  await page.goto('/settings?tab=apps')
  await waitForHydration(page)
  const start = await page.evaluate(() => performance.timeOrigin)
  await page.getByRole('link', { name: 'Create app' }).click()
  const name = page.getByRole('textbox', { name: 'Name' })
  await expect(name).toBeFocused()
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(start)
  await name.fill('Reading notebook')
  await page.getByRole('checkbox', { name: 'profile:read' }).check()
  const create = page.getByRole('button', { name: 'Create app' })
  await create.focus()
  await expect(heading(page)).not.toBeInViewport()
  await create.press('Enter')
  await expect(heading(page)).toHaveText('Reading notebook')
  await expect(heading(page)).toBeFocused()
  await page.screenshot({ path: test.info().outputPath('created.png') })
  await expect(heading(page)).toBeInViewport({ ratio: 1 })
})

test('a row message follows its current value, and a fixed form sends at once', async ({ page }) => {
  const errors = watchErrors(page)
  state.apps = state.apps.slice(0, 2)
  await page.goto('/apps/new')
  await waitForHydration(page)
  await page.getByRole('textbox', { name: 'Name' }).fill('Shiori Two')
  await page.getByRole('checkbox', { name: 'profile:read' }).check()
  const loopback = 'http://127.0.0.1:8080/callback'

  // Removing the row being typed in leaves nothing behind for the next row.
  await page.getByRole('button', { name: 'Add URL' }).click()
  await url(page, 1).fill(loopback)
  await page.getByRole('button', { name: 'Remove redirect URL 1' }).click()
  await page.getByRole('button', { name: 'Add URL' }).click()
  await url(page, 1).fill(loopback)
  await expect(url(page, 1)).toHaveAccessibleDescription('')

  // Removing the first of two equal rows clears the repeat.
  await page.getByRole('button', { name: 'Add URL' }).click()
  await url(page, 2).fill(loopback)
  await page.keyboard.press('Tab')
  await expect(url(page, 2)).toHaveAccessibleDescription('Already added')
  await page.getByRole('button', { name: 'Remove redirect URL 1' }).click()
  await expect(url(page, 1)).toHaveAccessibleDescription('Covered by the built-in loopback callback')
  await expect(url(page, 1)).not.toHaveAttribute('aria-invalid')

  // A row fixed without leaving it sends on the first try.
  await page.getByRole('button', { name: 'Add URL' }).click()
  await url(page, 2).fill(loopback)
  await page.keyboard.press('Tab')
  await expect(url(page, 2)).toHaveAccessibleDescription('Already added')
  await url(page, 2).fill('https://app.example.test/callback')
  // A refusal of a line the rows don't have shows on the form, and the next send goes through.
  state.refuse = { status: 400, body: { code: 'invalid_redirect_uri', line: 5, message: 'invalid' } }
  await url(page, 2).press('Enter')
  await expect(page.getByText('Enter a valid redirect URL on line 5. Nothing changed.', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Create app' }).click()
  await expect(heading(page)).toHaveText('Shiori Two')
  const sent = { name: 'Shiori Two', scopes: ['profile:read'], server: false, redirect_uris: [loopback, 'https://app.example.test/callback'] }
  expect(state.writes.map(write => write.body)).toEqual([sent, sent])
  expect(errors).toEqual([])
})

test('oversized app forms without JavaScript explain the refusal in Settings', async ({ browser }, testInfo) => {
  const native = await nativePage(browser, testInfo)
  const uris = Array.from({ length: 10 }, (_, n) => `https://app.example.test/${n}/`.padEnd(2040, ':'))
  await native.page.goto('/apps/new')
  await native.page.getByRole('textbox', { name: 'Name' }).fill('Long callbacks')
  await native.page.getByRole('checkbox', { name: 'profile:read' }).check()
  await native.page.getByRole('radio', { name: /Runs on your server/ }).check()
  await native.page.getByRole('textbox', { name: 'Redirect URLs' }).fill(uris.join('\n'))
  const { to, posted } = await native.submit('Create app')
  expect(Buffer.byteLength(posted.toString())).toBeGreaterThan(32_768)
  expect(to).toBe('/settings?tab=apps&app_form_too_large=1')
  await native.page.goto(to)
  await expect(native.page.getByText('The app form is too large. Nothing changed.', { exact: true })).toBeVisible()
  for (const action of ['app-update', 'app-secret', 'app-delete']) {
    const response = await native.page.request.post(`/actions/${action}`, {
      headers: { Host: host, Origin: `https://${host}` },
      form: { id: id(1), redirect_uris: uris.join('\n') },
      maxRedirects: 0,
    })
    expect(response.status()).toBe(303)
    expect(response.headers().location).toBe(`https://${host}${to}`)
  }
  expect(state.writes).toEqual([])
  await native.context.close()
})

// The API takes 10 redirect URLs of 2,048 bytes each, which is more than 16 KiB of form.
test('a form without JavaScript carries ten long redirect URLs', async ({ browser }, testInfo) => {
  const uris = Array.from({ length: 10 }, (_, n) => `https://app.example.test/callback/${n}`.padEnd(2040, 'a'))
  const native = await nativePage(browser, testInfo)
  await native.page.goto('/apps/new')
  await native.page.getByRole('textbox', { name: 'Name' }).fill('Shiori Two')
  await native.page.getByRole('checkbox', { name: 'profile:read' }).check()
  await native.page.getByRole('radio', { name: /Runs on your server/ }).check()
  await native.page.getByRole('textbox', { name: 'Redirect URLs' }).fill(uris.join('\n'))
  const created = await native.submit('Create app')
  expect(Buffer.byteLength(created.posted.toString())).toBeGreaterThan(16_384)
  expect(created.to).toBe(`/apps/${id(9)}?created=1`)
  expect(state.writes).toEqual([forwarded('POST', '/identity/oauth/apps', { name: 'Shiori Two', scopes: ['profile:read'], server: true, redirect_uris: uris })])
  await native.context.close()
})

for (const javaScriptEnabled of [true, false]) {
  test.describe(javaScriptEnabled ? 'hydrated' : 'without JavaScript', () => {
    test.use({ javaScriptEnabled })

    test('Create app sends the form and shows the client secret once', async ({ page, browser }, testInfo) => {
      const errors = watchErrors(page)
      state.apps = state.apps.slice(0, 2)
      const sent = { name: 'Shiori Two', scopes: ['profile:read', 'logs:write'], server: true, redirect_uris: ['https://bot.example.test/callback'] }
      const fill = async (target: Page) => {
        await target.goto('/apps/new')
        if (javaScriptEnabled) await waitForHydration(target)
        await target.getByRole('textbox', { name: 'Name' }).fill('Shiori Two')
        await target.getByRole('checkbox', { name: 'profile:read' }).check()
        await target.getByRole('checkbox', { name: 'logs:write' }).check()
        await target.getByRole('radio', { name: /Runs on your server/ }).check()
      }

      if (javaScriptEnabled) {
        await page.goto('/apps/new')
        await waitForHydration(page)
        await page.getByRole('button', { name: 'Create app' }).click()
        await expect(page.getByText('Enter an app name.')).toBeVisible()
        await expect(page.getByText('Choose at least one permission.')).toBeVisible()
        await expect(page.getByRole('textbox', { name: 'Name' })).toBeFocused()
        // Any permission clears the group's check, not only the card that shows it.
        await page.getByRole('checkbox', { name: 'logs:read' }).check()
        await expect(page.getByText('Choose at least one permission.')).toHaveCount(0)
        await expect(page.getByRole('checkbox', { name: 'profile:read' })).not.toHaveAttribute('aria-invalid', 'true')
        expect(state.writes).toEqual([])
        await fill(page)
        await page.getByRole('button', { name: 'Add URL' }).click()
        await url(page, 1).fill('https://bot.example.test/callback')
        await page.getByRole('button', { name: 'Add URL' }).click()
        await url(page, 2).fill('https://bot.example.test/callback')
        // A row the editor refuses stops the submit and gets focus.
        await page.getByRole('button', { name: 'Create app' }).click()
        await expect(url(page, 2)).toHaveAccessibleDescription('Already added')
        await expect(url(page, 2)).toBeFocused()
        expect(state.writes).toEqual([])
        // A blank row before the URL: the API counts only the URLs it was sent, and its refusal still lands on the row.
        await url(page, 1).fill('')
        state.refuse = { status: 400, body: { code: 'invalid_redirect_uri', line: 1, message: 'invalid' } }
        await page.getByRole('button', { name: 'Create app' }).click()
        await expect(url(page, 2)).toHaveAccessibleDescription('Enter a valid redirect URL. Nothing changed.')
        await expect(url(page, 2)).toBeFocused()
        await expect(url(page, 1)).toHaveAccessibleDescription('')
        // A refusal stands until its row changes.
        await url(page, 2).fill('https://bot.example.test/callbac')
        await url(page, 2).fill('https://bot.example.test/callback')
        await expect(url(page, 2)).toHaveAccessibleDescription('')
        state.refuse = { status: 403, body: { code: 'banned_account', message: 'banned' } }
        await page.getByRole('button', { name: 'Create app' }).click()
        await expect(page.getByRole('alert')).toHaveText('Your account is banned, so you can’t connect or create apps. Nothing changed.')
        await page.getByRole('button', { name: 'Create app' }).press('Enter')
        await expect(heading(page)).toHaveText('Shiori Two')
        // The app's details replace the form and its focused button without a navigation.
        await expect(heading(page)).toBeFocused()
        expect(state.writes.map(write => write.body)).toEqual([sent, sent, sent])
      } else {
        const native = await nativePage(browser, testInfo)
        await fill(native.page)
        await native.page.getByRole('textbox', { name: 'Redirect URLs' }).fill(' https://bot.example.test/callback \n\nnot a url\n')
        state.refuse = { status: 400, body: { code: 'invalid_redirect_uri', line: 2, message: 'invalid' } }
        const refused = await native.submit('Create app')
        await native.page.goto(refused.to)
        await expect(native.page.getByText('Enter a valid redirect URL on line 3.')).toBeVisible()
        await fill(native.page)
        await native.page.getByRole('textbox', { name: 'Redirect URLs' }).fill('https://bot.example.test/callback')
        const created = await native.submit('Create app')
        expect(created.posted.get('name')).toBe('Shiori Two')
        expect(created.posted.get('server')).toBe('on')
        expect(state.writes).toEqual([forwarded('POST', '/identity/oauth/apps', sent)])
        expect(created.to).toBe(`/apps/${id(9)}?created=1`)
        const [cookie] = created.cookies
        expect(cookie).toMatch(/HttpOnly/i)
        expect(cookie).toMatch(/SameSite=Strict/i)
        expect(cookie).toMatch(new RegExp(`Path=/apps/${id(9)}(;|$)`))
        expect(cookie).toMatch(/Max-Age=60/)
        const [pair] = cookie.split(';')
        const [name, value] = pair.split('=')
        await page.context().addCookies([{ name, value, domain: '127.0.0.1', path: `/apps/${id(9)}` }])
        await native.context.close()
        await page.goto(created.to)
      }

      await expect(heading(page)).toHaveText('Shiori Two')
      await expect(page.getByRole('main')).toContainText('App created')
      const credentials = page.getByRole('region', { name: 'Credentials' })
      await expect(credentials).toContainText('tdk_app_newnewne')
      await expect(credentials).toContainText('tdk_secret_created')
      await expect(credentials).toContainText('Copy the client secret now. You won’t see it again.')
      await expect(page.getByRole('button', { name: 'Copy client secret' })).toHaveCount(javaScriptEnabled ? 1 : 0)
      if (javaScriptEnabled) await expect(page.getByRole('button', { name: 'Copy client secret', exact: true })).toHaveText('Copy', { useInnerText: true })
      await page.screenshot({ path: testInfo.outputPath(`app-created-${javaScriptEnabled ? 'hydrated' : 'native'}.png`), fullPage: true })
      await page.goto(`/apps/${id(9)}`)
      await expect(heading(page)).toHaveText('Shiori Two')
      await expect(page.getByRole('main')).not.toContainText('tdk_secret')
      await page.goto(`/apps/${id(9)}?created=1`)
      await expect(page.getByRole('main')).not.toContainText('tdk_secret')
      expect(errors).toEqual([])
    })
  })
}
