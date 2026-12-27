import { runningTotalStrokes, tooltipSwatch } from '../../../packages/paper-ui/tests/paint'
import { contrast } from './contrast'
import { api, expect, hydrated, test } from './logging-fixtures'

test('activity bars, tooltip swatches and the running total stay distinct in both themes', async ({ returningLearner }, testInfo) => {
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
  const chart = page.getByRole('group', { name: /Points per month/ })
  const month = chart.getByRole('img').filter({ has: bar(2) }).filter({ has: bar(3) }).last()
  await expect(month).toHaveAccessibleName(/Listening/)
  await expect(month).toHaveAccessibleName(/Writing/)
  const fill = (series: number) => month.locator(bar(series)).evaluate(part => getComputedStyle(part).fill)
  // The nearest painted background behind the bars.
  const surface = () => month.evaluate(mark => {
    for (let element: Element | null = mark; element; element = element.parentElement) {
      const color = getComputedStyle(element).backgroundColor
      if (color !== 'transparent' && !color.endsWith(', 0)')) return color
    }
    return ''
  })

  let lightWriting: string | undefined
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    // The page follows the system's scheme a moment later; until then the bars still have the other theme's colours.
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    const [listening, writing, behind] = [await fill(2), await fill(3), await surface()]
    // Someone who can't tell teal from rose still sees two parts: 1.7:1, where the same step of both hues gives 1.0.
    expect(contrast(listening, writing), `${colorScheme}: ${listening} and ${writing}`).toBeGreaterThan(1.7)
    // Neither part may fade into the chart to get there, as one theme's colour would in the other.
    for (const part of [listening, writing]) expect(contrast(part, behind), `${colorScheme}: ${part} on ${behind}`).toBeGreaterThan(3)
    if (colorScheme === 'light') lightWriting = writing
    else expect(writing).not.toBe(lightWriting)

    await month.hover()
    const tooltip = page.getByRole('tooltip')
    await expect(tooltip).toContainText('Writing')
    const background = await tooltip.evaluate(box => getComputedStyle(box).backgroundColor)
    const items = await tooltip.getByRole('listitem').all()
    const swatches = await Promise.all(items.map(item => item.evaluate(tooltipSwatch)))
    expect(swatches.map(item => item.fill)).toEqual(expect.arrayContaining([listening, writing]))
    for (const { fill, edge } of swatches) {
      expect(contrast(edge, background), `${colorScheme}: ${fill} swatch on ${background}`).toBeGreaterThanOrEqual(3)
      expect(contrast(edge, fill)).toBeGreaterThanOrEqual(3)
    }

    const strokes = await chart.evaluate(runningTotalStrokes)
    expect(strokes).toHaveLength(2)
    const [halo, line] = strokes
    expect(halo.path).toBe(line.path)
    expect(halo.width).toBeGreaterThan(line.width)
    expect(contrast(line.color, halo.color)).toBeGreaterThanOrEqual(3)
    for (const part of [listening, writing]) expect(contrast(halo.color, part)).toBeGreaterThanOrEqual(3)
    await page.screenshot({ path: testInfo.outputPath(`chart-${colorScheme}.png`) })
  }
})
