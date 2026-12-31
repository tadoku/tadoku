import type { Page, Route } from '@playwright/test'
import { admin, api, expect, fillDraft, hydrated, joinedContest, openForm, reader, savedLogUrl, saveButton, statValue, test, webv3 } from './logging-fixtures'
import { serverFunctionIds } from './server-function-ids'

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

/**
 * Slows every read the page makes from now on well past the skeleton's 400 ms, and lists the loading messages its main
 * region shows meanwhile, however briefly.
 */
async function slowReads(page: Page) {
  await page.route('**/_serverFn/**', async route => {
    await new Promise(resolve => setTimeout(resolve, 1_500))
    await route.continue()
  })
  await page.evaluate(() => {
    const seen = new Set<string>()
    Object.assign(window, { loadingSeen: seen })
    new MutationObserver(() => {
      for (const status of document.querySelectorAll('main [role=status]')) {
        if (status.textContent.startsWith('Loading')) seen.add(status.textContent)
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true })
  })
  return () => page.evaluate(() => [...(window as unknown as { loadingSeen: Set<string> }).loadingSeen])
}

/** Presses a tab and expects it marked at once, alone, and no loading message in the page's place before `next` shows. */
async function switchTab(page: Page, loading: () => Promise<string[]>, tabs: string, tab: string, next: RegExp) {
  const main = page.getByRole('main')
  const list = main.getByRole('navigation', { name: tabs })
  await list.getByRole('link', { name: tab, exact: true }).click()
  await expect(main, `${tab} loads`).toHaveAttribute('aria-busy', 'true')
  await expect(page.getByRole('status').filter({ hasText: 'Loading navigation' })).toBeVisible()
  await expect(list.locator('[aria-current="page"]'), `${tab} is the marked tab while it loads`).toHaveText([tab], { timeout: 1_000 })
  await settled(page)
  expect(await loading(), `the page stays on screen until ${tab} is ready`).toEqual([])
  await expect(page).toHaveURL(next)
  await expect(list.locator('[aria-current="page"]')).toHaveText([tab])
}

test('leaderboard and contest list tabs and another year keep the page on screen until the next one is ready', async ({ page }) => {
  test.skip(!webv3, 'Set WEBV3_BASE_URL')
  const year = new Date().getUTCFullYear()
  await page.goto('/leaderboard/latest/1')
  await hydrated(page)
  let loading = await slowReads(page)
  await switchTab(page, loading, 'Leaderboard period', 'All time', /\/leaderboard\/all-time\/1$/)
  await switchTab(page, loading, 'Leaderboard period', 'Yearly', new RegExp(`/leaderboard/yearly/${year}/1$`))
  await page.getByRole('link', { name: `Previous year, ${year - 1}` }).click()
  await expect(page.getByRole('region', { name: `${year} official standings` }), 'the year on screen stays').toBeVisible()
  await expect(page.getByRole('region', { name: `${year - 1} official standings` })).toBeVisible()
  await settled(page)
  expect(await loading(), 'the standings stay until the other year is ready').toEqual([])
  // The stepper counts from the year asked for, so a second press before the first one loads goes one year further.
  const previousYear = page.getByRole('link', { name: /^Previous year/ })
  await previousYear.click()
  await page.waitForTimeout(100)
  await previousYear.click()
  await expect(page.getByRole('region', { name: `${year - 3} official standings` })).toBeVisible({ timeout: 10_000 })
  await expect(page).toHaveURL(new RegExp(`/leaderboard/yearly/${year - 3}/1$`))

  await page.goto('/contests/official/1')
  await hydrated(page)
  loading = await slowReads(page)
  await switchTab(page, loading, 'Contest collections', 'Community', /\/contests\/user-contests\/1$/)
})

test('contest and profile tabs and periods keep the page on screen until the next one is ready', async ({ page, readerContext, adminContext, learner }) => {
  test.skip(!admin.email, 'Set development fixture credentials')
  const contest = await joinedContest(adminContext, readerContext)
  await page.goto(`/contests/${contest.id}/leaderboard/1`)
  await hydrated(page)
  let loading = await slowReads(page)
  await switchTab(page, loading, 'Contest views', 'Activity', new RegExp(`/contests/${contest.id}/updates/1$`))

  await page.goto(`/profile/${learner.id}/statistics`)
  await hydrated(page)
  loading = await slowReads(page)
  await switchTab(page, loading, 'Statistics period', 'All time', /\/statistics\/all$/)
  await switchTab(page, loading, 'Profile views', 'Activity', new RegExp(`/profile/${learner.id}/updates/1$`))

  // On a phone the periods are a menu, whose button names the chosen one at once.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/profile/${learner.id}/statistics`)
  await hydrated(page)
  await slowReads(page)
  await page.getByRole('main').getByRole('button', { name: String(new Date().getUTCFullYear()), exact: true }).click()
  await page.getByRole('menuitem', { name: 'All time' }).click()
  await expect(page.getByRole('main').getByRole('button', { name: 'All time', exact: true })).toBeVisible({ timeout: 1_000 })
  await expect(page.getByRole('main')).toHaveAttribute('aria-busy', 'true')
})

test('quick filter ticks add up at once and the figures stay on screen until the filtered ones are ready', async ({ learner, page }) => {
  for (const activity_id of [1, 2, 2]) {
    const response = await learner.context.request.post(`${api}/immersion/logs`, {
      data: { language_code: 'jpn', activity_id, duration_seconds: 600, registration_ids: [] },
    })
    expect(response.status(), await response.text()).toBe(200)
  }
  await page.goto(`/profile/${learner.id}/statistics`)
  await hydrated(page)
  const filters = page.getByRole('button', { name: /^Filters/ })
  const option = (name: string) => page.getByRole('menuitemcheckbox', { name: new RegExp(`^${name}`) })
  await filters.click()
  // Slower than the skeleton's 400 ms, so every tick below is made before the first one's figures arrive.
  await page.route('**/_serverFn/**', async route => {
    await new Promise(resolve => setTimeout(resolve, 2_000))
    await route.continue()
  })
  await option('Reading').click()
  await expect(option('Reading'), 'a tick shows before its figures load').toBeChecked({ timeout: 1_000 })
  await option('Listening').click()
  await expect(option('Listening')).toBeChecked({ timeout: 1_000 })
  await expect(option('Reading'), 'the second tick keeps the first').toBeChecked()
  // Longer than the skeleton takes to appear.
  await page.waitForTimeout(600)
  await expect(page.getByRole('main')).toHaveAttribute('aria-busy', 'true')
  await expect(page.getByRole('status').filter({ hasText: 'Loading navigation' })).toBeVisible()
  await expect(statValue(page, 'Logs'), 'the figures on screen stay').toHaveText('3')
  await expect(page.getByRole('menu').getByRole('status'), 'the menu counts no logs until the filtered ones are read').toHaveText('2 selected · …')
  await expect(filters).toBeVisible()

  await expect(statValue(page, 'Logs')).toHaveText('3 of 3', { timeout: 15_000 })
  await expect(page).toHaveURL(/\/statistics(\/\d{4})?\?activity=reading&activity=listening$/)
  await expect(page.getByRole('menu').getByRole('status')).toHaveText('2 selected · 3 logs')
  await expect(option('Listening'), 'focus stays in the open menu').toBeFocused()
})

test('the account menu keeps focus when the saved log arrives', async ({ learner }) => {
  const page = await learner.context.newPage()
  await openForm(page)
  await page.getByLabel('Language', { exact: true }).selectOption('jpn')
  await fillDraft(page, '5', 'First reading session')

  const ids = serverFunctionIds('src/lib/logs.ts', 'getLog')
  let hold: (route: Route) => void
  const read = new Promise<Route>(resolve => { hold = resolve })
  await page.route(url => ids.some(id => url.pathname.endsWith(`/_serverFn/${id}`)), route => hold(route), { times: 1 })
  await saveButton(page).click()
  const pending = await read
  await page.getByRole('button', { name: learner.name, exact: true }).press('Enter')
  const profile = page.getByRole('menuitem', { name: 'Profile', exact: true })
  await expect(profile).toBeFocused()
  await pending.continue()

  await expect(page.getByRole('heading', { level: 1, name: 'Log detail' })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: await page.title() })).toHaveCount(1)
  await expect(profile).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(`${webv3}/profile/${learner.id}/statistics`)
  await expectArrival(page)
})

test('the activity form stays on screen until the saved log is ready', async ({ learner }) => {
  const page = await learner.context.newPage()
  await openForm(page)
  await page.getByLabel('Language', { exact: true }).selectOption({ label: 'Japanese' })
  await fillDraft(page, '10', 'Kept on screen')
  const loading = await slowReads(page)
  await saveButton(page).click()
  await expect(page.getByRole('main').getByRole('heading', { level: 1, name: 'Log detail' })).toBeVisible({ timeout: 15_000 })
  await expect(page).toHaveURL(savedLogUrl)
  expect(await loading()).toEqual([])
})

test('a different page that loads slowly shows a skeleton', async ({ page }) => {
  test.skip(!webv3, 'Set WEBV3_BASE_URL')
  await page.goto('/')
  await hydrated(page)
  const loading = await slowReads(page)
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Contests', exact: true }).first().click()
  await expect(page.getByRole('main').getByRole('heading', { level: 1, name: 'Contests' })).toBeVisible()
  expect(await loading()).toEqual(['Loading…'])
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
