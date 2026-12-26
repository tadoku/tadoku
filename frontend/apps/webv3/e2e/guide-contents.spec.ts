import type { Page } from '@playwright/test'
import { api, expect, hydrated, test, webv3 } from './logging-fixtures'

test.beforeEach(() => {
  test.skip(!webv3 || !api, 'Set WEBV3_BASE_URL and TADOKU_API_URL')
})

test('the Guide’s On this page list reaches every link on a short screen', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 640, height: 360 })
  await page.goto('/pages/manual')
  await hydrated(page)
  // Read on first, so the list is stuck under the header when it opens.
  await page.getByRole('heading', { level: 2, name: 'Submitting updates' }).scrollIntoViewIfNeeded()
  const list = page.getByRole('group').filter({ hasText: 'On this page' })
  await list.getByText('On this page', { exact: true }).click()
  const links = list.getByRole('link')
  await expect(links).not.toHaveCount(0)
  // The open list takes the rest of the screen, no more and not a sliver of it.
  await expect.poll(async () => {
    const box = await list.boundingBox()
    return box && Math.round(box.y + box.height)
  }).toBe(360)
  for (const link of await links.all()) {
    await link.focus()
    await expect(link).toBeInViewport({ ratio: 1 })
  }
  await page.screenshot({ path: testInfo.outputPath('guide-list-640x360.png') })
})

const scrolled = (page: Page) => page.evaluate(() => scrollY)

test('scrolling on the Guide’s closed On this page list moves the page', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 360 })
  await page.goto('/pages/manual')
  await hydrated(page)
  await page.getByRole('group').filter({ hasText: 'On this page' }).hover()
  // Announcements above the heading can make the hover itself scroll the page.
  const start = await scrolled(page)
  await page.mouse.wheel(0, 40)
  await expect.poll(() => scrolled(page)).toBeGreaterThan(start)
})

test('scrolling on the Guide’s open On this page list moves the page once the list has no more to scroll', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 360 })
  await page.goto('/pages/manual')
  await hydrated(page)
  const list = page.getByRole('group').filter({ hasText: 'On this page' })
  // Opened before it sticks under the header, the list starts lower down and runs past the screen.
  await list.getByText('On this page', { exact: true }).click()
  await expect.poll(async () => {
    const box = await list.boundingBox()
    return box && box.y + box.height
  }).toBeGreaterThan(360)
  const last = list.getByRole('link').last()
  // The pointer is still on the summary. Hovering the whole list would scroll the page to fit it first.
  const start = await scrolled(page)
  await expect(async () => {
    await page.mouse.wheel(0, 120)
    await expect(last).toBeInViewport({ ratio: 1, timeout: 250 })
  }).toPass()
  expect(await scrolled(page)).toBeGreaterThan(start)
})
