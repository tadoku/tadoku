import { test, expect } from '@playwright/test'
import { expectContained, waitForHydration } from './support'
import {
  apps, forwarded, host, id, nativePage, open, row, seedConnections, state, serveOAuthFixture, watchErrors,
} from './oauth-fixture'

// Settings → Apps and Connected apps, behind the oauth-apps flag, which the API enforces by answering 404.
// Failure modes: an Apps tab, page or native write that shows or acts while the API hides the operations; a count,
// owner, date or permission line that doesn't follow the copy; a suspended app that hides Remove access, shows the
// review notice or the admin's reason; a confirmation without the line its permissions call for; a removal sent to the
// wrong connection or (native) without the account Origin; a refusal that is dropped or worded as an unknown result;
// a removed app still listed; a screen that overflows 390px or logs hydration errors.
serveOAuthFixture()

test('a guest gets 404 on every Apps page while the API hides them, and logs in once it shows them', async ({ request }) => {
  state.guest = true
  const paths = ['/connected-apps', '/apps', '/apps/new', `/apps/${id(1)}`]
  for (const flag of [false, true]) {
    state.flag = flag
    for (const path of paths) {
      const response = await request.get(path, { headers: { Host: host }, maxRedirects: 0 })
      if (!flag) expect.soft(response.status(), path).toBe(404)
      else expect.soft(new URL(response.headers().location ?? '/', `https://${host}`).pathname, path).toBe('/login')
    }
  }
})

test('the API hiding the operations hides the Apps tab and every Apps page', async ({ page, request }) => {
  state.flag = false
  await open(page, '/settings?tab=apps')
  await expect(page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link')).toHaveText(['Profile', 'Appearance', 'Sign-in and security'])
  await expect(page.getByRole('link', { name: 'Profile', exact: true })).toHaveAttribute('aria-current', 'page')
  for (const path of ['/connected-apps', '/apps', '/apps/new', `/apps/${id(1)}`, `/apps/${id(1)}?view=edit`]) {
    const response = await request.get(path)
    expect.soft(response.status(), path).toBe(404)
    await page.goto(path)
    await expect.soft(page.getByRole('heading', { level: 1 }), path).toHaveText('Page not found')
  }
  const action = await request.post('/actions/app-create', {
    form: { name: 'Hidden' }, headers: { Host: host, Origin: `https://${host}` }, maxRedirects: 0,
  })
  expect.soft(new URL(action.headers().location).pathname).not.toBe(`/apps/${id(9)}`)
  expect(state.apps.map(app => app.name)).not.toContain('Hidden')
})

for (const javaScriptEnabled of [true, false]) {
  test.describe(javaScriptEnabled ? 'hydrated' : 'without JavaScript', () => {
    test.use({ javaScriptEnabled })

    test('the Apps tab counts connections and leads to both pages', async ({ page }) => {
      const errors = watchErrors(page)
      const counts = [[3, '3 apps connected'], [1, '1 app connected'], [0, 'You haven’t connected any apps.']] as const
      for (const [count, text] of counts) {
        state.connections = seedConnections(Date.now()).slice(0, count)
        await page.goto('/settings')
        if (javaScriptEnabled) await waitForHydration(page)
        await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link', { name: 'Apps', exact: true }).click()
        await expect(page.getByRole('link', { name: 'Apps', exact: true })).toHaveAttribute('aria-current', 'page')
        await expect(page.getByRole('region', { name: 'Connected apps' })).toContainText(text)
      }
      await expect(page.getByRole('region', { name: 'Your apps' })).toContainText('Create an app or manage one you’ve built.')
      await expect(page.getByRole('link', { name: 'Manage connected apps' })).toHaveAttribute('href', '/connected-apps')
      await expect(page.getByRole('link', { name: 'Manage your apps' })).toHaveAttribute('href', '/apps')
      await page.getByRole('link', { name: 'Manage connected apps' }).click()
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Connected apps')
      await expect(page.getByRole('link', { name: 'Back to account settings' })).toHaveAttribute('href', '/settings?tab=apps')
      expect(errors).toEqual([])
    })

    test('Connected apps lists what each app may do and removes access after confirmation', async ({ page, browser }, testInfo) => {
      const errors = watchErrors(page)
      await page.goto('/connected-apps')
      if (javaScriptEnabled) await waitForHydration(page)
      await expect(apps(page).getByRole('heading')).toHaveText(['Reading Tracker CLI', 'Shiori', 'Log Spammer'])
      const tracker = row(page, 'Reading Tracker CLI')
      await expect(tracker).toContainText('By kana_dev · Not reviewed by Tadoku')
      await expect(tracker).toContainText('See your display name and user ID · Read and export your logs')
      await expect(tracker).toContainText('Connected 3 Dec · Last used 2 hours ago')
      const shiori = row(page, 'Shiori')
      await expect(shiori).toContainText('By Anton')
      await expect(shiori).not.toContainText('Not reviewed')
      await expect(shiori).toContainText('Add, edit and delete any of your logs, including ones you added yourself')
      await expect(shiori).toContainText('Last used yesterday')
      const spammer = row(page, 'Log Spammer')
      await expect(spammer).toContainText('Suspended by Tadoku')
      await expect(spammer).toContainText('It can’t access your account right now.')
      await expect(spammer).not.toContainText('Not reviewed')
      await expect(spammer).toContainText('Not used yet')
      await expect(spammer).not.toContainText('Duplicate logs')
      await expect(page.getByRole('link', { name: /^Remove access for / })).toHaveCount(3)
      await page.screenshot({ path: testInfo.outputPath('connected-apps.png'), fullPage: true })

      // A suspended app's confirmation says it won't come back; a write-only app's keeps its logs but has no copies.
      await page.getByRole('link', { name: 'Remove access for Log Spammer' }).click()
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Remove access for Log Spammer?')
      await expect(page.getByRole('main')).toContainText('Log Spammer is suspended. If you remove it now, it won’t regain access when the suspension ends.')
      await expect(page.getByRole('main')).toContainText('You’ll keep the logs it added.')
      await expect(page.getByRole('main')).not.toContainText('copies')
      await page.getByRole('link', { name: 'Cancel', exact: true }).click()
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Connected apps')

      await page.getByRole('link', { name: 'Remove access for Reading Tracker CLI' }).click()
      await expect(page.getByRole('main')).toContainText('Reading Tracker CLI will lose access to your account right away.')
      await expect(page.getByRole('main')).toContainText('This won’t delete any copies the app has saved.')
      await expect(page.getByRole('main')).not.toContainText('keep the logs')
      await page.screenshot({ path: testInfo.outputPath('remove-access.png'), fullPage: true })

      if (javaScriptEnabled) {
        state.refuse = { status: 503, body: { message: 'unavailable' } }
        await page.getByRole('button', { name: 'Remove access', exact: true }).click()
        await expect(page.getByRole('alert')).toHaveText('We couldn’t disconnect Reading Tracker CLI. Nothing changed.')
        await page.getByRole('button', { name: 'Remove access', exact: true }).click()
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Connected apps')
        await expect(page.getByText('You’ve removed access for Reading Tracker CLI.')).toBeVisible()
        await expect(apps(page).getByRole('heading')).toHaveText(['Shiori', 'Log Spammer'])
        expect(state.writes).toEqual([
          { method: 'DELETE', path: `/identity/oauth/connections/${id(2)}` },
          { method: 'DELETE', path: `/identity/oauth/connections/${id(2)}` },
        ])
        await expectContained(page)
        await page.setViewportSize({ width: 390, height: 844 })
        await expectContained(page)
        expect(errors).toEqual([])
        return
      }

      const native = await nativePage(browser, testInfo)
      await native.page.goto(`/connected-apps?remove=${id(2)}`)
      const removed = await native.submit('Remove access')
      expect(removed.to).toBe('/connected-apps')
      expect(state.writes).toEqual([forwarded('DELETE', `/identity/oauth/connections/${id(2)}`)])
      state.refuse = { status: 503, body: { message: 'unavailable' } }
      await native.page.goto(`/connected-apps?remove=${id(1)}`)
      const refused = await native.submit('Remove access')
      await native.page.goto(refused.to)
      await expect(native.page.getByRole('alert')).toHaveText('We couldn’t disconnect Shiori. Nothing changed.')
      await native.context.close()
    })
  })
}

test('the main screens in light and dark at desktop and mobile width', async ({ page }, testInfo) => {
  for (const colorScheme of ['light', 'dark'] as const) {
    for (const [width, height] of [[1280, 900], [390, 844]]) {
      await page.emulateMedia({ colorScheme })
      await page.setViewportSize({ width, height })
      for (const [name, path] of [
        ['settings-apps', '/settings?tab=apps'], ['connected-apps', '/connected-apps'], ['remove-access', `/connected-apps?remove=${id(2)}`],
        ['your-apps', '/apps'], ['new-app', '/apps/new'], ['app-detail', `/apps/${id(1)}`], ['app-edit', `/apps/${id(1)}?view=edit`],
        ['app-suspended', `/apps/${id(3)}`], ['regenerate', `/apps/${id(1)}?view=regenerate`], ['delete', `/apps/${id(1)}?view=delete`],
      ]) {
        await open(page, path)
        await expectContained(page)
        await page.screenshot({ path: testInfo.outputPath(`${name}-${colorScheme}-${width}.png`), fullPage: true })
      }
    }
  }
})
