import type { Page } from '@playwright/test'
import { expect, hydrated, reader, test, webv3 } from './logging-fixtures'

/** Every document request the page makes from now on; client navigation makes none. */
function documentRequests(page: Page) {
  const urls: string[] = []
  page.on('request', request => { if (request.resourceType() === 'document') urls.push(request.url()) })
  return urls
}

/** The router has rendered the page it navigated to. */
const settled = (page: Page) => expect(page.getByRole('main')).not.toHaveAttribute('aria-busy', 'true')

/** After a client navigation the page title is focused and announced, so keyboard and screen reader users follow. */
async function expectArrival(page: Page) {
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeFocused()
  await expect(page.getByRole('status').filter({ hasText: await page.title() })).toHaveCount(1)
}

/** Every text the route announcer gets from now on; the same title announced twice counts twice. */
async function announcements(page: Page) {
  return page.getByRole('status').filter({ hasText: await page.title() }).evaluateHandle(status => {
    const titles: string[] = []
    new MutationObserver(() => {
      if (status.textContent) titles.push(status.textContent)
    }).observe(status, { childList: true, characterData: true, subtree: true })
    return titles
  })
}

/** Only the Blog request has input (the page number), so the shell's reads keep working while Blog fails. */
const blogRead = (url: URL) => url.pathname.startsWith('/_serverFn/') && url.search.includes('data')

test('home → contest → profile → leaderboard navigates without loading a new document', async ({ page }) => {
  test.skip(!webv3, 'Set WEBV3_BASE_URL')
  await page.goto('/')
  await hydrated(page)
  const documents = documentRequests(page)

  await page.getByRole('main').getByRole('link', { name: /^(Contest details|Full leaderboard|See final board)$/ }).first().click()
  await expect(page).toHaveURL(/\/contests\/[^/]+\/leaderboard\/1$/)
  await settled(page)
  await page.getByRole('table').getByRole('link').first().click()
  await expect(page).toHaveURL(/\/contests\/[^/]+\/profile\/[^/]+\/1$/)
  await settled(page)
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Leaderboard', exact: true }).first().click()
  await expect(page).toHaveURL(/\/leaderboard\/latest\/1$/)
  expect(documents).toEqual([])
})

test('a client navigation focuses and announces the new page, and the first load does not', async ({ page }) => {
  test.skip(!webv3, 'Set WEBV3_BASE_URL')
  await page.goto('/')
  await hydrated(page)
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).not.toBeFocused()

  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Contests', exact: true }).first().click()
  await expect(page).toHaveURL(/\/contests\/official\/1$/)
  await expectArrival(page)
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Leaderboard', exact: true }).first().click()
  await expect(page).toHaveURL(/\/leaderboard\/latest\/1$/)
  await expectArrival(page)
})

test('Try again focuses and announces both another failure and recovery at the same address', async ({ page }) => {
  test.skip(!webv3, 'Set WEBV3_BASE_URL')
  await page.goto('/')
  await hydrated(page)

  await page.route(blogRead, route => route.abort('failed'))
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Blog', exact: true }).first().press('Enter')
  const error = 'This page couldn’t load'
  const heading = page.getByRole('main').getByRole('heading', { level: 1 })
  await expect(heading).toHaveText(error)
  await expectArrival(page)

  // The title can stay the same. Its previous announcement alone must not satisfy the check.
  const announced = await announcements(page)
  const expected: string[] = []
  for (const result of [error, 'Blog']) {
    if (result === 'Blog') await page.unroute(blogRead)
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: 'Try again' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(heading).toHaveText(result)
    await expectArrival(page)
    await expect(page).toHaveURL(/\/blog\/1$/)
    expected.push(await page.title())
    await expect.poll(() => announced.jsonValue()).toEqual(expected)
  }
})

test.describe('slow retry', () => {
  test.use({ hasTouch: true, viewport: { width: 640, height: 360 } })

  for (const action of ['keyboard menu', 'tap menu', 'unfocused menu', 'second press', 'hash change'] as const) {
    test(`one announcement after ${action}`, async ({ page }, testInfo) => {
      test.skip(!webv3, 'Set WEBV3_BASE_URL')
      await page.goto('/')
      await hydrated(page)
      const navigation = page.getByRole('navigation', { name: 'Main navigation' })
      const trigger = navigation.getByRole('button', { name: /^(Open|Close) menu$/ })

      await page.route(blogRead, route => route.abort('failed'))
      await trigger.press('Enter')
      await navigation.getByRole('link', { name: 'Blog', exact: true }).press('Enter')
      const heading = page.getByRole('main').getByRole('heading', { level: 1 })
      await expect(heading).toHaveText('This page couldn’t load')
      await expectArrival(page)
      const announced = await announcements(page)

      let release = () => {}
      const held = new Promise<void>(resolve => { release = resolve })
      await page.unroute(blogRead)
      await page.route(blogRead, async route => {
        await held
        await route.continue()
      })
      const retry = page.getByRole('button', { name: 'Try again' })
      const read = page.waitForRequest(request => blogRead(new URL(request.url())))
      await retry.press('Enter')
      await read
      if (action === 'second press') await page.keyboard.press('Enter')
      if (action === 'hash change') {
        await page.evaluate(() => { location.hash = 'blog' })
        await expect(page).toHaveURL(/#blog$/)
      }
      if (action === 'keyboard menu') await trigger.press('Enter')
      if (action === 'tap menu') await trigger.tap()
      if (action === 'unfocused menu') {
        // Playwright focuses the trigger on tap. Also exercise browsers that leave focus on the body.
        await trigger.tap()
        await trigger.blur()
        await expect(page.locator('body')).toBeFocused()
      }
      if (action.endsWith('menu')) await expect(trigger).toHaveAttribute('aria-expanded', 'true')
      release()

      await expect(heading).toHaveText('Blog')
      await settled(page)
      await expect.poll(() => announced.jsonValue()).toEqual([await page.title()])
      if (action.endsWith('menu')) {
        await expect(trigger).toHaveAttribute('aria-expanded', 'true')
        await expect(heading).not.toBeFocused()
        if (action === 'keyboard menu') await expect(navigation.locator(':focus')).toHaveCount(1)
      } else {
        await expect(heading).toBeFocused()
      }
      await page.screenshot({ path: testInfo.outputPath('blog-recovered.png') })
    })
  }
})

test('Back closes the phone menu when the router focuses the page heading', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 360 })
  await page.goto('/')
  const navigation = page.getByRole('navigation', { name: 'Main navigation' })
  const trigger = navigation.getByRole('button', { name: /^(Open|Close) menu$/ })
  await trigger.press('Enter')
  await navigation.getByRole('link', { name: 'Blog', exact: true }).click()
  await expect(page).toHaveURL(/\/blog\/1$/)
  await expectArrival(page)

  await trigger.press('Enter')
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await page.goBack()
  await expectArrival(page)
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
})

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false })

  test('the mobile menu opens and lists the navigation', async ({ page }) => {
    test.skip(!webv3, 'Set WEBV3_BASE_URL')
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')
    const opener = page.getByRole('link', { name: 'Open menu', exact: true })
    await expect(opener).toHaveCSS('user-select', 'none')
    await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Rules', exact: true })).not.toHaveCSS('user-select', 'none')
    await opener.click()
    await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Contests', exact: true }))
      .toBeVisible()
  })

  test('the account menu opens with the account\'s pages and Log out', async ({ page, readerContext }) => {
    test.skip(!webv3 || !reader.email, 'Set development fixture credentials')
    void readerContext
    await page.goto('/')
    await page.getByLabel(reader.name, { exact: true }).click()
    const menu = page.getByRole('navigation', { name: 'Main navigation' })
    for (const name of ['Profile', 'Account settings']) {
      const link = menu.getByRole('link', { name, exact: true })
      await expect(link).toBeVisible()
      await expect(link).toHaveCSS('user-select', 'none')
    }
    await expect(menu.getByRole('button', { name: 'Log out', exact: true })).toBeVisible()
  })
})
