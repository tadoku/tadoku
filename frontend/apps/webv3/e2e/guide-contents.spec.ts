import { test as anonymousTest, type Page } from '@playwright/test'
import { expectFocusRing } from './focus-colors'
import { api, expect, hydrated, test, webv3 } from './logging-fixtures'

test.use({ viewport: { width: 640, height: 360 } })

test.beforeEach(async ({ page }) => {
  test.skip(!webv3 || !api, 'Set WEBV3_BASE_URL and TADOKU_API_URL')
  const response = await page.goto('/pages/manual')
  expect(response?.status()).toBe(200)
  await hydrated(page)
})

const contents = (page: Page) => page.getByRole('group').filter({ hasText: 'On this page' })
const scrolled = (page: Page) => page.evaluate(() => scrollY)
const sections = [
  'signing-up-for-a-contest', 'submitting-updates', 'frequency-of-submitting-updates', 'submitting-re-reads', 'media',
  'units-reading', 'units-writing', 'units-listening', 'units-speaking', 'units-study', 'speeding-up-listening', 'ebooks',
]

for (const width of [640, 300]) {
  test(`the Guide list clears the header and shows every focused link at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 360 })
    await page.getByRole('heading', { level: 2, name: 'Submitting updates' }).scrollIntoViewIfNeeded()
    const list = contents(page)
    const summary = list.getByText('On this page', { exact: true })
    const headerBottom = await page.getByRole('banner').evaluate(header => header.getBoundingClientRect().bottom)
    expect((await list.boundingBox())!.y).toBeGreaterThanOrEqual(headerBottom)
    await summary.press('Enter')
    const links = list.getByRole('link')
    await expect.poll(() => links.evaluateAll(items => items.map(item => item.getAttribute('href'))))
      .toEqual(sections.map(id => `#${id}`))
    await expect.poll(async () => {
      const box = await list.boundingBox()
      return box && Math.round(box.y + box.height)
    }).toBe(360)
    for (const item of [summary, ...await links.all()]) {
      if (item !== summary) await page.keyboard.press('Tab')
      await expectFocusRing(item)
      await expect(item).toBeInViewport({ ratio: 1 })
      const clearance = await item.evaluate(element => {
        const box = element.getBoundingClientRect()
        const bounds = element.closest('details')!.getBoundingClientRect()
        const style = getComputedStyle(element)
        const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset)
        return Math.min(box.left - bounds.left, bounds.right - box.right) - ring
      })
      expect(clearance).toBeGreaterThanOrEqual(0)
    }
    await page.screenshot({ path: testInfo.outputPath(`guide-list-${width}x360.png`) })
    await page.keyboard.press('Enter')
    await expect(list).toHaveJSProperty('open', false)
    const heading = page.getByRole('heading', { name: 'Ebooks', exact: true })
    await expect(heading).toBeInViewport({ ratio: 1 })
    expect((await heading.boundingBox())!.y).toBeGreaterThanOrEqual(await list.evaluate(menu => menu.getBoundingClientRect().bottom))
  })
}

test('printing the Guide includes the whole open list on a short page', async ({ page }) => {
  const list = contents(page)
  await list.getByText('On this page', { exact: true }).click()
  await page.emulateMedia({ media: 'print' })
  await expect(list.getByRole('link').last()).toBeVisible()
  expect(await list.evaluate(element => element.scrollHeight - element.clientHeight)).toBe(0)
})

test('scrolling on the Guide’s closed list moves the page', async ({ page }) => {
  await contents(page).hover()
  const start = await scrolled(page)
  await page.mouse.wheel(0, 40)
  await expect.poll(() => scrolled(page)).toBeGreaterThan(start)
})

test('scrolling past the end of the Guide list moves the page', async ({ page }) => {
  const list = contents(page)
  await list.getByText('On this page', { exact: true }).click()
  await expect.poll(async () => {
    const box = await list.boundingBox()
    return box && box.y + box.height
  }).toBeGreaterThan(360)
  const last = list.getByRole('link').last()
  // Keep the pointer on the summary. Hovering the whole list scrolls the page to fit it first.
  const start = await scrolled(page)
  await expect(async () => {
    await page.mouse.wheel(0, 120)
    await expect(last).toBeInViewport({ ratio: 1, timeout: 250 })
  }).toPass()
  expect(await scrolled(page)).toBeGreaterThan(start)
})

// Use Playwright's failure trace for this anonymous check. The login fixtures disable tracing.
anonymousTest.describe(() => {
  anonymousTest.use({ viewport: { width: 768, height: 1024 } })

  anonymousTest('a Guide section jump clears the sticky header and collapsed menu on a tablet', async ({ page }) => {
    const menu = page.getByRole('article').locator('details')
    await menu.getByText('On this page').click()
    await menu.getByRole('link', { name: 'Reading units' }).click()
    await expect(menu).toHaveJSProperty('open', false)
    await expect(menu).toBeInViewport()

    const heading = page.getByRole('heading', { name: 'Reading', exact: true })
    await expect(heading).toBeInViewport({ ratio: 1 })
    const headerBottom = await page.getByRole('banner').evaluate(header => header.getBoundingClientRect().bottom)
    const menuBottom = await menu.evaluate(element => element.getBoundingClientRect().bottom)
    expect((await heading.boundingBox())!.y).toBeGreaterThanOrEqual(Math.max(headerBottom, menuBottom))
  })
})
