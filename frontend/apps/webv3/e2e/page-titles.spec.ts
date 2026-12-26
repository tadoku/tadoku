import { expect, hydrated, test, webv3 } from './logging-fixtures'

test.beforeEach(() => {
  test.skip(!webv3, 'Set WEBV3_BASE_URL')
})

test('an unmatched address has the site title', async ({ page }) => {
  const response = await page.goto('/no-such-page')
  expect(response?.status()).toBe(404)
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
  await expect(page).toHaveTitle('Tadoku')
})

test('a filtered board keeps its filter label and the next board opens on page one', async ({ page }) => {
  await page.goto('/leaderboard/latest/3?language=jpn')
  await hydrated(page)
  await expect(page).toHaveTitle('Latest leaderboard (filtered) · page 3 · Tadoku')
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex')

  await page.getByRole('navigation', { name: 'Leaderboard period' }).getByRole('link', { name: 'All time' }).click()
  await expect(page).toHaveTitle('All time leaderboard · Tadoku')
})
