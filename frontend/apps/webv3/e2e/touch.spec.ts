import type { Locator, Page } from '@playwright/test'
import { expect, hydrated, openForm, reader, test, webv3 } from './logging-fixtures'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

const style = (control: Locator, property: string) =>
  control.evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), property)

/** Holds the control down while `held` checks it, then lets go beside it, so the press activates nothing. */
async function press(page: Page, control: Locator, held: () => Promise<void>) {
  await control.hover()
  await page.mouse.down()
  await held()
  await page.mouse.move(0, 0)
  await page.mouse.up()
}

/** A finger resting on the control changes nothing; pressing it changes its background. */
async function expectPressFeedback(page: Page, control: Locator) {
  const resting = await style(control, 'background-color')
  await control.hover()
  await expect(control).toHaveCSS('background-color', resting)
  await press(page, control, () => expect(control).not.toHaveCSS('background-color', resting))
  await expect(control).toHaveCSS('background-color', resting)
}

test('on a touch screen the menu and the footer show a press and no hover', async ({ page }, testInfo) => {
  test.skip(!webv3, 'Set WEBV3_BASE_URL')
  await page.goto('/')
  await hydrated(page)
  expect(await page.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches), 'a touch screen').toBe(false)
  expect(await style(page.locator('html'), '-webkit-tap-highlight-color')).toBe('rgba(0, 0, 0, 0)')

  await expectPressFeedback(page, page.getByRole('button', { name: 'Open menu', exact: true }))
  await page.getByRole('button', { name: 'Open menu', exact: true }).click()
  const link = page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Leaderboard', exact: true })
    .filter({ visible: true })
  await expectPressFeedback(page, link)
  await press(page, link, async () => { await page.screenshot({ path: testInfo.outputPath('menu-pressed.png') }) })
  await page.getByRole('button', { name: 'Close menu', exact: true }).click()

  const about = page.getByRole('contentinfo').getByRole('link', { name: 'About Tadoku', exact: true })
  const resting = await style(about, 'color')
  await about.hover()
  await expect(about).toHaveCSS('color', resting)
  await expect(about).toHaveCSS('text-decoration-line', 'none')
  await press(page, about, () => expect(about).not.toHaveCSS('color', resting))
})

test('a pressed tag changes colour and shrinks', async ({ page, readerContext }) => {
  test.skip(!webv3 || !reader.email, 'Set development fixture credentials')
  void readerContext
  await openForm(page)
  await page.getByLabel('Activity', { exact: true }).selectOption({ label: 'Reading' })
  const manga = page.locator('form').getByRole('button', { name: 'manga', exact: true })
  await expectPressFeedback(page, manga)

  const width = async () => (await manga.boundingBox())!.width
  const resting = await width()
  await press(page, manga, () => expect.poll(width).toBeLessThan(resting))
  await expect(manga).toHaveAttribute('aria-pressed', 'false')
})

// No browser setting reports hover for a coarse pointer, as some Android devices do, so this reads the stylesheets.
test('every hover style asks for a mouse', async ({ page }) => {
  test.skip(!webv3, 'Set WEBV3_BASE_URL')
  await page.goto('/')
  await hydrated(page)
  const sticky = await page.evaluate(() => {
    const found: string[] = []
    const walk = (rules: CSSRuleList, media: string) => {
      for (const rule of rules) {
        // A scrollbar thumb is not a control.
        if (rule instanceof CSSStyleRule && rule.selectorText.replaceAll(/\\./g, '').includes(':hover')
          && !rule.selectorText.includes('::-webkit-scrollbar') && !media.includes('pointer: fine')) found.push(rule.selectorText)
        if (rule instanceof CSSGroupingRule) walk(rule.cssRules, rule instanceof CSSMediaRule ? `${media} ${rule.conditionText}` : media)
      }
    }
    for (const sheet of document.styleSheets) walk(sheet.cssRules, '')
    return found
  })
  expect(sticky).toEqual([])
})
