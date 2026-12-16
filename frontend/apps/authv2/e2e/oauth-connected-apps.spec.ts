import { test, expect, type Page } from '@playwright/test'
import { expectContained, waitForHydration } from './support'
import {
  forwarded, host, id, nativePage, open, seedApps, seedConnections, state, serveOAuthFixture, watchErrors,
} from './oauth-fixture'

// Settings → Apps: one page with a Connected apps table and a Your apps table (on a phone, two lists), behind the
// oauth-apps flag, which the API enforces by answering 404.
// Failure modes: an Apps tab, page or native write that shows or acts while the API hides the operations; an old
// Connected apps or Your apps link that no longer lands on the page; a Manage link or landing page left over; a row
// without its owner, scopes, last use, client type, users or suspension; Create app missing, after the table or offered
// at the limit; Edit offered for an app that can't change; a removal or deletion that leaves the page, skips its
// confirmation, keeps focus nowhere, is sent to the wrong app or (native) without the account Origin; a refusal that is
// dropped or doesn't say nothing changed; a removed app still listed; a phone row that doesn't open its details or
// page, a sheet left under its confirmation or focus lost after either closes; a screen that overflows 390px or logs
// errors.
serveOAuthFixture()

const page_ = '/settings?tab=apps'
const table = (page: Page, name: string) => page.getByRole('table', { name })
const tableRow = (page: Page, name: string, app: string) => table(page, name).getByRole('row').filter({ has: page.getByText(app, { exact: true }) })
// How far each body cell's content sits from the cell's vertical middle, and how many rows of chips or lines its leaf elements span.
const offCentre = (page: Page, name: string) => table(page, name).evaluate(element => [...element.querySelectorAll('tbody tr')].flatMap(row => [...row.children].map((cell, column) => {
  const range = document.createRange()
  range.selectNodeContents(cell)
  const content = range.getBoundingClientRect()
  const box = cell.getBoundingClientRect()
  const tops = new Set([...cell.querySelectorAll('*')].filter(leaf => !leaf.children.length).map(leaf => leaf.getBoundingClientRect()).filter(rect => rect.height > 1).map(rect => Math.round(rect.top)))
  return { column, cell: `${row.firstElementChild?.textContent?.slice(0, 20)} / ${cell.textContent?.slice(0, 20)}`, off: Math.round(Math.abs((content.top + content.bottom) / 2 - (box.top + box.bottom) / 2) * 10) / 10, lines: tops.size }
})))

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
  await open(page, page_)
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

test('the old Connected apps and Your apps links land on Settings → Apps', async ({ request }) => {
  const headers = { Host: host, Cookie: 'tadoku_session_fixture=visitor' }
  for (const [path, to] of [
    ['/apps', page_], ['/connected-apps', page_], [`/connected-apps?remove=${id(2)}`, `${page_}&remove=${id(2)}`],
  ]) {
    const response = await request.get(path, { headers, maxRedirects: 0 })
    expect.soft(response.status(), path).toBeGreaterThanOrEqual(300)
    expect.soft(response.status(), path).toBeLessThan(400)
    const location = new URL(response.headers().location ?? '/', `https://${host}`)
    expect.soft(`${location.pathname}${location.search}`, path).toBe(to)
  }
})

for (const javaScriptEnabled of [true, false]) {
  test.describe(javaScriptEnabled ? 'hydrated' : 'without JavaScript', () => {
    test.use({ javaScriptEnabled })

    const load = async (page: Page, path = page_) => {
      await page.goto(path)
      if (javaScriptEnabled) await waitForHydration(page)
    }

    test('Apps shows connected apps and your apps as two tables', async ({ page }, testInfo) => {
      const errors = watchErrors(page)
      await page.goto('/settings')
      if (javaScriptEnabled) await waitForHydration(page)
      await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link', { name: 'Apps', exact: true }).click()
      await expect(page.getByRole('link', { name: 'Apps', exact: true })).toHaveAttribute('aria-current', 'page')
      await expect(page.getByText('Manage')).toHaveCount(0)

      const connected = (app: string) => tableRow(page, 'Connected apps', app)
      await expect(connected('Reading Tracker CLI')).toContainText('by kana_dev')
      await expect(connected('Reading Tracker CLI').getByRole('cell').first()).toHaveAccessibleName(/^profile:read\s*logs:read$/)
      await expect(connected('Reading Tracker CLI')).toContainText('2 hours ago')
      await expect(connected('Reading Tracker CLI')).not.toContainText('Not reviewed')
      await expect(connected('Shiori')).toContainText('by Anton')
      await expect(connected('Shiori')).toContainText('Yesterday')
      await expect(connected('Log Spammer')).toContainText('by spam · Suspended')
      await expect(connected('Log Spammer')).toContainText('Not used yet')
      await expect(page.getByRole('link', { name: /^Remove access for / })).toHaveCount(3)
      await expect(page.getByRole('link', { name: 'Remove access for Shiori' })).toHaveAttribute('href', `${page_}&remove=${id(1)}`)

      const yours = (app: string) => tableRow(page, 'Your apps', app)
      await expect(page.getByText('4 of 5', { exact: true })).toBeVisible()
      const create = page.getByRole('link', { name: 'Create app' })
      await expect(create).toHaveAttribute('href', '/apps/new')
      expect((await create.boundingBox())!.y).toBeLessThan((await table(page, 'Your apps').boundingBox())!.y)
      await expect(yours('Shiori')).toContainText('Server client')
      await expect(yours('Shiori')).toContainText('3 of 25 users')
      await expect(yours('Reading Tracker CLI')).toContainText('Public client')
      await expect(yours('Reading Tracker CLI')).toContainText('1 user')
      await expect(yours('Log Spammer')).toContainText('Server client · Suspended')
      await expect(yours('Full House')).toContainText('25 of 25 users')
      await expect(page.getByRole('link', { name: 'Shiori', exact: true })).toHaveAttribute('href', `/apps/${id(1)}`)
      await expect(page.getByRole('link', { name: 'Edit Shiori' })).toHaveAttribute('href', `/apps/${id(1)}?view=edit`)
      await expect(page.getByRole('link', { name: 'Edit Log Spammer' })).toHaveCount(0)
      await expect(page.getByRole('link', { name: 'Delete Log Spammer' })).toHaveAttribute('href', `${page_}&delete=${id(3)}`)
      await expect(page.getByRole('link', { name: 'Developer documentation' })).toHaveAttribute('href', 'https://tadoku.github.io/tadoku/api/')
      await page.screenshot({ path: testInfo.outputPath('apps.png'), fullPage: true })
      for (const width of [1280, 800]) {
        await page.setViewportSize({ width, height: 900 })
        for (const caption of ['Connected apps', 'Your apps']) {
          const cells = await offCentre(page, caption)
          await testInfo.attach(`centres-${caption}-${width}`, { body: JSON.stringify(cells, null, 1), contentType: 'application/json' })
          expect(cells.filter(cell => cell.off > 1), `${caption} at ${width}px`).toEqual([])
        }
      }
      expect((await offCentre(page, 'Connected apps')).some(cell => cell.column === 1 && cell.lines > 1), 'scopes wrap at 800px').toBe(true)
      await page.setViewportSize({ width: 1280, height: 720 })

      state.apps = [...state.apps, { ...seedApps()[1], id: id(5), name: 'Fifth' }]
      await load(page)
      await expect(page.getByText('5 of 5', { exact: true })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Create app' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Create app' })).toBeDisabled()

      state.apps = []
      state.connections = []
      await load(page)
      await expect(table(page, 'Connected apps')).toContainText('No connected apps')
      await expect(table(page, 'Your apps')).toContainText('No apps yet')
      await expect(page.getByRole('link', { name: 'Create app' })).toBeVisible()
      await expect(page.getByText('Manage')).toHaveCount(0)
      await page.screenshot({ path: testInfo.outputPath('apps-empty.png'), fullPage: true })
      await expectContained(page)
      await page.setViewportSize({ width: 390, height: 844 })
      await expectContained(page)
      expect(errors).toEqual([])
    })

    test('a phone lists each app as one row: a connected app opens its details and Remove access, your app its page', async ({ page }, testInfo) => {
      const errors = watchErrors(page)
      await page.setViewportSize({ width: 390, height: 844 })
      await load(page)
      const connected = page.getByRole('region', { name: 'Connected apps' })
      const yours = page.getByRole('region', { name: 'Your apps' })
      const row = (region: typeof connected, name: string) => region.getByRole('link', { name: new RegExp(`^${name}\\b`) })
      await expect(page.getByRole('table')).toHaveCount(0)
      await expect(connected.getByRole('link')).toHaveText(['Reading Tracker CLI2 hours ago', 'ShioriYesterday', 'Log SpammerSuspended'])
      await expect(yours.getByRole('link', { name: /^(?!Create app|Developer)/ })).toHaveText(['Shiori3 of 25 users', 'Reading Tracker CLI1 user', 'Log SpammerSuspended', 'Full House25 of 25 users'])
      await expect(yours.getByText('4 of 5', { exact: true })).toBeVisible()
      await expect(row(yours, 'Log Spammer')).toHaveAttribute('href', `/apps/${id(3)}`)
      await expectContained(page)
      await page.screenshot({ path: testInfo.outputPath('phone-list.png'), fullPage: true })

      if (!javaScriptEnabled) {
        await expect(row(connected, 'Shiori')).toHaveAttribute('href', `${page_}&app=${id(1)}`)
        await row(connected, 'Shiori').click()
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Shiori')
        const main = page.getByRole('main')
        await expect(main).toContainText('by Anton')
        await expect(main.getByRole('definition')).toHaveText(['Read', 'Read and edit', 'Yesterday'])
        await expect(main.getByRole('link', { name: 'Close' })).toHaveAttribute('href', page_)
        await main.getByRole('link', { name: 'Remove access' }).click()
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Remove access for Shiori?')
        await load(page)
        await row(yours, 'Shiori').click()
        await expect(page.getByRole('main').getByRole('link', { name: 'Edit', exact: true })).toBeVisible()
        await expect(page.getByRole('main').getByRole('link', { name: 'Delete app' })).toBeVisible()
        expect(state.writes).toEqual([])
        return
      }

      // Paper's toasts are dialogs too; a sheet or confirmation is one with a heading.
      const dialogs = page.getByRole('dialog').filter({ has: page.getByRole('heading') })
      const sheet = (name: string) => page.getByRole('dialog', { name, exact: true })
      // Once it has slid in, a sheet spans the foot of the screen.
      const settled = (name: string) => expect.poll(async () => {
        const box = (await sheet(name).boundingBox())!
        return [box.x, box.width, Math.round(box.y + box.height)]
      }).toEqual([0, 390, 844])
      await row(connected, 'Shiori').click()
      await expect(sheet('Shiori')).toHaveAccessibleDescription('by Anton')
      await expect(sheet('Shiori').getByRole('term')).toHaveText(['Profile', 'Logs', 'Last used'])
      await expect(sheet('Shiori').getByRole('definition')).toHaveText(['Read', 'Read and edit', 'Yesterday'])
      await settled('Shiori')
      await page.screenshot({ path: testInfo.outputPath('phone-sheet.png') })
      await page.keyboard.press('Escape')
      await expect(dialogs).toHaveCount(0)
      await expect(row(connected, 'Shiori')).toBeFocused()

      await row(connected, 'Log Spammer').focus()
      await page.keyboard.press('Enter')
      await expect(sheet('Log Spammer')).toHaveAccessibleDescription(/^by spam\s*, Suspended$/)
      await expect(sheet('Log Spammer').getByRole('definition')).toHaveText(['Edit', 'Not used yet'])
      await settled('Log Spammer')
      await page.screenshot({ path: testInfo.outputPath('phone-sheet-suspended.png') })
      await sheet('Log Spammer').getByRole('link', { name: 'Remove access' }).click()
      await expect(dialogs).toHaveCount(1)
      await expect(dialogs.getByRole('heading', { name: 'Remove access for Log Spammer?' })).toBeVisible()
      await dialogs.getByRole('button', { name: 'Cancel' }).click()
      await expect(dialogs).toHaveCount(0)
      await expect(row(connected, 'Log Spammer')).toBeFocused()

      await row(connected, 'Reading Tracker CLI').click()
      await sheet('Reading Tracker CLI').getByRole('link', { name: 'Remove access' }).click()
      await dialogs.getByRole('button', { name: 'Remove access' }).click()
      await expect(dialogs).toHaveCount(0)
      await expect(page.getByText('You’ve removed access for Reading Tracker CLI.')).toBeVisible()
      await expect(row(connected, 'Reading Tracker CLI')).toHaveCount(0)
      await expect(page.getByRole('heading', { name: 'Connected apps' })).toBeFocused()
      expect(state.writes).toEqual([{ method: 'DELETE', path: `/identity/oauth/connections/${id(2)}` }])

      // A direct link opens the sheet over the page once hydrated, and closing it leaves the URL.
      await load(page, `${page_}&app=${id(1)}`)
      await expect(sheet('Shiori')).toBeVisible()
      await sheet('Shiori').getByRole('button', { name: 'Close' }).click()
      await expect(dialogs).toHaveCount(0)
      await expect(page).toHaveURL(new RegExp(`${page_.replace('?', '\\?')}$`))

      await row(yours, 'Full House').click()
      await expect(page).toHaveURL(new RegExp(`/apps/${id(4)}$`))
      await expect(page.getByRole('main').getByRole('link', { name: 'Edit', exact: true })).toBeVisible()
      await expect(page.getByRole('main').getByRole('link', { name: 'Delete app' })).toBeVisible()

      state.apps = []
      state.connections = []
      await load(page)
      await expect(connected).toContainText('No connected apps')
      await expect(yours).toContainText('No apps yet')
      await expectContained(page)
      await page.screenshot({ path: testInfo.outputPath('phone-empty.png'), fullPage: true })
      expect(errors).toEqual([])
    })

    test('Remove access confirms on the page and then removes the connection', async ({ page, browser }, testInfo) => {
      const errors = watchErrors(page)
      if (!javaScriptEnabled) {
        const native = await nativePage(browser, testInfo)
        await native.page.goto(`${page_}&remove=${id(3)}`)
        await expect(native.page.getByRole('heading', { level: 1 })).toHaveText('Remove access for Log Spammer?')
        await expect(native.page.getByRole('main')).toContainText('Log Spammer is suspended. If you remove it now, it won’t regain access when the suspension ends.')
        await expect(native.page.getByRole('main')).toContainText('You’ll keep the logs it added.')
        await expect(native.page.getByRole('link', { name: 'Cancel', exact: true })).toHaveAttribute('href', page_)
        await native.page.goto(`${page_}&remove=${id(2)}`)
        const removed = await native.submit('Remove access')
        expect(removed.to).toBe(page_)
        expect(state.writes).toEqual([forwarded('DELETE', `/identity/oauth/connections/${id(2)}`)])
        state.refuse = { status: 503, body: { message: 'unavailable' } }
        await native.page.goto(`${page_}&remove=${id(1)}`)
        const refused = await native.submit('Remove access')
        await native.page.goto(refused.to)
        await expect(native.page.getByRole('alert')).toHaveText('We couldn’t disconnect Shiori. Nothing changed.')
        await native.context.close()
        return
      }

      await load(page)
      // Paper's toasts are dialogs too; the confirmation is the one with a heading.
      const dialog = page.getByRole('dialog').filter({ has: page.getByRole('heading') })
      const spammer = page.getByRole('link', { name: 'Remove access for Log Spammer' })
      await spammer.click()
      await expect(dialog.getByRole('heading', { name: 'Remove access for Log Spammer?' })).toBeVisible()
      await expect(dialog).toContainText('Log Spammer is suspended. If you remove it now, it won’t regain access when the suspension ends.')
      await expect(dialog).toContainText('You’ll keep the logs it added.')
      await expect(dialog).not.toContainText('copies')
      // The modal hides the page from assistive technology but leaves it in place.
      await expect(page.getByRole('heading', { level: 1, includeHidden: true })).toHaveText('Account settings')
      await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(spammer).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(dialog).toBeVisible()
      await dialog.getByRole('button', { name: 'Cancel' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(spammer).toBeFocused()
      expect(state.writes).toEqual([])

      await page.getByRole('link', { name: 'Remove access for Reading Tracker CLI' }).click()
      await expect(dialog).toContainText('Reading Tracker CLI will lose access to your account right away.')
      await expect(dialog).toContainText('This won’t delete any copies the app has saved.')
      await page.screenshot({ path: testInfo.outputPath('remove-access.png') })
      state.refuse = { status: 503, body: { message: 'unavailable' } }
      await dialog.getByRole('button', { name: 'Remove access' }).click()
      await expect(dialog.getByRole('alert')).toHaveText('We couldn’t disconnect Reading Tracker CLI. Nothing changed.')
      await dialog.getByRole('button', { name: 'Remove access' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(page.getByText('You’ve removed access for Reading Tracker CLI.')).toBeVisible()
      await expect(page.getByRole('link', { name: 'Remove access for Reading Tracker CLI' })).toHaveCount(0)
      await expect(page.getByRole('heading', { name: 'Connected apps' })).toBeFocused()
      await expect(page).toHaveURL(new RegExp(`${page_.replace('?', '\\?')}$`))
      expect(state.writes).toEqual([
        { method: 'DELETE', path: `/identity/oauth/connections/${id(2)}` },
        { method: 'DELETE', path: `/identity/oauth/connections/${id(2)}` },
      ])

      // A direct link opens the confirmation over the page once hydrated.
      await load(page, `${page_}&remove=${id(1)}`)
      await expect(dialog.getByRole('heading', { name: 'Remove access for Shiori?' })).toBeVisible()
      await page.setViewportSize({ width: 390, height: 844 })
      const box = (await dialog.boundingBox())!
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(390)
      expect(errors).toEqual([])
    })

    test('Delete from Your apps confirms on the page and then deletes the app', async ({ page, browser }, testInfo) => {
      if (!javaScriptEnabled) {
        const native = await nativePage(browser, testInfo)
        await native.page.goto(`${page_}&delete=${id(1)}`)
        await expect(native.page.getByRole('heading', { level: 1 })).toHaveText('Delete Shiori?')
        await expect(native.page.getByRole('main')).toContainText('This will disconnect 3 users.')
        const deleted = await native.submit('Delete app')
        expect(deleted.to).toBe(page_)
        expect(state.writes).toEqual([forwarded('DELETE', `/identity/oauth/apps/${id(1)}`)])
        await native.context.close()
        return
      }
      const errors = watchErrors(page)
      await load(page)
      // Paper's toasts are dialogs too; the confirmation is the one with a heading.
      const dialog = page.getByRole('dialog').filter({ has: page.getByRole('heading') })
      await page.getByRole('link', { name: 'Delete Shiori' }).click()
      await expect(dialog.getByRole('heading', { name: 'Delete Shiori?' })).toBeVisible()
      await expect(dialog).toContainText('This will disconnect 3 users.')
      await expect(dialog).toContainText('Deleting the app won’t delete the logs it added.')
      await expect(dialog).toContainText('You can’t undo this.')
      await dialog.getByRole('button', { name: 'Delete app' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(page.getByText('Shiori deleted.')).toBeVisible()
      await expect(table(page, 'Your apps').getByText('Shiori', { exact: true })).toHaveCount(0)
      await expect(page.getByRole('heading', { name: 'Your apps' })).toBeFocused()
      expect(state.writes).toEqual([{ method: 'DELETE', path: `/identity/oauth/apps/${id(1)}` }])
      expect(errors).toEqual([])
    })
  })
}

test('the main screens in light and dark at desktop and mobile width', async ({ page }, testInfo) => {
  state.connections = seedConnections(Date.now())
  for (const colorScheme of ['light', 'dark'] as const) {
    for (const [width, height] of [[1280, 900], [390, 844]]) {
      await page.emulateMedia({ colorScheme })
      await page.setViewportSize({ width, height })
      for (const [name, path] of [
        ['apps', page_], ['remove-access', `${page_}&remove=${id(2)}`], ['new-app', '/apps/new'], ['app-detail', `/apps/${id(1)}`],
        ['app-public', `/apps/${id(2)}`], ['app-edit', `/apps/${id(1)}?view=edit`], ['app-suspended', `/apps/${id(3)}`],
        ['regenerate', `/apps/${id(1)}?view=regenerate`], ['delete', `/apps/${id(1)}?view=delete`],
      ]) {
        await open(page, path)
        await expectContained(page)
        await page.screenshot({ path: testInfo.outputPath(`${name}-${colorScheme}-${width}.png`), fullPage: true })
      }
    }
  }
})
