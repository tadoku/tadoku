import { api, expect, hydrated, test } from './logging-fixtures'

test('only a link to this exact address is the current page', async ({ returningLearner }, testInfo) => {
  const { context, id } = returningLearner
  const response = await context.request.post(`${api}/immersion/logs`, {
    data: { language_code: 'jpn', activity_id: 2, duration_seconds: 600, tags: [], registration_ids: [] },
  })
  expect(response.status()).toBe(200)
  const log = await response.json() as { id: string }
  const page = await context.newPage()
  const link = (name: string) => page.getByRole('main').getByRole('link', { name, exact: true })

  // Each of these leads to the address above the page, or to this page without its query.
  for (const [path, name, shot] of [
    [`/logs/${log.id}/edit`, 'Cancel', 'edit'],
    [`/logs/${log.id}/contests`, 'Cancel', 'contest-step'],
    [`/profile/${id}/updates/1?date=2000-01-01`, 'Show all activity', 'profile-day'],
    [`/profile/${id}/statistics/all?tag=no-such-tag`, 'Clear filters', 'profile-filtered'],
  ]) {
    await page.goto(path)
    await hydrated(page)
    await expect(link(name)).toBeVisible()
    await expect(link(name)).not.toHaveAttribute('aria-current')
    await page.screenshot({ path: testInfo.outputPath(`${shot}.png`) })
  }
  // The tab of the page itself still is.
  await expect(link('Overview')).toHaveAttribute('aria-current', 'page')
})
