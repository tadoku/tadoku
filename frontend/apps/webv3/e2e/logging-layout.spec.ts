import type { Locator, Page } from '@playwright/test'
import { amountInput, createLog, expect, openForm, reader, test, webv3 } from './logging-fixtures'

const sidebar = (page: Page) => page.getByRole('complementary', { name: 'Suggested tags' })

/** The title and the form, with the tag sidebar when it sits beside the form, are centred as one block. */
async function expectCentred(page: Page) {
  const box = async (locator: Locator) => (await locator.boundingBox())!
  const form = await box(page.locator('form', { has: page.getByLabel('Description (optional)') }))
  expect(form.width, 'the form stays within 40rem').toBeLessThanOrEqual(640)
  const aside = await sidebar(page).isVisible() ? await box(sidebar(page)) : null
  if (aside) {
    const gap = aside.x - (form.x + form.width)
    expect(gap, 'the sidebar does not overlap the form').toBeGreaterThanOrEqual(0)
    expect(gap, 'the sidebar stays next to the form').toBeLessThanOrEqual(48 + 1)
  }
  const end = aside ?? form
  const title = await box(page.getByRole('heading', { level: 1 }))
  // A visible scrollbar takes its width from the page.
  const pageWidth = await page.evaluate(() => document.documentElement.clientWidth)
  expect(Math.abs(form.x - (pageWidth - end.x - end.width)), 'equal space on both sides').toBeLessThanOrEqual(1)
  expect(Math.abs(title.x - form.x), 'the title starts where the form does').toBeLessThanOrEqual(1)
}

test('the new and edit forms sit in the middle of the page, with the tag sidebar beside them or without it', async ({ readerContext }, testInfo) => {
  test.skip(!webv3 || !reader.email, 'Set development fixture credentials')
  const page = await readerContext.newPage()
  await page.setViewportSize({ width: 1280, height: 900 })
  await openForm(page)
  await expect(sidebar(page)).toBeVisible()
  await expect(() => expectCentred(page)).toPass({ timeout: 5_000 })
  await page.screenshot({ path: testInfo.outputPath('new-1280.png'), fullPage: true })

  // Between the widest phone layout and the two columns, the form keeps its width and the sidebar moves into it.
  await page.setViewportSize({ width: 900, height: 900 })
  await expect(sidebar(page)).toBeHidden()
  await expect(() => expectCentred(page)).toPass({ timeout: 5_000 })
  await page.screenshot({ path: testInfo.outputPath('new-900.png'), fullPage: true })

  await page.getByLabel('Activity', { exact: true }).selectOption({ label: 'Reading' })
  await amountInput(page).fill('3')
  const id = await createLog(page)
  await page.goto(`/logs/${id}/edit`)
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled({ timeout: 15_000 })
  await expect(sidebar(page)).toBeHidden()
  await expect(() => expectCentred(page)).toPass({ timeout: 5_000 })
  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(sidebar(page)).toBeVisible()
  await expect(() => expectCentred(page)).toPass({ timeout: 5_000 })
  await page.screenshot({ path: testInfo.outputPath('edit-1280.png'), fullPage: true })
})
