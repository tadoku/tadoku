import { api, expect, reader, test, webv3 } from './logging-fixtures'

test('profile and log avatars show whole initials or the first emoji', async ({ page, learner }) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  const account = new URL(webv3!)
  account.hostname = account.hostname.replace(/(^|\.)next\./, '$1account.')
  const created = await learner.context.request.post(`${api}/immersion/logs`, {
    data: { language_code: 'jpn', activity_id: 1, unit_key: 'pages', amount: 12, description: 'emoji initials', tags: [] },
  })
  expect(created.ok(), `save answered ${created.status()}`).toBe(true)
  const { id } = await created.json() as { id: string }

  const main = page.getByRole('main')
  for (const { name, profile, log } of [
    { name: '🦊 Fox', profile: 'FO', log: 'F' },
    { name: '김민'.normalize('NFD'), profile: '김민', log: '김' },
    { name: '👨‍👩‍👧🌻', profile: '👨‍👩‍👧', log: '👨‍👩‍👧' },
    { name: '🇯🇵🌻', profile: '🇯🇵', log: '🇯🇵' },
  ]) {
    const renamed = await learner.context.request.patch(`${api}/identity/settings/profile`, {
      headers: { Origin: account.origin },
      data: { display_name: name },
    })
    expect(renamed.ok(), `rename answered ${renamed.status()}`).toBe(true)

    await page.goto(`/profile/${learner.id}/statistics`)
    await expect(main.getByRole('heading', { level: 1 })).toHaveText(name)
    await expect(main.locator('header').getByText(profile, { exact: true })).toBeVisible()

    await page.goto(`/logs/${id}`)
    await expect(main.getByText('Logged by').getByText(`${log}${name}`, { exact: true })).toBeVisible()
  }
})
