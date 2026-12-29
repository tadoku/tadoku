import { HeatmapChart } from 'paper-ui'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { api, chooseLogAction, createLog, expect, fillDraft, hydrated, openForm, test, webv3 } from './logging-fixtures'

test('the standalone annual map keeps horizontal wheel scrolling inside the chart', async ({ page }, testInfo) => {
  test.skip(!webv3, 'Set the Webv3 URL')
  await page.setViewportSize({ width: 390, height: 600 })
  await page.goto('/')
  await hydrated(page)
  // Webv3 supplies its own scroll region on profiles. Exercise Paper's built-in one with the app's CSS.
  const chart = renderToStaticMarkup(createElement(HeatmapChart, {
    id: 'annual', year: 2025, data: [{ date: '2025-01-01', value: 30 }],
  }))
  await page.evaluate(html => {
    document.body.innerHTML = `<main style="width: 320px; overflow-x: auto">
      ${html}<div style="width: 900px; height: 1px"></div>
    </main>`
  }, chart)
  const outer = page.getByRole('main')
  const map = page.getByRole('region', { name: 'Daily activity for 2025' })
  await expect(map).toBeVisible()
  await expect(map).toHaveCSS('overscroll-behavior-x', 'contain')
  expect(await outer.evaluate(node => node.scrollWidth - node.clientWidth)).toBeGreaterThan(200)
  const end = await map.evaluate(node => {
    node.scrollLeft = node.scrollWidth
    return node.scrollLeft
  })
  expect(end).toBeGreaterThan(100)
  await map.hover()
  await page.mouse.wheel(200, 0)
  await page.mouse.wheel(-50, 0)
  // Wait for wheel delivery even if the outer scroller moved the chart out from under the pointer.
  await expect.poll(async () => await outer.evaluate(node => node.scrollLeft) > 0
    || await map.evaluate(node => node.scrollLeft) < end).toBe(true)
  expect(await outer.evaluate(node => node.scrollLeft)).toBe(0)
  await page.screenshot({ path: testInfo.outputPath('map-scroll.png') })
})

test('the profile calendar restores month labels when the viewport widens', async ({ returningLearner }) => {
  const { context, id } = returningLearner
  const response = await context.request.post(`${api}/immersion/logs`, {
    data: { language_code: 'jpn', activity_id: 2, duration_seconds: 600, registration_ids: [] },
  })
  expect(response.status()).toBe(200)
  const page = await context.newPage()
  await page.setViewportSize({ width: 390, height: 900 })
  await page.goto(`/profile/${id}/statistics/${new Date().getUTCFullYear()}`)
  await hydrated(page)
  const calendar = page.getByRole('region', { name: 'Daily activity' })
  await calendar.evaluate(element => { element.scrollLeft = 0 })
  const december = calendar.getByText('Dec', { exact: true })
  await expect(december).toBeHidden()
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(december).toBeVisible()
})

test('a short viewport keeps wheel scrolling inside the delete dialog', async ({ returningLearner }, testInfo) => {
  const page = await returningLearner.context.newPage()
  await openForm(page)
  await page.getByLabel('Language', { exact: true }).selectOption('jpn')
  await page.getByLabel('Activity', { exact: true }).selectOption({ label: 'Reading' })
  await fillDraft(page, '5', 'A winter walk')
  await createLog(page)
  await page.setViewportSize({ width: 390, height: 180 })
  await chooseLogAction(page, 'Delete log')
  const dialog = page.getByRole('dialog', { name: 'Delete this log?' })
  await expect(dialog.getByRole('button', { name: 'Keep log' })).toBeFocused()
  // The popup scrolls inside another scrollable viewport. Body locking alone can mask a missing boundary.
  await expect(dialog).toHaveCSS('overscroll-behavior-y', 'contain')
  expect(await dialog.evaluate(node => getComputedStyle(node.parentElement!).overscrollBehaviorY)).toBe('contain')
  const end = await dialog.evaluate(node => {
    node.scrollTop = node.scrollHeight
    return node.scrollTop
  })
  expect(end).toBeGreaterThan(1)
  const behind = await page.evaluate(() => scrollY)
  await dialog.hover()
  await page.mouse.wheel(0, 200)
  await page.mouse.wheel(0, -Math.floor(end / 2))
  await expect.poll(() => dialog.evaluate(node => node.scrollTop)).toBeLessThan(end)
  expect(await page.evaluate(() => scrollY)).toBe(behind)
  await page.screenshot({ path: testInfo.outputPath('dialog-scroll.png') })

  await dialog.evaluate(node => {
    node.style.maxHeight = 'none'
    node.style.alignSelf = 'start'
  })
  const viewport = dialog.locator('..')
  const bottom = await viewport.evaluate(node => node.scrollHeight - node.clientHeight)
  expect(bottom).toBeGreaterThan(0)
  await page.mouse.move(4, 90)
  await page.mouse.wheel(0, -bottom)
  await expect.poll(() => viewport.evaluate(node => node.scrollTop)).toBe(0)
  await expect(dialog.getByRole('heading')).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => scrollY)).toBe(behind)
  await page.mouse.wheel(0, bottom)
  await expect.poll(() => viewport.evaluate(node => node.scrollTop)).toBe(bottom)
  await expect(dialog.getByRole('button', { name: 'Keep log' })).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => scrollY)).toBe(behind)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
})
