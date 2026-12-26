import type { Locator } from '@playwright/test'
import { expect, hydrated, openForm, reader, test, webv3 } from './logging-fixtures'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

// Chromium emulation cannot reproduce a phone's long-press menu or double-tap zoom.
async function expectTouchControl(control: Locator) {
  await expect(control).toBeVisible()
  const interaction = await control.evaluate(element => {
    const { touchAction, userSelect } = getComputedStyle(element)
    return { touchAction, userSelect }
  })
  expect(interaction).toEqual({ touchAction: 'manipulation', userSelect: 'none' })
}

test('menu labels resist selection while page text stays selectable', async ({ page }, testInfo) => {
  test.skip(!webv3, 'Set WEBV3_BASE_URL')
  await page.goto('/')
  await hydrated(page)
  const title = page.getByRole('main').getByRole('heading', { level: 1 })
  await expect(title).not.toHaveCSS('user-select', 'none')
  await expect(title).toHaveCSS('touch-action', 'auto')
  const menu = page.getByRole('button', { name: 'Open menu', exact: true })
  await menu.tap()
  const link = page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Leaderboard', exact: true }).filter({ visible: true })
  await expect(link).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('menu.png'), animations: 'disabled' })
  await expectTouchControl(link)
  await expectTouchControl(page.getByRole('button', { name: 'Close menu', exact: true }))
})

test('touch controls can add and remove a suggested tag', async ({ page, readerContext }, testInfo) => {
  test.skip(!webv3 || !reader.email, 'Set development fixture credentials')
  void readerContext
  await openForm(page)
  const activity = page.getByLabel('Activity', { exact: true })
  await activity.selectOption({ label: 'Reading' })
  const manga = page.getByRole('button', { name: 'manga', exact: true })
  await manga.tap()
  const remove = page.getByRole('button', { name: 'Remove manga', exact: true })
  await expect(remove).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('tag.png'), animations: 'disabled' })
  await expectTouchControl(manga)
  await expectTouchControl(remove)
  await expectTouchControl(page.getByText('Common tags', { exact: true }).filter({ visible: true }))
  await expect(activity).toHaveCSS('touch-action', 'manipulation')
  await remove.tap()
  await expect(manga).toHaveAttribute('aria-pressed', 'false')
})
