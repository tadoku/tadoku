import type { BrowserContext, Request } from '@playwright/test'
import { admin, api, expect, hydrated, test, webv3 } from './logging-fixtures'
import { announce, openBlogWithAnnouncement } from './public-announcements'

/**
 * Records, before each frame is painted, whether text containing `content` shows in the page's main region and how far
 * the page's title is below that region's top.
 */
async function recordFrames(context: BrowserContext, content: string) {
  // A late web font rewraps text, which is not what these tests measure.
  await context.route('**/*', route => route.request().resourceType() === 'font' ? route.abort() : route.fallback())
  await context.addInitScript(text => {
    const frames = { shown: [] as boolean[], titleTop: [] as number[] }
    Object.assign(window, { recordedFrames: frames })
    const add = <T>(values: T[], value: T) => { if (!values.includes(value)) values.push(value) }
    const record = () => {
      const main = document.querySelector('main')
      const title = main?.querySelector('h1')
      if (main && title) {
        add(frames.shown, main.innerText.includes(text))
        add(frames.titleTop, Math.round(title.getBoundingClientRect().top - main.getBoundingClientRect().top))
      }
      requestAnimationFrame(record)
    }
    requestAnimationFrame(record)
  }, content)
  return (page: Awaited<ReturnType<BrowserContext['newPage']>>) =>
    page.evaluate(() => (window as unknown as { recordedFrames: { shown: boolean[]; titleTop: number[] } }).recordedFrames)
}

// These tests visit as Dev Admin: the server keeps a signed-out visitor's announcement list for a moment, but reads a
// signed-in one's on every page load.
test('an announcement is in the server\'s HTML with its full, sanitized text', async ({ adminContext, adminCookies, browser }, testInfo) => {
  test.skip(!api || !admin.email, 'Set TADOKU_API_URL and the Dev Admin fixture account')
  const run = `First paint ${Date.now().toString(36)}`
  const id = await announce(adminContext, `${run} **in bold** [unsafe link](javascript:alert(1)) <img src=x onerror=alert(1)>`, '/pages/manual')
  const context = await browser.newContext({ baseURL: webv3, javaScriptEnabled: false, viewport: { width: 390, height: 844 } })
  try {
    await context.addCookies(adminCookies)
    const page = await context.newPage()
    await page.goto('/blog/1')
    const banner = page.getByRole('main').getByRole('status').filter({ hasText: run })
    await expect(banner.getByRole('strong')).toHaveText('in bold')
    await expect(banner.getByRole('link', { name: 'Learn more' })).toHaveAttribute('href', '/pages/manual')
    await expect(banner.getByText('unsafe link')).toBeVisible()
    await expect(banner.locator('[href^="javascript:"], [onerror], img')).toHaveCount(0)
    await page.screenshot({ path: testInfo.outputPath('announcement-without-javascript.png') })
  } finally {
    await context.close()
    await adminContext.request.delete(`${api}/content/announcements/tadoku/${id}`)
  }
})

test('an announcement shows from the first frame without moving the page, and a dismissed one never shows', async ({ adminContext, adminCookies, browser }) => {
  test.skip(!api || !admin.email, 'Set TADOKU_API_URL and the Dev Admin fixture account')
  const content = `Steady page ${Date.now().toString(36)}`
  const id = await announce(adminContext, content)
  try {
    for (const dismissed of [false, true]) {
      const context = await browser.newContext({ baseURL: webv3, viewport: { width: 390, height: 844 } })
      await context.addCookies(adminCookies)
      if (dismissed) await context.addInitScript(value => localStorage.setItem('dismissed_announcements', value), JSON.stringify([id]))
      const frames = await recordFrames(context, content)
      const page = await context.newPage()
      await page.goto('/blog/1')
      await hydrated(page)
      await page.waitForLoadState('networkidle')

      const { shown, titleTop } = await frames(page)
      expect(shown, `dismissed: ${dismissed}; whether it showed, over all frames`).toEqual([!dismissed])
      expect(titleTop, `dismissed: ${dismissed}; the title's positions, over all frames`).toHaveLength(1)
      await context.close()
    }
  } finally {
    await adminContext.request.delete(`${api}/content/announcements/tadoku/${id}`)
  }
})

test('dismissing the middle announcement focuses the next, then the previous, then main', async ({ adminContext }) => {
  test.skip(!api || !admin.email, 'Set TADOKU_API_URL and the Dev Admin fixture account')
  const run = `Keyboard check ${Date.now().toString(36)}`
  const ids: string[] = []
  try {
    for (const topic of ['Reading', 'Listening', 'Writing']) ids.push(await announce(adminContext, `${run} ${topic}`))
    const page = await adminContext.newPage()
    await page.goto('/pages/manual')
    await hydrated(page)
    const main = page.getByRole('main')
    const banners = main.getByRole('status').filter({ hasText: run })
    await expect(banners).toHaveCount(3)
    const dismiss = { name: 'Dismiss announcement' }
    // Error announcements are alerts. Dismiss every unrelated banner in this browser.
    const others = main.getByRole('status').or(main.getByRole('alert')).filter({ hasNotText: run }).getByRole('button', dismiss)
    for (let count = await others.count(); count > 0; count--) await others.first().click()

    // Follow the displayed order, which can differ from creation order.
    const [first, middle, last] = (await banners.allTextContents()).map(text =>
      banners.filter({ hasText: text }).getByRole('button', dismiss))
    await expect(middle).toBeEnabled()
    await middle.press('Enter')
    await expect(middle).toHaveCount(0)
    await expect(last).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(last).toHaveCount(0)
    await expect(first).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(banners).toHaveCount(0)
    await expect(main).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(main.getByRole('link').first()).toBeFocused()
  } finally {
    for (const id of ids) await adminContext.request.delete(`${api}/content/announcements/tadoku/${id}`)
  }
})

test('dismissals a browser cannot save each say so, and the page load reports that once', async ({ adminContext }) => {
  test.skip(!api || !admin.email, 'Set TADOKU_API_URL and the Dev Admin fixture account')
  const run = `Storage check ${Date.now().toString(36)}`
  const ids: string[] = []
  try {
    for (const topic of ['Reading', 'Listening']) ids.push(await announce(adminContext, `${run} ${topic}`))
    const page = await adminContext.newPage()
    await page.addInitScript(() => {
      Storage.prototype.setItem = () => { throw new DOMException('The operation is insecure.', 'SecurityError') }
    })
    const reports: Request[] = []
    page.on('request', request => { if (new URL(request.url()).pathname === '/client-error') reports.push(request) })
    await page.goto('/pages/manual')
    await hydrated(page)
    const banners = page.getByRole('main').getByRole('status').filter({ hasText: run })
    await expect(banners).toHaveCount(2)

    const warning = page.getByText('Couldn’t save that you closed this. It may show up again.')
    for (const count of [1, 2]) {
      await banners.first().getByRole('button', { name: 'Dismiss announcement' }).click()
      await expect(banners).toHaveCount(2 - count)
      await expect(warning).toHaveCount(count)
      await expect.poll(() => reports.length).toBe(1)
    }
    expect(reports[0].postDataJSON()).toEqual({
      kind: 'handled',
      message: 'Announcement dismissal not saved: SecurityError: The operation is insecure.',
      path: '/pages/manual',
      build: expect.any(String),
    })
    expect((await reports[0].response())?.status()).toBe(204)
  } finally {
    for (const id of ids) await adminContext.request.delete(`${api}/content/announcements/tadoku/${id}`)
  }
})

test('dismissing announcements in separate tabs keeps both dismissed after reload', async ({ adminContext, page, context }, testInfo) => {
  test.skip(!api || !admin.email, 'Set TADOKU_API_URL and the Dev Admin fixture account')
  const run = Date.now().toString(36)
  const first = `Reading challenge ${run}`
  const second = `Listening challenge ${run}`
  const ids: string[] = []
  try {
    ids.push(await announce(adminContext, first))
    ids.push(await announce(adminContext, second))
    await openBlogWithAnnouncement(page, second)
    const other = await context.newPage()
    await other.goto('/blog/1')
    for (const tab of [page, other]) {
      await hydrated(tab)
      await expect(tab.getByRole('status').filter({ hasText: run })).toHaveCount(2)
    }

    for (const [tab, text] of [[page, first], [other, second]] as const) {
      const banner = tab.getByRole('status').filter({ hasText: text })
      const dismiss = banner.getByRole('button', { name: 'Dismiss announcement' })
      await expect(dismiss).toBeEnabled()
      await dismiss.press('Enter')
      await expect(banner).toHaveCount(0)
      const remaining = tab.getByRole('button', { name: 'Dismiss announcement' })
      if (await remaining.count()) await expect(remaining.and(tab.locator(':focus'))).toHaveCount(1)
      else await expect(tab.getByRole('main')).toBeFocused()
    }
    await expect(other.getByRole('status').filter({ hasText: run })).toHaveCount(0)
    await page.reload()
    await hydrated(page)
    await page.screenshot({ path: testInfo.outputPath('announcements-after-reload.png') })
    await expect(page.getByRole('status').filter({ hasText: run })).toHaveCount(0)
  } finally {
    for (const id of ids) await adminContext.request.delete(`${api}/content/announcements/tadoku/${id}`)
  }
})

test('an announcement can lead to a filter or section on the current page', async ({ adminContext }) => {
  test.skip(!api || !admin.email, 'Set TADOKU_API_URL and the Dev Admin fixture account')
  const board = '/leaderboard/all-time/1'
  const filtered = `${board}?activity=reading`
  const run = Date.now().toString(36)
  const reading = `Reading standings ${run}`
  const section = `Jump to standings ${run}`
  const ids: string[] = []
  try {
    ids.push(await announce(adminContext, reading, filtered))
    ids.push(await announce(adminContext, section, `${filtered}#main-content`))
    const page = await adminContext.newPage()
    await page.goto(board)
    await hydrated(page)
    const banner = (text: string) => page.getByRole('status').filter({ hasText: text })
    const link = (text: string) => banner(text).getByRole('link', { name: 'Learn more' })
    await expect(link(reading)).toHaveAttribute('href', filtered)
    await link(reading).click()
    await expect(page).toHaveURL(filtered)
    await hydrated(page)
    await expect(page).toHaveTitle(/All time leaderboard \(filtered\)/)
    await expect(banner(reading)).toBeVisible()
    await expect(link(reading)).toHaveCount(0)
    await expect(link(section)).toHaveAttribute('href', `${filtered}#main-content`)
    await link(section).click()
    await expect(page).toHaveURL(`${filtered}#main-content`)
    await expect(banner(section)).toBeVisible()
    await expect(link(section)).toHaveCount(0)
  } finally {
    for (const id of ids) await adminContext.request.delete(`${api}/content/announcements/tadoku/${id}`)
  }
})

test('an announcement links only to an HTTPS or same-site page, and its images load lazily', async ({ adminContext, page }, testInfo) => {
  test.skip(!api || !admin.email, 'Set TADOKU_API_URL and the Dev Admin fixture account')
  const run = Date.now().toString(36)
  const cases = [
    { content: `External page ${run}`, href: 'https://example.com/blog/1', learnMore: true },
    { content: `Current page ${run}`, href: '/blog/1', learnMore: false },
    { content: `Current page by URL ${run}`, href: `${webv3}/blog/1`, learnMore: false },
    { content: `Same-site link ${run}`, href: '/pages/manual', learnMore: true },
    { content: `Plain HTTP link ${run}`, href: 'http://example.com/tadoku', learnMore: false },
    { content: `Image ${run} ![Fixture image](https://example.com/announcement.png)`, href: null, learnMore: false },
  ]
  const ids: string[] = []
  try {
    for (const { content, href } of cases) {
      ids.push(await announce(adminContext, content, href))
    }

    await openBlogWithAnnouncement(page, `Image ${run}`)
    for (const { content, href, learnMore } of cases) {
      const banner = page.locator('main .paper-flash').filter({ hasText: content.split(' ![')[0] })
      await expect(banner).toBeVisible()
      await expect(banner.getByRole('link', { name: 'Learn more' }), content).toHaveCount(learnMore ? 1 : 0)
      if (learnMore) await expect(banner.getByRole('link', { name: 'Learn more' })).toHaveAttribute('href', href!)
    }
    await expect(page.getByRole('img', { name: 'Fixture image' })).toHaveAttribute('loading', 'lazy')
    await page.screenshot({ path: testInfo.outputPath('announcements.png'), fullPage: true })
  } finally {
    for (const id of ids) await adminContext.request.delete(`${api}/content/announcements/tadoku/${id}`)
  }
})
