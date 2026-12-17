import { test, expect, type Page } from '@playwright/test'
import { expectContained, waitForHydration } from './support'
import { id, serveOAuthFixture, state, watchErrors } from './oauth-fixture'

// Settings → Apps on a phone: Connected apps and Your apps are lists, one row per app.
// Failure modes: a table left on a phone; a row without its name, last use, user count or suspension; a connected app's
// row that doesn't open its details and Remove access (a sheet once hydrated, its own page without JavaScript); a sheet
// left under Remove access's confirmation; focus lost after the sheet or the confirmation closes; one of your apps that
// doesn't open its page, or a page without Edit and Delete app; an empty list without its message; a screen that
// overflows 390px or logs errors.
serveOAuthFixture()

const page_ = '/settings?tab=apps'

for (const javaScriptEnabled of [true, false]) {
  test.describe(javaScriptEnabled ? 'hydrated' : 'without JavaScript', () => {
    test.use({ javaScriptEnabled })

    const load = async (page: Page, path = page_) => {
      await page.goto(path)
      if (javaScriptEnabled) await waitForHydration(page)
    }

    test('a phone lists each app as one row: a connected app opens its details and Remove access, your app its page', async ({ page }, testInfo) => {
      const errors = watchErrors(page)
      await page.setViewportSize({ width: 390, height: 844 })
      await load(page)
      const connected = page.getByRole('region', { name: 'Connected apps' })
      const yours = page.getByRole('region', { name: 'Your apps' })
      const row = (region: typeof connected, name: string) => region.getByRole('link', { name: new RegExp(`^${name}\\b`) })
      await expect(page.getByRole('table')).toHaveCount(0)
      await expect(connected.getByRole('link')).toHaveText(['Reading Tracker CLI, 2 hours ago', 'Shiori, Yesterday', 'Log Spammer, Suspended'])
      await expect(yours.getByRole('link', { name: /^(?!Create app|Developer)/ })).toHaveText(['Shiori, 3 of 25 users', 'Reading Tracker CLI, 1 user', 'Log Spammer, Suspended', 'Full House, 25 of 25 users'])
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
  })
}
