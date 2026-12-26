import type { Page } from '@playwright/test'
import { expect, hydrated, reader, test, webv3 } from './logging-fixtures'

/** Every document request the page makes from now on; client navigation makes none. */
function documentRequests(page: Page) {
  const urls: string[] = []
  page.on('request', request => { if (request.resourceType() === 'document') urls.push(request.url()) })
  return urls
}

/** The router has rendered the page it navigated to. */
const settled = (page: Page) => expect(page.getByRole('main')).not.toHaveAttribute('aria-busy', 'true')

/** After a client navigation the page title is focused and announced, so keyboard and screen reader users follow. */
async function expectArrival(page: Page) {
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeFocused()
  await expect(page.getByRole('status').filter({ hasText: await page.title() })).toHaveCount(1)
}

test('home → contest → profile → leaderboard navigates without loading a new document', async ({ page }) => {
  test.skip(!webv3, 'Set WEBV3_BASE_URL')
  await page.goto('/')
  await hydrated(page)
  const documents = documentRequests(page)

  await page.getByRole('main').getByRole('link', { name: /^(Contest details|Full leaderboard|See final board)$/ }).first().click()
  await expect(page).toHaveURL(/\/contests\/[^/]+\/leaderboard\/1$/)
  await settled(page)
  await page.getByRole('table').getByRole('link').first().click()
  await expect(page).toHaveURL(/\/contests\/[^/]+\/profile\/[^/]+\/1$/)
  await settled(page)
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Leaderboard', exact: true }).first().click()
  await expect(page).toHaveURL(/\/leaderboard\/latest\/1$/)
  expect(documents).toEqual([])
})

test('a client navigation focuses and announces the new page, and the first load does not', async ({ page }) => {
  test.skip(!webv3, 'Set WEBV3_BASE_URL')
  await page.goto('/')
  await hydrated(page)
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).not.toBeFocused()

  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Contests', exact: true }).first().click()
  await expect(page).toHaveURL(/\/contests\/official\/1$/)
  await expectArrival(page)
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Leaderboard', exact: true }).first().click()
  await expect(page).toHaveURL(/\/leaderboard\/latest\/1$/)
  await expectArrival(page)
})

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false })

  test('the mobile menu opens and lists the navigation', async ({ page }) => {
    test.skip(!webv3, 'Set WEBV3_BASE_URL')
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')
    await page.getByRole('link', { name: 'Open menu', exact: true }).click()
    await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Contests', exact: true }))
      .toBeVisible()
  })

  test('the account menu opens with the account\'s pages and Log out', async ({ page, readerContext }) => {
    test.skip(!webv3 || !reader.email, 'Set development fixture credentials')
    void readerContext
    await page.goto('/')
    await page.getByLabel(reader.name, { exact: true }).click()
    const menu = page.getByRole('navigation', { name: 'Main navigation' })
    await expect(menu.getByRole('link', { name: 'Profile', exact: true })).toBeVisible()
    await expect(menu.getByRole('link', { name: 'Account settings', exact: true })).toBeVisible()
    await expect(menu.getByRole('button', { name: 'Log out', exact: true })).toBeVisible()
  })
})

// Failure modes: the wordmark keeps one theme's colours in the other, names the home link twice or not at all, or is
// squeezed, wrapped or pushed off a phone's header.
test('the header wordmark links home, follows the theme and fits a phone', async ({ browser }) => {
  test.skip(!webv3, 'Set WEBV3_BASE_URL')
  const colours: string[][] = []
  for (const colorScheme of ['light', 'dark'] as const) {
    const context = await browser.newContext({ baseURL: webv3, colorScheme, viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    await page.goto('/')
    await hydrated(page)
    const home = page.getByRole('banner').getByRole('link', { name: 'Tadoku', exact: true })
    await expect(home).toHaveAttribute('href', '/')
    const wordmark = home.getByRole('img', { name: 'Tadoku', exact: true })
    colours.push(await wordmark.evaluate(image => {
      const token = (name: string) => {
        const probe = document.body.appendChild(document.createElement('i'))
        probe.style.color = `var(--color-${name})`
        const { color } = getComputedStyle(probe)
        probe.remove()
        return color
      }
      const fills = [...image.querySelectorAll(':scope > g, :scope > path')].map(part => getComputedStyle(part).fill)
      return [...fills, token('link'), token('ink')]
    }))

    for (const [width, height] of [[1440, 40], [390, 25], [360, 20]] as const) {
      await page.setViewportSize({ width, height: 900 })
      await expect.poll(async () => (await wordmark.boundingBox())!.height, { message: `height at ${width}px` }).toBe(height)
      const box = (await wordmark.boundingBox())!
      expect(box.width / box.height, `proportions at ${width}px`).toBeCloseTo(179.3255 / 40.044, 1)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `fits ${width}px`).toBe(true)
    }
    await context.close()
  }
  for (const [icon, word, link, ink] of colours) expect([icon, word]).toEqual([link, ink])
  expect(colours[0]).not.toEqual(colours[1])
})
