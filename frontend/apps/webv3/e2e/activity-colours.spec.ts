import { api, expect, hydrated, test } from './logging-fixtures'

/** The WCAG contrast ratio of two colours as the browser resolved them, such as `rgb(75, 102, 98)`. */
function contrast(first: string, second: string) {
  const [lighter, darker] = [first, second].map(color => {
    const [red, green, blue] = color.match(/[\d.]+/g)!.slice(0, 3).map(channel => {
      const value = Number(channel) / 255
      return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue
  }).sort((left, right) => right - left)
  return (lighter + 0.05) / (darker + 0.05)
}

test('Listening and Writing differ in lightness where their bars touch, in both themes', async ({ returningLearner }, testInfo) => {
  const { context, id } = returningLearner
  for (const activity_id of [2, 3]) {
    const response = await context.request.post(`${api}/immersion/logs`, {
      data: { language_code: 'jpn', activity_id, duration_seconds: 600, tags: [], registration_ids: [] },
    })
    expect(response.status()).toBe(200)
  }
  const page = await context.newPage()
  await page.goto(`/profile/${id}/statistics/all`)
  await hydrated(page)
  // The month that holds today's two logs is the last one drawn.
  const bar = (series: number) => page.locator(`rect[data-series="${series}"]`)
  const month = page.getByRole('group', { name: /Points per month/ }).getByRole('img').filter({ has: bar(2) }).filter({ has: bar(3) }).last()
  await expect(month).toHaveAccessibleName(/Listening/)
  await expect(month).toHaveAccessibleName(/Writing/)
  const fill = (series: number) => month.locator(bar(series)).evaluate(part => getComputedStyle(part).fill)

  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    // Someone who can't tell teal from rose still sees two parts: 1.7:1, where the same step of both hues gives 1.0.
    await expect.poll(async () => contrast(await fill(2), await fill(3))).toBeGreaterThan(1.7)
    await month.scrollIntoViewIfNeeded()
    await page.screenshot({ path: testInfo.outputPath(`chart-${colorScheme}.png`) })
  }
})
