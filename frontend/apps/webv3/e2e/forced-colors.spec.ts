import { join } from 'node:path'
import type { Locator } from '@playwright/test'
import { barFill, dayFills, iconBorder, legendSwatch, totalStroke } from '../../../packages/paper-ui/tests/paint'
import { activityChart, createLog, day, profilePath } from './contest-profile'
import { faultyWebv3 } from './fault-server'
import { admin, api, expect, hydrated, joinedContest, test, webv3 } from './logging-fixtures'

const palettes = ['light', 'dark'] as const
const color = (item: Locator, property: string) => item.evaluate((node, prop) => getComputedStyle(node).getPropertyValue(prop), property)

test.beforeEach(() => {
  test.skip(!webv3 || !api || !admin.email, 'Set development URLs and fixture credentials')
})

test('the home link stays legible in forced colors regardless of the app theme', async ({ returningLearner }, testInfo) => {
  test.setTimeout(90_000)
  const { context } = returningLearner
  const page = await context.newPage()
  const header = page.getByRole('banner')
  const brand = header.getByRole('link', { name: 'Tadoku', exact: true })
  for (const theme of palettes) {
    await context.addCookies([{ name: 'tadoku-theme', value: theme, url: webv3! }])
    for (const colorScheme of palettes) {
      await page.emulateMedia({ colorScheme, forcedColors: 'active' })
      await page.goto('/')
      await hydrated(page)
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      await expect(brand).toHaveAttribute('href', '/')
      await header.screenshot({ path: testInfo.outputPath(`brand-${theme}-on-${colorScheme}.png`) })
      await expect.soft(brand.getByText('Tadoku', { exact: true })).toBeVisible()
    }
  }
})

test('the forced-color border follows the current admin icon', async ({ adminContext }, testInfo) => {
  await adminContext.addCookies([{ name: 'admin_sidebar', value: 'collapsed', url: webv3! }])
  const page = await adminContext.newPage()
  const rail = page.getByRole('navigation', { name: 'Admin sections' }).filter({ visible: true })
  const announcements = rail.getByRole('link', { name: 'Announcements', exact: true })
  const pages = rail.getByRole('link', { name: 'Pages', exact: true })
  for (const colorScheme of palettes) {
    await page.emulateMedia({ colorScheme, forcedColors: 'active' })
    await page.goto('/admin/announcements/tadoku')
    await hydrated(page)
    await expect(rail.getByRole('button', { name: 'Expand sidebar' })).toBeVisible()
    for (const [current, other] of [[announcements, pages], [pages, announcements]]) {
      if (current === pages) await pages.click()
      await expect(current).toHaveAttribute('aria-current', 'page')
      await expect.poll(() => current.evaluate(iconBorder)).toEqual({ visible: true, width: '1px', style: 'solid', color: await color(current, 'color') })
      await expect.poll(async () => (await other.evaluate(iconBorder))?.width).toBe('0px')
    }
    await rail.screenshot({ path: testInfo.outputPath(`rail-${colorScheme}.png`) })
  }
})

test('forced colors distinguish empty, low and high activity on the annual map', async ({ returningLearner: learner }, testInfo) => {
  test.setTimeout(150_000)
  // Logs cannot be backdated. Supply a past year so all three days exist even on January 1.
  const year = new Date().getUTCFullYear() - 1
  const scores = [5, 150].map((score, index) => ({ date: `${year}-01-0${index + 1}`, score }))
  const server = await faultyWebv3(join(testInfo.project.testDir, '..'), api!)
  try {
    const user = `^/immersion/users/${learner.id}`
    server.faults.push(
      { path: new RegExp(`${user}/profile$`), kind: 'json', body: {
        id: learner.id, display_name: learner.name, created_at: `${year}-01-01T00:00:00Z`,
      } },
      { path: new RegExp(`${user}/activity/${year}$`), kind: 'json', body: { total_updates: 2, scores } },
      { path: new RegExp(`${user}/summary`), kind: 'json', body: {
        log_count: 2, active_days: 2, score: 155, best_day: scores[1], days: scores,
        activities: [], languages: [], tags: [], months: [], years: [],
      } },
    )
    const url = `${server.url}/profile/${learner.id}/statistics/${year}`
    // Compile the profile outside the journey's API deadline without caching its public reads.
    await fetch(url, { headers: { Cookie: 'tadoku_session=expired' } })
    const page = await learner.context.newPage()
    await page.goto(url)
    await hydrated(page)
    const map = page.getByRole('group', { name: `Daily activity for ${year}` })
    for (const colorScheme of palettes) {
      await page.emulateMedia({ colorScheme, forcedColors: 'active' })
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
      await expect(map.getByRole('link', { name: /^5\.0 points on/ })).toBeVisible()
      await expect(map.getByRole('link', { name: /^150\.0 points on/ })).toBeVisible()
      const fills = await map.evaluate(dayFills, [...scores.map(day => day.date), `${year}-01-03`])
      expect(new Set(fills).size).toBe(3)
      await map.screenshot({ path: testInfo.outputPath(`year-${colorScheme}.png`) })
    }
  } finally {
    await server.close()
  }
})

test('forced-color legend swatches match the bars and total, and the recent map uses system focus', async ({ adminContext, learner }, testInfo) => {
  // The running total needs more than one day to draw a line.
  const contest = await joinedContest(adminContext, learner.context, { start: day(-2), unlisted: true })
  await createLog(learner.context, contest.registrationId, { language: 'jpn', activity: 1, pages: 20, tags: [] }, 'Reading')
  await createLog(learner.context, contest.registrationId, { language: 'jpn', activity: 2, minutes: 30, tags: [] }, 'Listening')
  const page = await learner.context.newPage()
  await page.goto(profilePath(contest.id, learner.id))
  await hydrated(page)
  const chart = activityChart(page)
  const swatch = (name: string) => chart.getByRole('listitem').filter({ hasText: name }).evaluate(legendSwatch)
  for (const colorScheme of palettes) {
    await page.emulateMedia({ colorScheme, forcedColors: 'active' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    const colors = []
    for (const [id, name] of [[1, 'Reading'], [2, 'Listening']] as const) {
      const column = chart.getByRole('img', { name: new RegExp(name) })
      await expect(column).toBeVisible()
      const fill = await column.evaluate(barFill, id)
      expect(await swatch(name)).toBe(fill)
      colors.push(fill)
    }
    const stroke = await chart.evaluate(totalStroke)
    expect(await swatch('Running total')).toBe(stroke)
    expect(new Set([...colors, stroke]).size).toBe(3)
    await chart.screenshot({ path: testInfo.outputPath(`chart-${colorScheme}.png`) })
  }

  // A new learner cannot build up five days of history in one run.
  await learner.context.addCookies([{ name: `home_cleared_${learner.id}`, value: '1', url: webv3! }])
  for (const theme of palettes) {
    await learner.context.addCookies([{ name: 'tadoku-theme', value: theme, url: webv3! }])
    await page.emulateMedia({ forcedColors: 'none' })
    await page.goto('/')
    await hydrated(page)
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    const cell = page.getByRole('group', { name: 'Daily activity for the past 13 weeks' }).getByRole('link')
    const fill = await color(cell, 'background-color')
    for (const colorScheme of palettes) {
      await page.emulateMedia({ colorScheme, forcedColors: 'active' })
      const highlight = await page.evaluate(() => {
        const probe = document.createElement('span')
        probe.style.cssText = 'forced-color-adjust: none; color: Highlight'
        document.body.append(probe)
        const value = getComputedStyle(probe).color
        probe.remove()
        return value
      })
      await cell.press('Shift+Tab')
      await page.keyboard.press('Tab')
      await expect(cell).toBeFocused()
      await expect(cell).toHaveCSS('background-color', fill)
      await expect(cell).toHaveCSS('outline-style', 'solid')
      await expect(cell).not.toHaveCSS('outline-width', '0px')
      await expect(cell).toHaveCSS('outline-color', highlight)
      await page.screenshot({ path: testInfo.outputPath(`focus-${theme}-on-${colorScheme}.png`) })
    }
  }
})
