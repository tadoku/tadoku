import { randomUUID } from 'node:crypto'
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { runningTotalStrokes } from '../../../packages/paper-ui/tests/paint'
import { activityChart as chart, createLog, day, profilePath, profileSummary, register, type Contest } from './contest-profile'
import { api, expect, hydrated, linkTo, test, webv3 } from './logging-fixtures'

const chartNumber = new Intl.NumberFormat('en', { maximumFractionDigits: 1 })
const chartDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const dateLabel = (date: string) => chartDate.format(new Date(`${date}T00:00:00Z`))
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const tooltip = (page: Page) => page.getByRole('tooltip')
const chartDay = (page: Page, date: string) => chart(page).getByRole('img', { name: new RegExp(`^${escape(dateLabel(date))}: `) })

/** How much of the element the page shows: 1 when no edge, scroll container or the viewport cuts any of it off. */
const shownShare = (element: Locator) => element.evaluate(node => new Promise<number>(resolve => {
  const observer = new IntersectionObserver(([entry]) => {
    observer.disconnect()
    resolve(entry.intersectionRatio)
  })
  observer.observe(node)
}))

/** A contest that started two days ago, so the chart has days before today's. */
async function startedContest(context: BrowserContext): Promise<Contest> {
  const title = `Webv3 chart tooltips ${randomUUID().slice(0, 8)}`
  const response = await context.request.post(`${api}/immersion/contests`, {
    data: {
      title,
      description: 'Created by the Webv3 chart tooltip journey.',
      contest_start: day(-2),
      contest_end: day(28),
      registration_end: day(12),
      private: true,
      official: false,
      language_code_allow_list: null,
      activity_type_id_allow_list: [1, 2],
    },
  })
  expect(response.ok(), `contest creation answered ${response.status()}`).toBeTruthy()
  return { ...(await response.json()), title }
}

/** Presses Tab from the top of the page until focus lands on one of the chart's days. */
async function tabIntoChart(page: Page) {
  await page.locator('body').focus()
  for (let step = 0; step < 80; step += 1) {
    await page.keyboard.press('Tab')
    if (await chart(page).evaluate(element => element.contains(document.activeElement))) return
  }
  throw new Error('Tab never reached the chart')
}

test.beforeEach(() => {
  test.skip(!webv3 || !api, 'Set WEBV3_BASE_URL and TADOKU_API_URL')
})

test('a learner reads each day’s points in a styled tooltip by pointer, keyboard and touch', async ({ browser, returningLearner: learner, adminContext }, testInfo) => {
  const contest = await startedContest(adminContext)
  const registration = await register(learner.context, contest.id)
  await createLog(learner.context, registration, { language: 'jpn', activity: 1, pages: 20, tags: [] }, 'webv3-tooltip-reading')
  await createLog(learner.context, registration, { language: 'jpn', activity: 2, minutes: 30, tags: [] }, 'webv3-tooltip-listening')
  const summary = await profileSummary(learner.context.request, contest.id, learner.id)
  const today = day()
  const scores = Object.fromEntries(summary.activities.map(activity => [activity.name, chartNumber.format(activity.score)]))

  // Pointer: hovering today's bar shows the date, the day's points, the running total and each activity's points.
  const page = await learner.context.newPage()
  await page.goto(profilePath(contest.id, learner.id))
  await hydrated(page)
  const strokes = await chart(page).evaluate(runningTotalStrokes)
  expect(strokes).toHaveLength(2)
  expect(strokes[0].length).toBeGreaterThan(0)
  expect(strokes[1].length).toBe(strokes[0].length)
  await chartDay(page, today).hover()
  await expect(tooltip(page)).toBeVisible()
  await expect(tooltip(page)).toContainText(dateLabel(today))
  await expect(tooltip(page)).toContainText(`${chartNumber.format(summary.score)} points`)
  await expect(tooltip(page)).toContainText(`${chartNumber.format(summary.score)} in total`)
  await expect(tooltip(page)).toContainText(`Reading${scores.Reading}`)
  await expect(tooltip(page)).toContainText(`Listening${scores.Listening}`)
  expect(await shownShare(tooltip(page))).toBe(1)
  await page.screenshot({ path: testInfo.outputPath('bar-hover.png') })
  await page.mouse.move(0, 0)
  await expect(tooltip(page)).toBeHidden()

  // Keyboard: the chart is one tab stop that lands on the latest day with points; arrows move between days.
  await tabIntoChart(page)
  await expect(chartDay(page, today)).toBeFocused()
  await expect(tooltip(page)).toContainText(dateLabel(today))
  await page.keyboard.press('ArrowLeft')
  await expect(chartDay(page, day(-1))).toBeFocused()
  await expect(tooltip(page)).toContainText(dateLabel(day(-1)))
  await expect(tooltip(page)).toContainText('0 points')
  await page.keyboard.press('Escape')
  await expect(tooltip(page)).toBeHidden()

  // The year's calendar: hovering or focusing today's cell shows its tooltip whole.
  await page.goto(`/profile/${learner.id}/statistics/${today.slice(0, 4)}`)
  await hydrated(page)
  const cell = linkTo(page, `/profile/${learner.id}/updates/1?date=${today}`)
  await cell.hover()
  await expect(tooltip(page)).toHaveText(/ points? on /)
  expect(await shownShare(tooltip(page))).toBe(1)
  await page.screenshot({ path: testInfo.outputPath('calendar-hover.png') })
  await page.mouse.move(0, 0)
  await expect(tooltip(page)).toBeHidden()
  await cell.focus()
  await expect(tooltip(page)).toHaveText(/ points? on /)

  // The legend runs from Less to More; each swatch is named with its exact range, which its tooltip shows.
  const legend = page.getByText('Less', { exact: true }).locator('..')
  await expect(legend.getByRole('img')).toHaveCount(5)
  await legend.getByRole('img', { name: '100–299 points a day' }).hover()
  await expect(tooltip(page)).toHaveText('100–299 points a day')
  await page.screenshot({ path: testInfo.outputPath('calendar-legend.png') })
  await expect(page.getByText('Points per day', { exact: true })).toHaveCount(0)

  // The dashboard's recent map uses the same tooltip and legend. A new learner sees Get started there until they
  // clear it over several days, which a test can't backdate, so the browser gets the cookie that remembers clearing it.
  await learner.context.addCookies([{ name: `home_cleared_${learner.id}`, value: '1', url: webv3 }])
  await page.goto('/')
  await hydrated(page)
  await linkTo(page, `/profile/${learner.id}/updates/1?date=${today}`).hover()
  await expect(tooltip(page)).toHaveText(/ points? on /)
  expect(await shownShare(tooltip(page))).toBe(1)
  await page.screenshot({ path: testInfo.outputPath('dashboard-hover.png') })
  await expect(page.getByText('Less', { exact: true }).locator('..').getByRole('img')).toHaveCount(5)
  await page.close()

  // Touch on a phone: a tap shows the tooltip inside the screen and a tap elsewhere hides it.
  const phone = await browser.newContext({ baseURL: webv3, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  await phone.addCookies(await learner.context.cookies())
  const touch = await phone.newPage()
  await touch.goto(profilePath(contest.id, learner.id))
  await hydrated(touch)
  await chartDay(touch, today).tap()
  await expect(tooltip(touch)).toContainText(dateLabel(today))
  expect(await shownShare(tooltip(touch))).toBe(1)
  await touch.screenshot({ path: testInfo.outputPath('bar-tap.png') })
  await touch.getByRole('heading', { level: 1 }).tap()
  await expect(tooltip(touch)).toBeHidden()
  await phone.close()
})
