import { api, expect, reader, test, webv3 } from './logging-fixtures'

test('the initials of a name that starts with an emoji are its letters', async ({ page, learner }) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  const account = new URL(webv3!)
  account.hostname = account.hostname.replace(/(^|\.)next\./, '$1account.')
  const renamed = await learner.context.request.patch(`${api}/identity/settings/profile`, {
    headers: { Origin: account.origin },
    data: { display_name: '🦊 Fox' },
  })
  expect(renamed.ok(), `rename answered ${renamed.status()}`).toBe(true)
  const created = await learner.context.request.post(`${api}/immersion/logs`, {
    data: { language_code: 'jpn', activity_id: 1, unit_key: 'pages', amount: 12, description: 'emoji initials', tags: [] },
  })
  expect(created.ok(), `save answered ${created.status()}`).toBe(true)
  const { id } = await created.json() as { id: string }

  await page.goto(`/profile/${learner.id}/statistics`)
  const main = page.getByRole('main')
  await expect(main.getByRole('heading', { level: 1 })).toHaveText('🦊 Fox')
  await expect(main.locator('header').getByText('FO', { exact: true })).toBeVisible()

  await page.goto(`/logs/${id}`)
  await expect(main.getByText(/Logged by F🦊 Fox$/)).toBeVisible()
})
