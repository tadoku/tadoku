import { test, expect, type Page } from '@playwright/test'
import { expectContained, waitForHydration } from './support'
import { forwarded, id, nativePage, state, serveOAuthFixture, watchErrors, year } from './oauth-fixture'

// An app's page, Edit, Regenerate secret and Delete.
// Failure modes: a status, count, client type or permission that doesn't follow the copy; a created date, review badge
// or limit paragraph left over; an Edit or Regenerate action on an app that can't change, or an edit form reached by
// its URL; a name that can be edited after creation; a server app without redirect URLs that doesn't say it can't sign
// in, or built-in callbacks listed for it; a change list that misses a scope or URL or the users it affects; a
// confirmation that leaves the page, skips its lines or loses focus; a write with extra or missing fields or (native)
// without the account Origin; a regenerated secret not shown, or shown again once the page is left.
serveOAuthFixture()

const heading = (page: Page) => page.getByRole('heading', { level: 1 })
const region = (page: Page, name: string) => page.getByRole('region', { name })

for (const javaScriptEnabled of [true, false]) {
  test.describe(javaScriptEnabled ? 'hydrated' : 'without JavaScript', () => {
    test.use({ javaScriptEnabled })

    const detail = async (page: Page, n: number, search = '') => {
      await page.goto(`/apps/${id(n)}${search}`)
      if (javaScriptEnabled) await waitForHydration(page)
    }

    test('an app page shows what its status and client type allow', async ({ page }, testInfo) => {
      const errors = watchErrors(page)
      await detail(page, 1)
      await expect(heading(page)).toHaveText('Shiori')
      const main = page.getByRole('main')
      await expect(main).toContainText('Server client · 3 of 25 users')
      await expect(main).not.toContainText('Not reviewed')
      await expect(main).not.toContainText('Created')
      await expect(main).not.toContainText('Up to 25 people')
      await expect(region(page, 'Credentials')).toContainText('tdk_app_5h2n8v4d')
      await expect(main).not.toContainText('tdk_secret')
      await expect(region(page, 'Permissions').getByRole('listitem')).toHaveText([
        /^profile:read\s*User ID and display name$/,
        /^logs:read\s*List, read and export logs$/,
        /^logs:write\s*Create, edit and delete logs · score preview · contest submission$/,
      ])
      await expect(region(page, 'Redirect URLs')).toContainText('Can’t sign in. Add a redirect URL.')
      await expect(region(page, 'Redirect URLs')).not.toContainText('127.0.0.1')
      await expect(page.getByRole('link', { name: 'Edit', exact: true })).toHaveAttribute('href', `/apps/${id(1)}?view=edit`)
      await expect(page.getByRole('link', { name: 'Edit permissions' })).toHaveAttribute('href', `/apps/${id(1)}?view=edit`)
      await expect(page.getByRole('link', { name: 'Edit redirect URLs' })).toHaveAttribute('href', `/apps/${id(1)}?view=edit`)
      await expect(page.getByRole('link', { name: 'Regenerate' })).toHaveAttribute('href', `/apps/${id(1)}?view=regenerate`)
      await expect(page.getByRole('link', { name: 'Delete app' })).toHaveAttribute('href', `/apps/${id(1)}?view=delete`)
      await expect(page.getByRole('link', { name: 'Apps', exact: true })).toHaveAttribute('href', '/settings?tab=apps')
      await expect(page.getByRole('button', { name: 'Copy client ID' })).toHaveCount(javaScriptEnabled ? 1 : 0)
      await page.screenshot({ path: testInfo.outputPath('app-detail.png'), fullPage: true })
      // The visible label stays short and the button keeps one width when it shows Copied; layout width, because the
      // press animation scales the rendered box.
      if (javaScriptEnabled) {
        const copyId = page.getByRole('button', { name: 'Copy client ID', exact: true })
        const width = () => copyId.evaluate(button => (button as HTMLElement).offsetWidth)
        await expect(copyId).toHaveText('Copy', { useInnerText: true })
        const before = await width()
        expect(before).toBeGreaterThan(0)
        await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
        await copyId.click()
        await expect(copyId).toHaveText('Copied', { useInnerText: true })
        await expect(page.getByRole('status').filter({ hasText: 'Client ID copied' })).toHaveCount(1)
        expect(await width()).toBe(before)
        await copyId.blur()
        await expect(copyId).toHaveText('Copy', { useInnerText: true })
      }

      await detail(page, 2)
      await expect(main).toContainText('Public client · 1 user')
      await expect(region(page, 'Credentials')).toContainText('None. Uses PKCE.')
      await expect(page.getByRole('link', { name: 'Regenerate' })).toHaveCount(0)
      await expect(region(page, 'Redirect URLs').getByRole('list', { name: 'Custom' }).getByRole('listitem'))
        .toHaveText(['https://tracker.example.test/callback', 'http://127.0.0.1/callback'])
      await expect(region(page, 'Redirect URLs').getByRole('list', { name: 'Built-in' }).getByRole('listitem')).toHaveText([
        /^http:\/\/127\.0\.0\.1:port\/path/, /^http:\/\/\[::1\]:port\/path/, /^https?:\/\/[^/]+\/oauth\/code/,
      ])
      await expect(main).not.toContainText('Signs in through')

      await detail(page, 3)
      await expect(main).toContainText('Tadoku suspended your app on 14 Dec. It can’t access connected accounts or accept new users until the suspension ends.')
      await expect(main).toContainText('Reason: Duplicate logs')
      await expect(main.getByRole('link', { name: /^Edit/ })).toHaveCount(0)
      await expect(page.getByRole('link', { name: 'Regenerate' })).toHaveCount(0)
      await expect(region(page, 'Redirect URLs')).not.toContainText('Can’t sign in. Add')
      await expect(page.getByRole('link', { name: 'Delete app' })).toBeVisible()
      await detail(page, 3, '?view=edit')
      await expect(heading(page)).toHaveText('Log Spammer')
      await expect(main).toContainText('Suspended apps can’t be edited.')
      await expect(page.getByRole('button', { name: 'Save changes' })).toHaveCount(0)

      await detail(page, 4)
      await expect(main).toContainText('Your app has 25 users. No one else can connect until someone disconnects or Tadoku approves your app.')

      state.apps[2] = { ...state.apps[2], status: 'rejected', moderation: { at: `${year}-12-15T09:00:00Z`, reason: 'Spam' } }
      await detail(page, 3)
      await expect(main).toContainText('Tadoku rejected your app on 15 Dec. Everyone has been disconnected. You can only delete this app.')
      await expect(main.getByRole('link', { name: /^Edit/ })).toHaveCount(0)
      await detail(page, 3, '?view=edit')
      await expect(main).toContainText('Rejected apps can’t be edited.')
      await expectContained(page)
      await page.setViewportSize({ width: 390, height: 844 })
      await expectContained(page)
      expect(errors).toEqual([])
    })

    test('Edit changes permissions and redirect URLs, never the name, and lists each change', async ({ page, browser }, testInfo) => {
      const body = { scopes: ['profile:read', 'logs:read'], redirect_uris: ['https://bot.example.test/callback'] }
      const target = javaScriptEnabled ? { page, submit: undefined, context: undefined } : await nativePage(browser, testInfo)
      await target.page.goto(`/apps/${id(1)}?view=edit`)
      if (javaScriptEnabled) await waitForHydration(page)
      await expect(target.page.getByRole('heading', { level: 1 })).toHaveText('Edit Shiori')
      // Both lead to the app's page, this address without its query: neither is the current page.
      for (const name of ['Shiori', 'Cancel']) {
        await expect(target.page.getByRole('link', { name, exact: true })).not.toHaveAttribute('aria-current')
      }
      await expect(target.page.getByRole('textbox', { name: /name/i })).toHaveCount(0)
      await expect(target.page.getByRole('radio')).toHaveCount(0)
      await expect(target.page.getByRole('main')).toContainText('Runs on your server')
      await expect(target.page.getByRole('checkbox', { name: 'logs:write' })).toBeChecked()
      await target.page.getByRole('checkbox', { name: 'logs:write' }).uncheck()
      if (javaScriptEnabled) {
        const save = page.getByRole('button', { name: 'Save changes' })
        await page.getByRole('checkbox', { name: 'logs:write' }).check()
        await expect(save).toBeDisabled()
        await page.getByRole('checkbox', { name: 'logs:write' }).uncheck()
        await page.getByRole('button', { name: 'Add URL' }).click()
        await page.getByRole('textbox', { name: 'Redirect URL 1' }).fill('https://bot.example.test/callback')
        const changes = page.getByRole('list', { name: 'Changes' }).getByRole('listitem')
        await expect(changes).toHaveText(['logs:write: removed for 3 users now', '1 redirect URL added'])
        await page.getByRole('checkbox', { name: 'logs:read' }).uncheck()
        await page.getByRole('checkbox', { name: 'logs:read' }).check()
        await page.screenshot({ path: testInfo.outputPath('app-edit.png'), fullPage: true })
        await save.click()
        await expect(heading(page)).toHaveText('Shiori')
        expect(state.writes).toEqual([{ method: 'PUT', path: `/identity/oauth/apps/${id(1)}`, body }])
      } else {
        await target.page.getByRole('textbox', { name: 'Redirect URLs' }).fill('https://bot.example.test/callback')
        const saved = await target.submit!('Save changes')
        expect(state.writes).toEqual([forwarded('PUT', `/identity/oauth/apps/${id(1)}`, body)])
        expect(saved.to).toBe(`/apps/${id(1)}?saved=1`)
        await target.context!.close()
        await page.goto(saved.to)
      }
      await expect(page.getByRole('main')).toContainText('Changes saved.')
      await expect(region(page, 'Permissions').getByRole('listitem')).toHaveCount(2)
      await expect(region(page, 'Redirect URLs')).toContainText('https://bot.example.test/callback')
    })

    if (javaScriptEnabled) test('Edit, Cancel, Back and Save changes move focus to the page heading', async ({ page }) => {
      await detail(page, 1)
      await page.getByRole('link', { name: 'Edit', exact: true }).press('Enter')
      await expect(heading(page)).toHaveText('Edit Shiori')
      await expect(heading(page)).toBeFocused()
      await page.getByRole('link', { name: 'Cancel' }).press('Enter')
      await expect(heading(page)).toHaveText('Shiori')
      await expect(heading(page)).toBeFocused()
      await page.goBack()
      await expect(heading(page)).toHaveText('Edit Shiori')
      await expect(heading(page)).toBeFocused()
      await page.getByRole('checkbox', { name: 'logs:write' }).uncheck()
      await page.getByRole('button', { name: 'Save changes' }).press('Enter')
      await expect(page.getByRole('main')).toContainText('Changes saved.')
      await expect(heading(page)).toBeFocused()
    })

    test('Regenerate and Delete confirm on the app page and then act', async ({ page, browser }, testInfo) => {
      const errors = watchErrors(page)
      if (!javaScriptEnabled) {
        const native = await nativePage(browser, testInfo)
        await native.page.goto(`/apps/${id(1)}?view=regenerate`)
        await expect(native.page.getByRole('heading', { level: 1 })).toHaveText('Regenerate the client secret for Shiori?')
        await expect(native.page.getByRole('link', { name: 'Cancel' })).toHaveAttribute('href', `/apps/${id(1)}`)
        const regenerated = await native.submit('Regenerate secret')
        expect(regenerated.to).toBe(`/apps/${id(1)}?regenerated=1`)
        const [name, value] = regenerated.cookies[0].split(';')[0].split('=')
        await page.context().addCookies([{ name, value, domain: '127.0.0.1', path: `/apps/${id(1)}` }])
        await page.goto(regenerated.to)
        await expect(heading(page)).toHaveText('Shiori')
        await expect(region(page, 'Credentials')).toContainText('tdk_secret_regenerated')
        await expect(region(page, 'Credentials')).toContainText('Copy the client secret now. You won’t see it again.')
        await native.page.goto(`/apps/${id(1)}?view=delete`)
        await expect(native.page.getByRole('main')).toContainText('This will disconnect 3 users.')
        const deleted = await native.submit('Delete app')
        expect(deleted.to).toBe('/settings?tab=apps')
        expect(state.writes).toEqual([forwarded('DELETE', `/identity/oauth/apps/${id(1)}`)])
        await native.context.close()
        return
      }

      await detail(page, 1)
      // Paper's toasts are dialogs too; the confirmation is the one with a heading.
      const dialog = page.getByRole('dialog').filter({ has: page.getByRole('heading') })
      const regenerate = page.getByRole('link', { name: 'Regenerate' })
      await regenerate.click()
      await expect(dialog.getByRole('heading', { name: 'Regenerate the client secret for Shiori?' })).toBeVisible()
      await expect(dialog).toContainText('The old secret will stop working right away. Update your server with the new one.')
      await expect(dialog).toContainText('Users will stay connected.')
      await expect(page.getByRole('heading', { level: 1, includeHidden: true })).toHaveText('Shiori')
      await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(regenerate).toBeFocused()
      await regenerate.click()
      await dialog.getByRole('button', { name: 'Regenerate secret' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(page.getByRole('main')).toContainText('Client secret regenerated')
      await expect(region(page, 'Credentials')).toContainText('tdk_secret_regenerated')
      await expect(region(page, 'Credentials')).toContainText('Copy the client secret now. You won’t see it again.')
      expect(state.writes).toEqual([{ method: 'POST', path: `/identity/oauth/apps/${id(1)}/secret` }])
      state.writes = []

      const remove = page.getByRole('link', { name: 'Delete app' })
      await remove.click()
      await expect(dialog.getByRole('heading', { name: 'Delete Shiori?' })).toBeVisible()
      await expect(dialog).toContainText('This will disconnect 3 users.')
      await expect(dialog).toContainText('Deleting the app won’t delete the logs it added.')
      await expect(dialog).toContainText('You can’t undo this.')
      const cancel = dialog.getByRole('button', { name: 'Cancel' })
      await expect(cancel).toBeFocused()
      await expect(cancel).toHaveAccessibleDescription(/This will disconnect 3 users\..*You can’t undo this\./)
      await page.screenshot({ path: testInfo.outputPath('app-delete.png') })
      await cancel.click()
      await expect(remove).toBeFocused()
      await expect(region(page, 'Credentials')).toContainText('tdk_secret_regenerated')
      await remove.click()
      await dialog.getByRole('button', { name: 'Delete app' }).click()
      await expect(page).toHaveURL(/\/settings\?tab=apps$/)
      await expect(page.getByText('Shiori deleted.')).toBeVisible()
      expect(state.writes).toEqual([{ method: 'DELETE', path: `/identity/oauth/apps/${id(1)}` }])

      await detail(page, 2, '?view=delete')
      await expect(dialog).toContainText('This will disconnect 1 user.')
      await expect(dialog).not.toContainText('logs it added')
      await detail(page, 3, '?view=delete')
      await expect(dialog).not.toContainText('disconnect')
      expect(errors).toEqual([])
    })
  })
}
