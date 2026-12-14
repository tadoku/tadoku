import { test, expect, type Page } from '@playwright/test'
import { expectContained, waitForHydration } from './support'
import {
  forwarded, id, nativePage, row, seedApps, state, serveOAuthFixture, watchErrors, year,
} from './oauth-fixture'

// Your apps: the developer's list, New app, the app page, Edit, Regenerate secret and Delete.
// Failure modes: a status, count or date that doesn't follow the copy; New app offered at the limit; an Edit or
// Regenerate action on an app that can't change; a write with extra or missing fields or (native) without the account
// Origin; a refusal shown on the wrong field or line, or that doesn't say nothing changed; a client secret that isn't
// shown after create or regenerate, or is shown again on reload, or reaches a URL; a native secret cookie that isn't
// HttpOnly, Strict, short-lived and scoped to the app's page; a confirmation without the line the app's users or
// permissions call for.
serveOAuthFixture()

for (const javaScriptEnabled of [true, false]) {
  test.describe(javaScriptEnabled ? 'hydrated' : 'without JavaScript', () => {
    test.use({ javaScriptEnabled })

    test('Your apps lists each app with its status, count and creation date', async ({ page }, testInfo) => {
      await page.goto('/apps')
      if (javaScriptEnabled) await waitForHydration(page)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your apps')
      await expect(page.getByRole('link', { name: 'Developer documentation' })).toHaveAttribute('href', 'https://tadoku.github.io/tadoku/api/')
      await expect(row(page, 'Shiori')).toContainText('Not reviewed by Tadoku')
      await expect(row(page, 'Shiori')).toContainText('3 of 25 users connected · Created 13 Dec')
      await expect(row(page, 'Reading Tracker CLI')).toContainText('Approved')
      await expect(row(page, 'Reading Tracker CLI')).toContainText('1 user connected')
      await expect(row(page, 'Log Spammer')).toContainText('Suspended')
      await expect(row(page, 'Log Spammer')).toContainText('0 users connected')
      await expect(row(page, 'Full House')).toContainText(`25 of 25 users connected · Created 20 Nov ${year - 1}`)
      await expect(page.getByRole('link', { name: 'New app' })).toHaveAttribute('href', '/apps/new')
      await page.screenshot({ path: testInfo.outputPath('your-apps.png'), fullPage: true })

      state.apps = [...state.apps, { ...seedApps()[1], id: id(5), name: 'Fifth' }]
      await page.goto('/apps')
      await expect(page.getByText('You’ve reached the limit of 5 apps per account.')).toBeVisible()
      await expect(page.getByRole('link', { name: 'New app' })).toHaveCount(0)
      state.apps = []
      await page.goto('/apps')
      await expect(page.getByText('You haven’t created any apps yet')).toBeVisible()
    })

    test('an app page shows what its status allows', async ({ page }, testInfo) => {
      const errors = watchErrors(page)
      const detail = async (n: number) => {
        await page.goto(`/apps/${id(n)}`)
        if (javaScriptEnabled) await waitForHydration(page)
      }
      await detail(1)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Shiori')
      await expect(page.getByRole('main')).toContainText('Not reviewed by Tadoku')
      await expect(page.getByRole('main')).toContainText('3 of 25 users connected · Created 13 Dec')
      await expect(page.getByRole('main')).toContainText('Tadoku hasn’t reviewed your app yet. Up to 25 people can connect it.')
      await expect(page.getByRole('main')).toContainText('tdk_app_5h2n8v4d')
      await expect(page.getByRole('main')).not.toContainText('tdk_secret')
      await expect(page.getByRole('main')).toContainText('See the user’s display name and user ID · Read and export logs · Add, edit and delete logs')
      await expect(page.getByRole('region', { name: 'Redirect URLs' })).toContainText('None')
      await expect(page.getByRole('link', { name: 'Regenerate secret…' })).toHaveAttribute('href', `/apps/${id(1)}?view=regenerate`)
      await expect(page.getByRole('link', { name: /^Edit/ })).toHaveAttribute('href', `/apps/${id(1)}?view=edit`)
      await expect(page.getByRole('link', { name: 'Delete app…' })).toHaveAttribute('href', `/apps/${id(1)}?view=delete`)
      await expect(page.getByRole('link', { name: 'Back to your apps' })).toHaveAttribute('href', '/apps')
      await expect(page.getByRole('button', { name: 'Copy client ID' })).toHaveCount(javaScriptEnabled ? 1 : 0)
      await page.screenshot({ path: testInfo.outputPath('app-detail.png'), fullPage: true })

      await detail(2)
      await expect(page.getByRole('main')).toContainText('Tadoku has approved your app. The 25-user limit no longer applies.')
      await expect(page.getByRole('region', { name: 'Redirect URLs' }).getByRole('listitem'))
        .toHaveText(['https://tracker.example.test/callback', 'http://127.0.0.1/callback'])
      await expect(page.getByRole('region', { name: 'Client secret' })).toHaveCount(0)

      await detail(3)
      await expect(page.getByRole('main')).toContainText(`Tadoku suspended your app on 14 Dec. It can’t access connected accounts or accept new users until the suspension ends.`)
      await expect(page.getByRole('main')).toContainText('Reason: Duplicate logs')
      await expect(page.getByRole('link', { name: /^Edit/ })).toHaveCount(0)
      await expect(page.getByRole('link', { name: 'Regenerate secret…' })).toHaveCount(0)
      await expect(page.getByRole('link', { name: 'Delete app…' })).toBeVisible()

      await detail(4)
      await expect(page.getByRole('main')).toContainText('Your app has 25 users. No one else can connect until someone disconnects or Tadoku approves your app.')

      state.apps[2] = { ...state.apps[2], status: 'rejected', moderation: { at: `${year}-12-15T09:00:00Z`, reason: 'Spam' } }
      await detail(3)
      await expect(page.getByRole('main')).toContainText('Tadoku rejected your app on 15 Dec. Everyone has been disconnected. You can only delete this app.')
      await expect(page.getByRole('main')).toContainText('Reason: Spam')
      await expect(page.getByRole('link', { name: /^Edit/ })).toHaveCount(0)
      await expect(page.getByRole('link', { name: 'Delete app…' })).toBeVisible()
      await expectContained(page)
      await page.setViewportSize({ width: 390, height: 844 })
      await expectContained(page)
      expect(errors).toEqual([])
    })

    test('New app sends the form and shows the client secret once', async ({ page, browser }, testInfo) => {
      const errors = watchErrors(page)
      state.apps = state.apps.slice(0, 2)
      const fill = async (target: Page) => {
        await target.goto('/apps/new')
        if (javaScriptEnabled) await waitForHydration(target)
        await expect(target.getByText('Leave this blank if your app only uses local redirects, the Tadoku code page or device codes.')).toBeVisible()
        await target.getByLabel('App name').fill('Shiori Two')
        await target.getByLabel('See the user’s display name and user ID').check()
        await target.getByLabel('Add, edit and delete logs').check()
        await target.getByLabel('Runs on a server').check()
        await target.getByLabel('Redirect URLs').fill(' https://bot.example.test/callback \n\nnot a url\n')
      }
      const sent = { name: 'Shiori Two', scopes: ['profile:read', 'logs:write'], server: true, redirect_uris: ['https://bot.example.test/callback', 'not a url'] }
      const lineError = { status: 400, body: { code: 'invalid_redirect_uri', line: 2, message: 'invalid' } }

      if (javaScriptEnabled) {
        await page.goto('/apps/new')
        await waitForHydration(page)
        await page.getByRole('button', { name: 'Create app' }).click()
        await expect(page.getByText('Enter an app name.')).toBeVisible()
        expect(state.writes).toEqual([])
        await fill(page)
        await expect(page.getByText('Leave this blank if your app only uses device codes.')).toBeVisible()
        await expect(page.getByText('Leave this blank if your app only uses local redirects')).toHaveCount(0)
        state.refuse = lineError
        await page.getByRole('button', { name: 'Create app' }).click()
        await expect(page.locator('[id$="redirect_uris-error"]')).toHaveText('Enter a valid redirect URL on line 3.')
        // A field's refusal stands until the field changes.
        await page.getByLabel('Redirect URLs').fill('https://bot.example.test/callback')
        state.refuse = { status: 409, body: { code: 'app_limit_reached', message: 'limit' } }
        await page.getByRole('button', { name: 'Create app' }).click()
        await expect(page.getByRole('alert')).toHaveText('You’ve reached the limit of 5 apps per account.')
        state.refuse = { status: 403, body: { code: 'banned_account', message: 'banned' } }
        await page.getByRole('button', { name: 'Create app' }).click()
        await expect(page.getByRole('alert')).toHaveText('Your account is banned, so you can’t connect or create apps. Nothing changed.')
        await page.getByRole('button', { name: 'Create app' }).click()
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Shiori Two created.')
        const fixed = { ...sent, redirect_uris: ['https://bot.example.test/callback'] }
        expect(state.writes.map(write => write.body)).toEqual([sent, fixed, fixed, fixed])
      } else {
        const native = await nativePage(browser, testInfo)
        await fill(native.page)
        state.refuse = lineError
        const refused = await native.submit('Create app')
        await native.page.goto(refused.to)
        await expect(native.page.getByText('Enter a valid redirect URL on line 3.')).toBeVisible()
        await fill(native.page)
        const created = await native.submit('Create app')
        expect(created.posted.get('name')).toBe('Shiori Two')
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

      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Shiori Two created.')
      await expect(page.getByRole('main')).toContainText('tdk_app_newnewne')
      await expect(page.getByRole('main')).toContainText('tdk_secret_created')
      await expect(page.getByRole('main')).toContainText('Copy your client secret now. You won’t see it again.')
      await expect(page.getByRole('main')).toContainText('Keep it on your server. Don’t include it in your app’s source code.')
      await page.screenshot({ path: testInfo.outputPath(`app-created-${javaScriptEnabled ? 'hydrated' : 'native'}.png`), fullPage: true })
      await page.getByRole('link', { name: 'Done' }).click()
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Shiori Two')
      await page.reload()
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Shiori Two')
      await expect(page.getByRole('main')).not.toContainText('tdk_secret')
      await page.goto(`/apps/${id(9)}?created=1`)
      await expect(page.getByRole('main')).not.toContainText('tdk_secret')
      expect(errors).toEqual([])
    })

    test('Edit saves permissions and redirect URLs and warns about each change', async ({ page, browser }, testInfo) => {
      const body = { scopes: ['profile:read', 'logs:read'], redirect_uris: ['https://bot.example.test/callback'] }
      const target = javaScriptEnabled ? { page, submit: undefined, context: undefined } : await nativePage(browser, testInfo)
      await target.page.goto(`/apps/${id(1)}?view=edit`)
      if (javaScriptEnabled) await waitForHydration(page)
      await expect(target.page.getByRole('heading', { level: 1 })).toHaveText('Edit Shiori')
      await expect(target.page.getByLabel('Add, edit and delete logs')).toBeChecked()
      await target.page.getByLabel('Add, edit and delete logs').uncheck()
      await target.page.getByLabel('Redirect URLs').fill('https://bot.example.test/callback')
      if (javaScriptEnabled) {
        await expect(page.getByRole('main')).toContainText('As soon as you save, your app loses these permissions for all users.')
        await expect(page.getByRole('main')).toContainText('Add, edit and delete logs')
        await page.screenshot({ path: testInfo.outputPath('app-edit.png'), fullPage: true })
        await page.getByRole('button', { name: 'Save changes' }).click()
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Shiori')
        expect(state.writes).toEqual([{ method: 'PUT', path: `/identity/oauth/apps/${id(1)}`, body }])
      } else {
        const saved = await target.submit!('Save changes')
        expect(state.writes).toEqual([forwarded('PUT', `/identity/oauth/apps/${id(1)}`, body)])
        expect(saved.to).toBe(`/apps/${id(1)}?saved=1`)
        await target.context!.close()
        await page.goto(saved.to)
      }
      await expect(page.getByRole('status').filter({ hasText: 'Changes saved.' })).toBeVisible()
      await expect(page.getByRole('main')).toContainText('See the user’s display name and user ID · Read and export logs')
      await expect(page.getByRole('region', { name: 'Redirect URLs' })).toContainText('https://bot.example.test/callback')
    })

    test('Regenerate and Delete confirm first and then act', async ({ page, browser }, testInfo) => {
      const target = javaScriptEnabled ? { page, submit: undefined, context: undefined } : await nativePage(browser, testInfo)
      await target.page.goto(`/apps/${id(1)}?view=regenerate`)
      if (javaScriptEnabled) await waitForHydration(page)
      await expect(target.page.getByRole('heading', { level: 1 })).toHaveText('Regenerate the client secret for Shiori?')
      await expect(target.page.getByRole('main')).toContainText('The old secret will stop working right away. Update your server with the new one.')
      await expect(target.page.getByRole('main')).toContainText('Users will stay connected.')
      await expect(target.page.getByRole('link', { name: 'Cancel' })).toHaveAttribute('href', `/apps/${id(1)}`)
      if (javaScriptEnabled) {
        await page.getByRole('button', { name: 'Regenerate secret' }).click()
      } else {
        const regenerated = await target.submit!('Regenerate secret')
        expect(regenerated.to).toBe(`/apps/${id(1)}?regenerated=1`)
        const [name, value] = regenerated.cookies[0].split(';')[0].split('=')
        await page.context().addCookies([{ name, value, domain: '127.0.0.1', path: `/apps/${id(1)}` }])
        await page.goto(regenerated.to)
      }
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('New client secret')
      await expect(page.getByRole('main')).toContainText('tdk_secret_regenerated')
      expect(state.writes).toEqual([javaScriptEnabled
        ? { method: 'POST', path: `/identity/oauth/apps/${id(1)}/secret` }
        : forwarded('POST', `/identity/oauth/apps/${id(1)}/secret`)])
      state.writes = []

      await target.page.goto(`/apps/${id(1)}?view=delete`)
      if (javaScriptEnabled) await waitForHydration(page)
      await expect(target.page.getByRole('heading', { level: 1 })).toHaveText('Delete Shiori?')
      await expect(target.page.getByRole('main')).toContainText('This will disconnect 3 users.')
      await expect(target.page.getByRole('main')).toContainText('Deleting the app won’t delete the logs it added.')
      await expect(target.page.getByRole('main')).toContainText('You can’t undo this.')
      await target.page.screenshot({ path: testInfo.outputPath('app-delete.png'), fullPage: true })
      if (javaScriptEnabled) {
        await page.getByRole('button', { name: 'Delete app', exact: true }).click()
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your apps')
        await expect(page.getByText('Shiori deleted.')).toBeVisible()
      } else {
        const deleted = await target.submit!('Delete app')
        expect(deleted.to).toBe('/apps')
        await target.context!.close()
      }
      expect(state.writes).toEqual([javaScriptEnabled
        ? { method: 'DELETE', path: `/identity/oauth/apps/${id(1)}` }
        : forwarded('DELETE', `/identity/oauth/apps/${id(1)}`)])

      await page.goto(`/apps/${id(2)}?view=delete`)
      await expect(page.getByRole('main')).toContainText('This will disconnect 1 user.')
      await expect(page.getByRole('main')).not.toContainText('logs it added')
      await page.goto(`/apps/${id(3)}?view=delete`)
      await expect(page.getByRole('main')).not.toContainText('disconnect')
    })
  })
}
