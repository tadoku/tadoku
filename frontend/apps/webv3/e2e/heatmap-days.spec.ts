import { api, expect, hydrated, test, webv3 } from './logging-fixtures'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

for (const map of ['recent', 'annual']) {
  test(`a tap on the ${map} map opens full-size day links before navigating`, async ({ page, learner }, testInfo) => {
    const log = await learner.context.request.post(`${api}/immersion/logs`, {
      data: { language_code: 'jpn', activity_id: 1, unit_key: 'pages', amount: 12, tags: [] },
    })
    expect(log.ok()).toBe(true)
    const { created_at } = await log.json() as { created_at: string }
    const href = `/profile/${learner.id}/updates/1?date=${created_at.slice(0, 10)}`
    await page.context().addCookies(await learner.context.cookies())
    // A new account cannot backdate logs to clear the home checklist.
    await page.context().addCookies([{ name: `home_cleared_${learner.id}`, value: '1', url: webv3 }])
    await page.goto(map === 'recent' ? '/' : `/profile/${learner.id}/statistics`)
    await hydrated(page)
    const chart = page.getByRole('group', { name: /^Daily activity for / })
    const cell = chart.getByRole('link')
    await expect(cell).toHaveAttribute('href', href)
    await chart.evaluate(element => element.scrollIntoView({ block: 'center', inline: 'nearest' }))
    await page.screenshot({ path: testInfo.outputPath('map.png') })
    await cell.tap()
    const drawer = page.getByRole('dialog', { name: 'Activity by day' })
    await expect(drawer).toBeVisible()
    const day = drawer.getByRole('link')
    await expect(day).toHaveAttribute('href', href)
    const box = await day.boundingBox()
    expect(box?.height).toBeGreaterThanOrEqual(44)
    expect(box?.width).toBeGreaterThanOrEqual(44)
    await page.screenshot({ path: testInfo.outputPath('days.png'), animations: 'disabled' })
    await drawer.getByRole('button', { name: 'Close' }).tap()
    await expect(drawer).toBeHidden()
    await chart.tap()
    await day.tap()
    await expect(page).toHaveURL(href)
  })
}
