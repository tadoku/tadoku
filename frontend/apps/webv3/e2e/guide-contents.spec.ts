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

test('scrolling on the Guide’s On this page list moves the page once the list has no more to scroll', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 360 })
  await page.goto('/pages/manual')
  await hydrated(page)
  const list = page.getByRole('group').filter({ hasText: 'On this page' })
  await list.hover()
  await page.mouse.wheel(0, 40)
  // The whole wheel step, so none of it is left to run after the page goes back to the top.
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(40)
  await page.evaluate(() => scrollTo(0, 0))
  // Opened at the top of the page, the list starts lower down and runs past the screen.
  await list.getByText('On this page', { exact: true }).click()
  const last = list.getByRole('link').last()
  await expect(last).not.toBeInViewport({ ratio: 1 })
  // The pointer is still on the summary. Hovering the whole list would scroll the page to fit it first.
  expect(await page.evaluate(() => scrollY)).toBe(0)
  await expect(async () => {
    await page.mouse.wheel(0, 120)
    await expect(last).toBeInViewport({ ratio: 1, timeout: 250 })
  }).toPass()
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0)
})
