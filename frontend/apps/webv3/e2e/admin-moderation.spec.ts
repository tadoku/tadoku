import { createContest, register, submitLog } from './contest-profile'
import { admin, api, expect, hydrated, reader, test, webv3 } from './logging-fixtures'
import { apiJson } from './standings'
import { sessionChange } from './session-change'

test('contest moderation follows the selected reader and closes on loss of admin access', async ({
  adminContext, readerContext, readerCookies,
}) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  const contest = await createContest(adminContext)
  const log = await submitLog(readerContext, contest.id, 'A chapter at the lake')
  await register(adminContext, contest.id)
  const page = await adminContext.newPage()
  await page.goto('/admin')
  await hydrated(page)
  await page.getByRole('navigation', { name: 'Admin sections' }).getByRole('link', { name: 'Moderation' }).click()
  await page.getByRole('combobox', { name: 'Contest type' }).selectOption('community')
  const picker = page.getByRole('combobox', { name: 'Switch contest' })
  // Other journeys also create contests that start today.
  for (let index = 0; ; index++) {
    const list = await apiJson<{ contests: { id: string }[]; next_page_token: string }>(adminContext.request,
      `/immersion/admin/contests?official=false&page_size=20&page=${index}`)
    if (list.contests.some(item => item.id === contest.id)) break
    expect(list.next_page_token).not.toBe('')
    await page.getByRole('navigation', { name: 'Contest pages' }).getByRole('link', { name: 'Next page' }).click()
    await expect(page).toHaveURL(url => url.searchParams.get('contests') === String(index + 2))
  }
  await picker.selectOption(contest.id)
  const search = page.getByRole('searchbox', { name: 'Participant name' })
  await search.fill(reader.name)
  await search.press('Enter')
  const participants = page.getByRole('list', { name: 'Participants' })
  await expect(participants.getByRole('link')).toHaveCount(1)
  await participants.getByRole('link', { name: new RegExp(reader.name) }).press('Enter')
  const entry = page.getByRole('link', { name: /A chapter at the lake/ })
  await entry.press('Enter')
  const details = page.getByRole('complementary', { name: 'Log details' })
  await expect(details).toContainText(log.language.name)
  await expect(details).toContainText('10 min')
  await page.keyboard.press('Escape')
  await expect(details).toHaveCount(0)
  await expect(entry).toBeFocused()
  await entry.press('Enter')
  await expect(details).toBeVisible()
  await page.reload()
  await expect(details).toContainText(log.activity.name)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(details).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.getByRole('link', { name: 'Leaderboard', exact: true }).click()
  await search.fill('Nobody in this contest')
  await search.press('Enter')
  await expect(page.getByText('No matching participants', { exact: true }).filter({ visible: true })).toBeVisible()
  await search.fill('')
  await search.press('Enter')
  await participants.getByRole('link', { name: new RegExp(admin.name) }).click()
  await expect(page.getByText('No logs in this contest.')).toBeVisible()
  await expect(details).toHaveCount(0)

  const change = sessionChange(page)
  await change.switchTo(readerCookies)
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
  await expect(participants).toHaveCount(0)
  const response = await page.goto('/admin/contests')
  expect(response?.status()).toBe(404)
})
