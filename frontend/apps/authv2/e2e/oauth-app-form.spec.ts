import { test, expect, type Page } from '@playwright/test'
import { waitForHydration } from './support'
import { forwarded, id, nativePage, state, serveOAuthFixture, watchErrors } from './oauth-fixture'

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
  // A row's message waits until the row is left, and clears once it is fixed.
  await url(page, 1).fill('http://localhost:3000/callback')
  await expect(url(page, 1)).toHaveAccessibleDescription('')
  // Tab moves to the row's Remove button; the message shows straight away.
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Remove redirect URL 1' })).toBeFocused()
  await expect(url(page, 1)).toHaveAccessibleDescription('Use 127.0.0.1 or [::1] instead of localhost')
  await expect(url(page, 1)).toHaveAttribute('aria-invalid', 'true')
  await url(page, 1).fill('https://app.example.com/callback')
  await url(page, 1).blur()
  await expect(url(page, 1)).toHaveAccessibleDescription('')
  await expect(url(page, 1)).toHaveAttribute('aria-invalid', 'false')

  // A loopback URL on a public app is already covered; the same URL twice is refused.
  await url(page, 1).fill('http://127.0.0.1:8080/callback')
  await url(page, 1).blur()
  await expect(url(page, 1)).toHaveAccessibleDescription('Covered by the built-in loopback callback')
  await expect(url(page, 1)).toHaveAttribute('aria-invalid', 'false')
  await page.getByRole('button', { name: 'Add URL' }).click()
  await url(page, 2).fill('http://127.0.0.1:8080/callback')
  await url(page, 2).blur()
  await expect(url(page, 2)).toHaveAccessibleDescription('Already added')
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
        await page.getByRole('button', { name: 'Create app' }).click()
        await expect(heading(page)).toHaveText('Shiori Two')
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
