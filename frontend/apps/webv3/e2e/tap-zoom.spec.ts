import { expect, hydrated, openForm, reader, test, webv3 } from './logging-fixtures'

// A browser under test neither zooms on a double tap nor selects on a long press, so these read the styles that decide.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

test('the menu does not zoom on quick taps or select its labels, and text still does', async ({ page }) => {
  test.skip(!webv3, 'Set WEBV3_BASE_URL')
  await page.goto('/')
  await hydrated(page)
  const trigger = page.getByRole('button', { name: 'Open menu', exact: true })
  await expect(trigger).toHaveCSS('touch-action', 'manipulation')
  await trigger.click()
  const link = page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Leaderboard', exact: true })
    .filter({ visible: true })
  await expect(link).toHaveCSS('touch-action', 'manipulation')
  await expect(link).toHaveCSS('user-select', 'none')

  const title = page.getByRole('main').getByRole('heading', { level: 1 })
  await expect(title).toHaveCSS('touch-action', 'auto')
  await expect(title).not.toHaveCSS('user-select', 'none')
})

test('a tag toggle does not zoom on quick taps or select its label', async ({ page, readerContext }) => {
  test.skip(!webv3 || !reader.email, 'Set development fixture credentials')
  void readerContext
  await openForm(page)
  await page.getByLabel('Activity', { exact: true }).selectOption({ label: 'Reading' })
  for (const control of [
    page.locator('form').getByRole('button', { name: 'manga', exact: true }),
    page.locator('form').locator('summary').filter({ hasText: 'Common tags' }),
  ]) {
    await expect(control).toHaveCSS('touch-action', 'manipulation')
    await expect(control).toHaveCSS('user-select', 'none')
  }
  await expect(page.getByLabel('Activity', { exact: true })).toHaveCSS('touch-action', 'manipulation')
})
