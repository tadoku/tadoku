import type { Locator, Page } from '@playwright/test'
import { createLog as logToContest } from './contest-profile'
import { api, createLog, expect, hydrated, joinedContest, openForm, reader, test, webv3 } from './logging-fixtures'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

// Chromium emulation cannot reproduce a phone's long-press menu or double-tap zoom.
async function expectTouchControl(control: Locator) {
  await expect(control).toBeVisible()
  const interaction = await control.evaluate(element => {
    const { touchAction, userSelect } = getComputedStyle(element)
    return { touchAction, userSelect }
  })
  expect(interaction).toEqual({ touchAction: 'manipulation', userSelect: 'none' })
}

const hoverRules = (page: Page) => page.evaluate(() => {
  let gatedCount = 0
  const ungated: string[] = []
  const walk = (rules: CSSRuleList, gated: boolean) => {
    for (const rule of rules) {
      const inside = gated || (rule instanceof CSSMediaRule && rule.conditionText === '(hover: hover) and (pointer: fine)')
      // A phone draws no scrollbar thumb to hover.
      if (rule instanceof CSSStyleRule && rule.selectorText.includes(':hover') && !rule.selectorText.includes('::-webkit-scrollbar')) {
        if (inside) gatedCount++
        else ungated.push(rule.selectorText)
      }
      if ('cssRules' in rule) walk(rule.cssRules as CSSRuleList, inside)
    }
  }
  for (const sheet of document.styleSheets) walk(sheet.cssRules, false)
  return { gatedCount, ungated }
})

test('a touch screen gets no hover styles, and a mouse still does', async ({ page, browser }, testInfo) => {
  test.skip(!webv3, 'Set WEBV3_BASE_URL')
  const rulesLink = (on: Page) => on.getByRole('contentinfo').getByRole('link', { name: 'Rules', exact: true })
  const colour = (link: Locator) => link.evaluate(element => getComputedStyle(element).color)
  await page.goto('/')
  await hydrated(page)
  const resting = await colour(rulesLink(page))
  await rulesLink(page).hover()
  await page.screenshot({ path: testInfo.outputPath('touch-hover.png'), animations: 'disabled' })
  expect(await colour(rulesLink(page)), 'a tapped footer link keeps its colour').toBe(resting)
  // Chromium cannot emulate a coarse pointer that reports hover, as some Android devices do, so read the rules.
  const { gatedCount, ungated } = await hoverRules(page)
  expect(ungated).toEqual([])
  expect(gatedCount, 'the stylesheets contain hover rules for a fine pointer').toBeGreaterThan(0)

  // A new context inherits this file's touch screen unless told otherwise.
  const desktop = await browser.newContext({ baseURL: webv3, viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false })
  try {
    const wide = await desktop.newPage()
    await wide.goto('/')
    await hydrated(wide)
    await rulesLink(wide).hover()
    await expect.poll(() => colour(rulesLink(wide)), 'a mouse still highlights the link').not.toBe(resting)
  } finally {
    await desktop.close()
  }
})

test('menu links show a press without selecting text', async ({ page }, testInfo) => {
  test.skip(!webv3, 'Set WEBV3_BASE_URL')
  await page.goto('/')
  await hydrated(page)
  const title = page.getByRole('main').getByRole('heading', { level: 1 })
  await expect(title).not.toHaveCSS('user-select', 'none')
  await expect(title).toHaveCSS('touch-action', 'auto')
  const menu = page.getByRole('button', { name: 'Open menu', exact: true })
  await menu.tap()
  const link = page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Leaderboard', exact: true }).filter({ visible: true })
  await expect(link).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('menu.png'), animations: 'disabled' })
  await expectTouchControl(link)
  await expectTouchControl(page.getByRole('button', { name: 'Close menu', exact: true }))

  const resting = await link.evaluate(element => getComputedStyle(element).backgroundColor)
  await link.hover()
  await expect(link).toHaveCSS('background-color', resting)
  await page.mouse.down()
  await expect(link).not.toHaveCSS('background-color', resting)
  await page.screenshot({ path: testInfo.outputPath('pressed-menu.png') })
  await page.mouse.move(0, 0)
  await page.mouse.up()
  await expect(link).toHaveCSS('background-color', resting)
})

test('touch controls can add and remove a suggested tag', async ({ page, readerContext }, testInfo) => {
  test.skip(!webv3 || !reader.email, 'Set development fixture credentials')
  void readerContext
  await openForm(page)
  const activity = page.getByLabel('Activity', { exact: true })
  await activity.selectOption({ label: 'Reading' })
  const manga = page.getByRole('button', { name: 'manga', exact: true })
  await manga.tap()
  const remove = page.getByRole('button', { name: 'Remove manga', exact: true })
  await expect(remove).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('tag.png'), animations: 'disabled' })
  await expectTouchControl(manga)
  await expectTouchControl(remove)
  await expectTouchControl(page.getByText('Common tags', { exact: true }).filter({ visible: true }))
  await expect(activity).toHaveCSS('touch-action', 'manipulation')
  await remove.tap()
  await expect(manga).toHaveAttribute('aria-pressed', 'false')

  const resting = await manga.evaluate(element => getComputedStyle(element).backgroundColor)
  await manga.hover()
  await page.mouse.down()
  await expect(manga).not.toHaveCSS('scale', 'none')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(manga).toHaveCSS('scale', 'none')
  await expect(manga).not.toHaveCSS('background-color', resting)
  await page.mouse.up()
})

/** Whether a fingertip 44 px across lands on the control wherever it touches around the control's centre. */
const fingerSized = (control: Locator) => control.evaluate(element => {
  element.scrollIntoView({ block: 'center' })
  const { x, y, width, height } = element.getBoundingClientRect()
  const overlay = getComputedStyle(element, '::before')
  const reach = overlay.position === 'absolute' ? Math.max(height, parseFloat(overlay.height)) : height
  // Chromium hit-tests whole pixels, so probing half a pixel from the edge can land on the next control.
  return width >= 44 && reach >= 44 && [[-21, 0], [21, 0], [0, -21], [0, 21]]
    .every(([dx, dy]) => element.contains(document.elementFromPoint(x + width / 2 + dx, y + height / 2 + dy)))
})

test('the log form\'s small controls are big enough for a fingertip', async ({ page, readerContext }, testInfo) => {
  test.skip(!webv3 || !reader.email, 'Set development fixture credentials')
  void readerContext
  await openForm(page)
  await page.getByLabel('Activity', { exact: true }).selectOption({ label: 'Listening' })
  const common = page.getByText('Common tags', { exact: true }).filter({ visible: true })
  expect.soft(await fingerSized(common), 'Common tags').toBe(true)
  await common.tap()
  const tv = page.getByRole('button', { name: 'tv', exact: true })
  await tv.tap()
  const controls = {
    'a suggested tag': page.getByRole('button', { name: 'dense', exact: true }),
    'a short common tag': tv,
    'a tag’s Remove': page.getByRole('button', { name: 'Remove tv', exact: true }),
    Cancel: page.getByRole('link', { name: 'Cancel', exact: true }),
  }
  for (const [name, control] of Object.entries(controls)) expect.soft(await fingerSized(control), name).toBe(true)
  // Not a full-page screenshot: Chromium draws that one, and everything after it on the page, for a fine pointer.
  await page.screenshot({ path: testInfo.outputPath('targets-new.png'), animations: 'disabled' })

  await page.getByRole('spinbutton', { name: /^Time spent/ }).fill('3')
  await page.getByLabel(/^Description/).fill('x')
  const id = await createLog(page)
  await page.goto(`/logs/${id}/edit`)
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled({ timeout: 15_000 })
  await page.screenshot({ path: testInfo.outputPath('targets-edit.png'), animations: 'disabled' })
  expect.soft(await fingerSized(page.getByRole('link', { name: 'x', exact: true })), 'the edit page\'s back link').toBe(true)
  expect.soft(await fingerSized(page.getByRole('link', { name: 'Cancel', exact: true })), 'Cancel on the edit page').toBe(true)
})

test('standalone links and sections across the site are big enough for a fingertip', async ({ page, adminContext, readerContext }, testInfo) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development fixture credentials')
  const contest = await joinedContest(adminContext, readerContext)
  await logToContest(readerContext, contest.registrationId, { language: 'jpn', activity: 1, pages: 20, tags: [] }, 'Touch targets')
  const expectFingerSized = async (controls: Record<string, Locator>) => {
    for (const [name, control] of Object.entries(controls)) expect.soft(await fingerSized(control), name).toBe(true)
  }
  await page.goto('/contests/joined')
  await hydrated(page)
  const footer = page.getByRole('contentinfo')
  await expectFingerSized({
    'the header logo': page.getByRole('link', { name: 'Tadoku', exact: true }),
    'a contest title': page.getByRole('main').getByRole('heading', { level: 2 }).getByRole('link').first(),
    'the footer logo': footer.getByRole('link', { name: 'Tadoku home', exact: true }),
    'a community icon': footer.getByRole('link', { name: 'Discord', exact: true }),
    'a footer link': footer.getByRole('link', { name: 'Rules', exact: true }),
  })
  await page.screenshot({ path: testInfo.outputPath('targets-contests.png'), animations: 'disabled' })

  await page.goto(`/contests/${contest.id}/leaderboard`)
  await hydrated(page)
  const row = page.getByRole('main').getByRole('row').filter({ has: page.getByRole('link', { name: reader.name, exact: true }) })
  const profile = await row.getByRole('link').getAttribute('href')
  const score = row.getByRole('cell').last()
  await score.scrollIntoViewIfNeeded()
  const box = (await score.boundingBox())!
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
  await expect(page, 'tapping a leaderboard row away from the name opens the profile').toHaveURL(url => url.pathname === profile)

  await page.goto('/pages/manual')
  await hydrated(page)
  const contents = page.getByText('On this page', { exact: true })
  await expectFingerSized({ 'the guide’s contents toggle': contents })
  await contents.tap()
  await expectFingerSized({ 'a guide section link': page.getByRole('link', { name: 'Reading units', exact: true }) })
  await page.screenshot({ path: testInfo.outputPath('targets-guide.png'), animations: 'disabled' })
})
