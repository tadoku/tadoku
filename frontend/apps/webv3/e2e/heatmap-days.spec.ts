import { join } from 'node:path'
import { faultyWebv3 } from './fault-server'
import { api, expect, hydrated, test, webv3 } from './logging-fixtures'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

for (const map of ['recent', 'annual']) {
  test(`a tap on the ${map} map opens full-size day links before navigating`, async ({ page, learner }, testInfo) => {
    const log = await learner.context.request.post(`${api}/immersion/logs`, {
      data: { language_code: 'jpn', activity_id: 1, unit_key: 'pages', amount: 12, tags: [] },
    })
    expect(log.ok()).toBe(true)
    const { created_at } = await log.json() as { created_at: string }
    const dayDate = created_at.slice(0, 10)
    const href = `/profile/${learner.id}/updates/1?date=${dayDate}`
    await page.context().addCookies(await learner.context.cookies())
    // A new account cannot backdate logs to clear the home checklist.
    await page.context().addCookies([{ name: `home_cleared_${learner.id}`, value: '1', url: webv3 }])
    const startPath = map === 'recent' ? '/' : `/profile/${learner.id}/statistics`
    await page.goto(startPath)
    await hydrated(page)
    const chart = page.getByRole('group', { name: /^Daily activity for / })
    const cell = chart.getByRole('link')
    await expect(cell).toHaveAttribute('href', href)
    await chart.evaluate(element => element.scrollIntoView({ block: 'center', inline: 'nearest' }))
    await page.screenshot({ path: testInfo.outputPath('map.png') })
    await cell.tap()
    const drawer = page.getByRole('dialog', { name: 'Activity by day' })
    await expect(drawer).toBeVisible()
    await expect(page).toHaveURL(url => url.searchParams.get('days') === dayDate)
    const day = drawer.getByRole('link')
    await expect(day).toHaveAttribute('href', href)
    const box = await day.boundingBox()
    expect(box?.height).toBeGreaterThanOrEqual(44)
    expect(box?.width).toBeGreaterThanOrEqual(44)
    await page.screenshot({ path: testInfo.outputPath('days.png'), animations: 'disabled' })
    await page.goBack()
    await expect(drawer).toBeHidden()
    await expect(page).toHaveURL(url => !url.searchParams.has('days'))
    await page.goForward()
    await expect(drawer).toBeVisible()
    await expect(page).toHaveURL(url => url.searchParams.get('days') === dayDate)
    await page.reload()
    await hydrated(page)
    await expect(drawer).toBeVisible()
    await expect(drawer.getByRole('link')).toHaveAttribute('href', href)
    await drawer.getByRole('button', { name: 'Close' }).tap()
    await expect(drawer).toBeHidden()
    await expect(page).toHaveURL(url => !url.searchParams.has('days'))
    await chart.tap()
    await expect(drawer).toBeVisible()
    await day.tap()
    await expect(page).toHaveURL(href)
  })
}

test('changing accounts on home drops the previous learner’s activity drawer', async ({ page, learner, newcomer }) => {
  const log = await learner.context.request.post(`${api}/immersion/logs`, {
    data: { language_code: 'jpn', activity_id: 1, unit_key: 'pages', amount: 12, tags: [] },
  })
  expect(log.ok()).toBe(true)
  const { created_at } = await log.json() as { created_at: string }
  const dayDate = created_at.slice(0, 10)
  await page.context().addCookies(await learner.context.cookies())
  await page.context().addCookies([{ name: `home_cleared_${learner.id}`, value: '1', url: webv3 }])
  await page.clock.install()
  await page.goto(`/?days=${dayDate}`)
  await hydrated(page)
  const drawer = page.getByRole('dialog', { name: 'Activity by day' })
  await expect(drawer.getByRole('link')).toHaveAttribute('href', `/profile/${learner.id}/updates/1?date=${dayDate}`)

  await page.context().clearCookies({ name: /^tadoku_session/ })
  await page.context().addCookies(await newcomer.context.cookies())
  await page.clock.fastForward(31_000)
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await expect(page.getByRole('link', { name: 'Your profile' })).toHaveAttribute('href', `/profile/${newcomer.id}/statistics`, { timeout: 15_000 })
  await expect(drawer).toBeHidden()
  await expect(page.getByRole('group', { name: /^Daily activity for / })).toHaveCount(0)
})

test('a tap between weeks opens near the gap and refreshing keeps the scrolled day in place', async ({ page, newcomer }, testInfo) => {
  test.setTimeout(150_000)
  // New accounts cannot backdate logs. Leave May 6 through June 1 empty.
  const scores = Array.from({ length: 365 }, (_, i) => ({
    date: new Date(Date.UTC(2025, 0, i + 1)).toISOString().slice(0, 10), score: 1,
  })).filter(day => day.date <= '2025-05-05' || day.date >= '2025-06-02')
  const server = await faultyWebv3(join(testInfo.project.testDir, '..'), api!)
  try {
    const user = `^/immersion/users/${newcomer.id}`
    server.faults.push(
      { path: new RegExp(`${user}/profile$`), kind: 'json', body: {
        id: newcomer.id, display_name: newcomer.name, created_at: '2025-01-01T00:00:00Z',
      } },
      { path: new RegExp(`${user}/activity/2025$`), kind: 'json', body: { total_updates: scores.length, scores } },
      { path: new RegExp(`${user}/summary`), kind: 'json', body: {
        log_count: scores.length, active_days: scores.length, score: scores.length, best_day: scores[0], days: scores,
        activities: [], languages: [], tags: [], months: [], years: [],
      } },
    )
    const url = `${server.url}/profile/${newcomer.id}/statistics/2025`
    await fetch(url) // Compile the profile outside the first render's API deadline.
    await page.clock.install()
    await page.goto(url)
    await hydrated(page)
    const cell = (date: string) => page.locator(`[data-date="2025-${date}"]`)
    await cell('05-12').evaluate(node => node.scrollIntoView({ block: 'center', inline: 'center' }))
    const { x, y, target } = await cell('05-12').or(cell('05-19')).evaluateAll(([first, second]) => {
      const left = first.getBoundingClientRect()
      const right = second.getBoundingClientRect()
      const x = Math.round((left.right + right.left) / 2)
      const y = Math.round(left.top + left.height / 2)
      return { x, y, target: document.elementFromPoint(x, y)?.localName }
    })
    expect(target).toBe('svg')
    await page.touchscreen.tap(x, y)
    const drawer = page.getByRole('dialog', { name: 'Activity by day' })
    await expect(drawer.getByRole('link', { name: /May 5, 2025/ })).toBeInViewport({ ratio: 1 })
    await page.screenshot({ path: testInfo.outputPath('may.png'), animations: 'disabled' })

    const february = drawer.getByRole('link', { name: /Feb 12, 2025/ })
    await february.evaluate(node => node.scrollIntoView({ block: 'center' }))
    await expect(february).toBeInViewport({ ratio: 1 })
    const top = await february.evaluate(node => node.getBoundingClientRect().top)
    // Return to the tab with stale statistics and wait for the new score to reach the chart.
    scores[0].score = 2
    await page.clock.fastForward(31_000)
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
    await expect(cell('01-01')).toHaveAttribute('data-value', '2')
    await expect(february).toBeInViewport({ ratio: 1 })
    expect(await february.evaluate(node => node.getBoundingClientRect().top)).toBe(top)
    await page.screenshot({ path: testInfo.outputPath('february.png') })
  } finally {
    await server.close()
  }
})
