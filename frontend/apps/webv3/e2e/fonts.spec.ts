import type { Page } from '@playwright/test'
import { expect, test, webv3 } from './logging-fixtures'

// Without JavaScript nothing else arrives late, so only the fonts can move the text.
test.use({ javaScriptEnabled: false })

/** Where the texts of the page's title, tabs, header links and footer links are. */
const places = (page: Page) => page.locator('h1, header a, main nav a, footer a').evaluateAll(elements =>
  elements.filter(element => element.checkVisibility() && element.textContent?.trim()).map(element => {
    const range = document.createRange()
    range.selectNodeContents(element)
    const { x, y, width, height } = range.getBoundingClientRect()
    return { text: element.textContent!.trim(), x, y, width, height }
  }))

for (const width of [320, 390, 402, 1280]) {
  test(`text keeps its place when the web fonts arrive at ${width}px`, async ({ page }, testInfo) => {
    test.skip(!webv3, 'Set WEBV3_BASE_URL')
    let arrive = () => {}
    const arrived = new Promise<void>(resolve => { arrive = resolve })
    await page.route(/\.woff2/, async route => {
      await arrived
      await route.continue()
    })
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/leaderboard/all-time/1', { waitUntil: 'commit' })
    await expect(page.getByRole('contentinfo')).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.fonts.status)).toBe('loading')
    const before = await places(page)
    expect(before.map(place => place.text)).toContain('Official leaderboard')

    arrive()
    await expect.poll(() => page.evaluate(() =>
      [...document.fonts].filter(font => font.status === 'loaded').map(font => font.family.replaceAll('"', ''))),
    ).toEqual(expect.arrayContaining(['Merriweather', 'Open Sans']))
    const after = await places(page)
    await testInfo.attach('places', { body: JSON.stringify({ before, after }, null, 2), contentType: 'application/json' })

    for (const positions of [before, after]) {
      const login = positions.find(place => place.text === 'Log in')!
      const signup = positions.find(place => place.text === 'Sign up')!
      expect(login.y, 'account links share one row').toBeCloseTo(signup.y, 0)
      expect(login.x + login.width).toBeLessThan(signup.x)
    }
    expect(after.map(place => place.text)).toEqual(before.map(place => place.text))
    // A resized local font matches the average width, not each word's, so texts shift a little sideways but never down.
    const moved = after.flatMap((place, index) => {
      const from = before[index]
      const by = { x: place.x - from.x, width: place.width - from.width, y: place.y - from.y, height: place.height - from.height }
      const still = Math.max(Math.abs(by.x), Math.abs(by.width)) <= 14 && Math.max(Math.abs(by.y), Math.abs(by.height)) <= 1
      return still ? [] : [{ text: place.text, ...by }]
    })
    expect(moved, 'text that moved').toEqual([])
  })
}

test('only a letter outside the Latin files loads a full font file', async ({ page }) => {
  test.skip(!webv3, 'Set WEBV3_BASE_URL')
  const full: string[] = []
  page.on('request', request => {
    const file = new URL(request.url()).pathname.split('/').at(-1)!
    if (file.includes('.woff2') && !file.includes('-latin')) full.push(file)
  })
  await page.goto('/leaderboard/all-time/1', { waitUntil: 'networkidle' })
  expect(full).toEqual([])

  // The browser must not build this letter from a Latin one and an accent: its own shape has an apostrophe.
  await page.locator('h1').evaluate(title => { title.textContent = '\u010fakujem' })
  await expect.poll(() => full).toEqual([expect.stringContaining('merriweather-700')])
})
