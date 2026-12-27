import type { Locator, Page } from '@playwright/test'
import { accountId, addTags, api, createLog, expect, fillDraft, hydrated, openForm, reader, test, webv3 } from './logging-fixtures'

/** Saves a log tagged NSFW and returns its ID and description, leaving the page on its detail. */
async function createNsfwLog(page: Page, description = `Blue paper kite ${Date.now()}`) {
  await openForm(page)
  await page.getByLabel('Language', { exact: true }).selectOption('jpn')
  await fillDraft(page, '5', description)
  await addTags(page, ['nsfw'])
  return { id: await createLog(page), description }
}

/** The description is blurred and hidden from assistive technology until the reader reveals it. */
async function expectMasked(scope: Locator, description: string) {
  await expect(scope.getByRole('button', { name: 'Reveal NSFW description', exact: true })).toBeVisible()
  const label = scope.locator('label').filter({ hasText: description })
  await expect(label).toHaveAttribute('aria-hidden', 'true')
  await expect(label).toHaveCSS('filter', /blur/)
  expect(await scope.ariaSnapshot()).not.toContain(description)
}

async function expectRevealed(scope: Locator, description: string) {
  await expect(scope).toMatchAriaSnapshot(`
    - button "Hide NSFW description" [expanded]
    - text: ${description}
  `)
  const text = scope.getByText(description, { exact: true })
  const label = scope.locator('label').filter({ hasText: description })
  await expect(label).toHaveAttribute('aria-hidden', 'false')
  await expect(label).toHaveCSS('filter', 'none')
  await expect(text, 'the reader can select it').toHaveCSS('user-select', 'text')
}

test.beforeEach(() => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
})

test('an NSFW log\'s detail hides its description until the reader reveals it', async ({ page, readerContext }, testInfo) => {
  void readerContext
  const { description } = await createNsfwLog(page)
  await hydrated(page)
  const main = page.getByRole('main')

  await expect(main.getByRole('heading', { level: 1 })).not.toHaveText(description)
  await expectMasked(main, description)
  await page.screenshot({ path: testInfo.outputPath('detail-masked.png'), fullPage: true })
  await main.getByRole('button', { name: 'Reveal NSFW description' }).press('Enter')
  await expectRevealed(main, description)
  await page.keyboard.press('Space')
  await expectMasked(main, description)
})

test('the edit and contest pages link back to an NSFW log without naming its description', async ({ page, readerContext }) => {
  void readerContext
  const { id, description } = await createNsfwLog(page)

  for (const path of [`/logs/${id}/edit`, `/logs/${id}/contests`]) {
    await page.goto(path)
    await hydrated(page)
    await expect(page.locator(`a[href="/logs/${id}"]`).first()).toBeVisible()
    await expect(page.getByRole('link', { name: description })).toHaveCount(0)
  }
  // The contest step's summary of the log masks the description like the detail page.
  await expectMasked(page.getByRole('region', { name: 'Your log' }), description)
})

test('the activity feed hides an NSFW description until the reader reveals it', async ({ page, readerContext }) => {
  const { description } = await createNsfwLog(page, `青い紙の凧 ${Date.now()}`)
  await page.goto(`/profile/${await accountId(readerContext)}/updates`)
  await hydrated(page)
  const entry = page.getByRole('listitem').filter({ hasText: description })

  await expectMasked(entry, description)
  await entry.getByRole('button', { name: 'Reveal NSFW description' }).click()
  await expectRevealed(entry, description)

  const text = entry.locator('bdi').filter({ hasText: description })
  await expect(text).toHaveAttribute('lang', 'ja')
  await expect(text).toHaveCSS('unicode-bidi', 'isolate')
  await text.scrollIntoViewIfNeeded()
  const box = await text.boundingBox()
  if (!box) throw new Error('The revealed description has no visible bounds')
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + 1, y)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width - 1, y, { steps: 10 })
  await page.mouse.up()
  await page.mouse.move(0, 0)
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(description)
  await expectRevealed(entry, description)
  await expect(text).toHaveAttribute('lang', 'ja')
  await text.click()
  await page.mouse.move(0, 0)
  await expectMasked(entry, description)
})
