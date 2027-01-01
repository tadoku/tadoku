import type { BrowserContext, Page, Route } from '@playwright/test'
import { openModeration, openReaderFromModeration, replaceJapaneseWithSpanish } from './admin-moderation-helpers'
import { createContest, register, submitLog } from './contest-profile'
import { accountId, admin, api, expect, hydrated, reader, test, webv3 } from './logging-fixtures'
import { apiJson, score } from './standings'
import { serverFunctionIds } from './server-function-ids'
import { sessionChange } from './session-change'

async function holdParticipants(page: Page, action: () => Promise<unknown>, query = '') {
  const ids = serverFunctionIds('src/lib/contest-moderation.ts', 'getParticipants')
  let hold: (route: Route) => void
  const pending = new Promise<Route>(resolve => { hold = resolve })
  await page.route(url => ids.some(id => url.pathname.endsWith(`/_serverFn/${id}`))
    && Boolean(url.searchParams.get('payload')?.includes(query)), route => hold(route), { times: 1 })
  await action()
  return pending
}

async function holdParticipantRefresh(page: Page) {
  const request = await holdParticipants(page, () => page.evaluate(() => window.dispatchEvent(new Event('visibilitychange'))))
  const response = await request.fetch()
  expect(response.status()).toBe(200)
  return { request, response }
}

test('opening a cached log checks the new session despite a pending participant refresh', async ({ adminContext, readerCookies }) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  const contest = await createContest(adminContext)
  await submitLog(adminContext, contest.id, 'Evening radio')
  const page = await adminContext.newPage()
  await openModeration(page, contest.id)
  const log = page.getByRole('link', { name: /Evening radio/ })
  await expect(log).toBeVisible()
  const change = sessionChange(page)
  const ids = serverFunctionIds('src/lib/contest-moderation.ts', 'getLogs')
  const logs = page.waitForEvent('requestfinished', r => ids.some(id => new URL(r.url()).pathname.endsWith(`/_serverFn/${id}`)))
  const { request, response } = await holdParticipantRefresh(page)
  await logs
  await change.switchTo(readerCookies)
  await log.press('Enter')
  await expect(page).toHaveURL(/[?&]log=/)
  await request.fulfill({ response })
  const denied = page.getByRole('heading', { name: 'Page not found' })
  const details = page.getByRole('complementary', { name: 'Log details' })
  await expect(denied.or(details)).toHaveText('Page not found')
  await expect(details).toHaveCount(0)
})

test('a delayed leaderboard refresh cannot reopen a denied workspace', async ({ adminContext, readerCookies }) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  const contest = await createContest(adminContext)
  await submitLog(adminContext, contest.id, 'Late radio')
  const page = await adminContext.newPage()
  await openModeration(page, contest.id)
  await page.getByRole('link', { name: /Late radio/ }).click()
  const original = page.getByRole('button', { name: 'View original' })
  await expect(original).toBeVisible()
  const change = sessionChange(page)
  const { request, response } = await holdParticipantRefresh(page)
  await change.switchTo(readerCookies)
  await original.click()
  const denied = page.getByRole('heading', { name: 'Page not found' })
  await expect(denied).toBeVisible()
  const restored = await page.evaluateHandle(() => {
    const seen: string[] = []
    new MutationObserver(() => {
      if (document.querySelector('[aria-label="Participants"]')) seen.push('participants')
    }).observe(document.body, { childList: true, subtree: true })
    return seen
  })
  const finished = page.waitForEvent('requestfinished', r => r === request.request())
  await request.fulfill({ response })
  await finished
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  expect(await restored.jsonValue()).toEqual([])
  await expect(denied).toBeVisible()
})

test('contest moderation follows the selected reader and closes on loss of flag access', async ({
  adminContext, readerContext, readerCookies,
}) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  const contest = await createContest(adminContext)
  const log = await submitLog(readerContext, contest.id, 'A chapter at the lake')
  await register(adminContext, contest.id)
  const page = await adminContext.newPage()
  await page.goto('/admin')
  await hydrated(page)
  await expect(page.getByRole('link', { name: 'Moderation' })).toHaveCount(0)
  expect((await page.goto('/admin/contests'))?.status()).toBe(404)
  expect((await page.goto('/contests/00000000-0000-4000-8000-000000000099/moderation'))?.status()).toBe(404)
  await openModeration(page, contest.id)
  await expect(page.getByRole('combobox', { name: 'Switch contest' })).toHaveCount(0)
  await expect(page.getByRole('navigation', { name: 'Admin sections' })).toHaveCount(0)
  const search = page.getByRole('searchbox', { name: 'Participant name' })
  const participants = page.getByRole('list', { name: 'Participants' })
  await expect(participants.getByRole('link')).toHaveCount(2)
  const entry = page.getByRole('link', { name: /A chapter at the lake/ })
  await expect(entry).toBeVisible()
  await search.fill(reader.name)
  const request = await holdParticipants(page, () => search.press('Enter'), reader.name)
  await expect(participants.getByRole('link')).toHaveCount(2)
  await expect(entry).toBeVisible()
  await request.continue()
  await expect(participants.getByRole('link')).toHaveCount(1)
  await participants.getByRole('link', { name: new RegExp(reader.name) }).press('Enter')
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
  const original = details.getByRole('button', { name: 'View original' })
  await expect(original).toBeVisible()
  const update = await readerContext.request.put(`${api}/immersion/logs/${log.id}`, {
    data: { description: 'The next chapter', duration_seconds: 720, tags: ['listening'] },
  })
  expect(update.status()).toBe(200)
  await original.press('Enter')
  const profile = page.getByRole('dialog', { name: 'Original profile log' })
  await expect(profile).toContainText('The next chapter')
  await expect(profile).toContainText('12 min')
  await expect(profile).toContainText('listening')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(profile).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(profile).toHaveCount(0)
  await expect(original).toBeFocused()
  await expect(details).toContainText('A chapter at the lake')
  await expect(details).not.toContainText('The next chapter')
  await page.getByRole('link', { name: 'Leaderboard', exact: true }).click()
  await search.fill('Nobody in this contest')
  await search.press('Enter')
  await expect(page.getByText('No matching participants', { exact: true }).filter({ visible: true })).toBeVisible()
  await search.fill('')
  await search.press('Enter')
  await participants.getByRole('link', { name: new RegExp(admin.name) }).click()
  await expect(page.getByText('No logs in this contest.')).toBeVisible()
  await expect(details).toHaveCount(0)

  // A retry can be the first request after a session change, without a navigation or focus event.
  await page.setViewportSize({ width: 1280, height: 900 })
  const ids = serverFunctionIds('src/lib/contest-moderation.ts', 'getLogs')
  const logsRead = (url: string) => ids.some(id => new URL(url).pathname.endsWith(`/_serverFn/${id}`))
  await page.route(url => logsRead(url.href), route => route.fulfill({ status: 500, body: 'outage' }), { times: 1 })
  await participants.getByRole('link', { name: new RegExp(reader.name) }).click()
  const retry = page.getByRole('button', { name: 'Try again' })
  await expect(retry).toBeVisible()
  const change = sessionChange(page)
  await change.switchTo(readerCookies)
  await retry.click()
  expect(change.checksBefore(logsRead)).toEqual([])
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
  await expect(participants).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Moderation' })).toHaveCount(0)
  const response = await page.goto(`/contests/${contest.id}/moderation`)
  expect(response?.status()).toBe(404)
})

test('an admin sees changed languages on the user and log forms without a reload', async ({ adminContext, readerContext }) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  const contest = await createContest(adminContext)
  const log = await submitLog(readerContext, contest.id, 'A listening break')
  const page = await adminContext.newPage()
  const { start, moderationStep } = await openReaderFromModeration(page, contest.id)
  const contests = page.getByRole('region', { name: 'Contests' })
  const row = contests.getByRole('row').filter({ hasText: contest.title })
  const first = contests.getByRole('table').getByRole('link').first()
  await expect(first).toBeVisible()
  while (!await row.count()) {
    const href = await first.getAttribute('href')
    await contests.getByRole('link', { name: 'Next page' }).click()
    await expect.poll(() => first.getAttribute('href')).not.toBe(href)
  }
  await expect(row).toContainText('Japanese')
  const userStep = await page.evaluate(() => history.length)
  await page.getByRole('navigation', { name: 'User sections' }).getByRole('link', { name: 'Logs', exact: true }).click()
  const entry = page.getByRole('list', { name: 'Log entries' }).getByRole('listitem').filter({
    has: page.locator(`a[href="/logs/${log.id}"]`),
  })
  await expect(entry).toContainText(`Submitted to ${contest.title}`)
  const logsStep = await page.evaluate(() => history.length)

  await entry.locator(`a[href="/logs/${log.id}"]`).click()
  await page.getByRole('link', { name: 'Manage contest submissions' }).click()
  const choice = page.getByRole('checkbox', { name: new RegExp(contest.title) })
  await expect(choice).toBeEnabled()
  const logStep = await page.evaluate(() => history.length)
  await page.evaluate(steps => history.go(steps), moderationStep - logStep)
  await replaceJapaneseWithSpanish(page)

  await page.evaluate(steps => history.go(steps), logsStep - moderationStep)
  await expect(entry).toBeVisible()
  await expect(entry).not.toContainText(contest.title)
  await page.evaluate(steps => history.go(steps), userStep - logsStep)
  await expect.soft(row).toContainText('Spanish')
  await page.evaluate(steps => history.go(steps), logStep - userStep)
  await expect(choice).toBeDisabled()
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(start)
})

test('a late Logs response cannot restore a withdrawn submission after a registration change', async ({ adminContext, readerContext }) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  const contest = await createContest(adminContext)
  const log = await submitLog(readerContext, contest.id, 'An evening walk')
  const page = await adminContext.newPage()
  const { start, moderationStep } = await openReaderFromModeration(page, contest.id)

  const ids = serverFunctionIds('src/lib/admin-users.ts', 'getUserLogs')
  let hold: (route: Route) => void
  const pending = new Promise<Route>(resolve => { hold = resolve })
  await page.route(url => ids.some(id => url.pathname.endsWith(`/_serverFn/${id}`)), route => hold(route), { times: 1 })
  await page.getByRole('navigation', { name: 'User sections' }).getByRole('link', { name: 'Logs', exact: true }).click()
  const request = await pending
  const response = await request.fetch()
  expect(await response.text()).toContain(contest.title)
  const logsStep = await page.evaluate(() => history.length)

  await page.evaluate(steps => history.go(steps), moderationStep - logsStep)
  await replaceJapaneseWithSpanish(page)
  await request.fulfill({ response })
  await page.evaluate(steps => history.go(steps), logsStep - moderationStep)
  const entry = page.getByRole('list', { name: 'Log entries' }).getByRole('listitem').filter({
    has: page.locator(`a[href="/logs/${log.id}"]`),
  })
  await expect(entry).toBeVisible()
  await expect(entry).not.toContainText(contest.title)
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(start)
})

test('reopening an original log after changing sessions discards the pending admin response', async ({ adminContext, readerCookies }) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  const contest = await createContest(adminContext)
  await submitLog(adminContext, contest.id, 'Morning radio')
  const page = await adminContext.newPage()
  await openModeration(page, contest.id)
  await page.getByRole('link', { name: /Morning radio/ }).click()
  const original = page.getByRole('button', { name: 'View original' })
  const ids = serverFunctionIds('src/lib/contest-moderation.ts', 'getOriginalLog')
  const isOriginal = (url: string) => ids.some(id => new URL(url).pathname.endsWith(`/_serverFn/${id}`))
  let hold: (route: Route) => void
  const pending = new Promise<Route>(resolve => { hold = resolve })
  await page.route(url => isOriginal(url.href), route => hold(route), { times: 1 })
  await original.click()
  const request = await pending
  const response = await request.fetch()
  expect(response.status()).toBe(200)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { includeHidden: true })).toHaveCount(0)

  const change = sessionChange(page)
  await change.switchTo(readerCookies)
  await original.click()
  await request.fulfill({ response })
  const stale = page.getByRole('dialog').getByText('Morning radio')
  const denied = page.getByRole('heading', { name: 'Page not found' })
  await expect(denied.or(stale)).toHaveText('Page not found')
  expect(change.checksBefore(isOriginal)).toEqual([])
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('contest audit shows registration changes and removals for the selected participant', async ({ adminContext, readerContext }) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  const contest = await createContest(adminContext)
  const reason = 'Duplicate entry from yesterday'
  const other = 'Wrong language'
  for (const [context, text] of [[readerContext, reason], [adminContext, other]] as const) {
    const log = await submitLog(context, contest.id, 'Private reading notes')
    const response = await adminContext.request.post(`${api}/immersion/contests/${contest.id}/moderation/detach/${log.id}`, {
      data: { reason: text },
    })
    expect(response.status()).toBe(200)
  }

  await submitLog(readerContext, contest.id, 'Private reading notes')
  async function changeRegistration(context: BrowserContext, languages: string[]) {
    const path = `/immersion/admin/contests/${contest.id}/moderation/participants/${await accountId(context)}/registration`
    const query = new URLSearchParams()
    for (const code of languages) query.append('language', code)
    const preview = await apiJson<{ revision: string; removed_score: number }>(adminContext.request, `${path}-preview?${query}`)
    const saved = await adminContext.request.put(`${api}${path}`, { data: { language_codes: languages, revision: preview.revision } })
    expect(saved.status()).toBe(204)
    return preview
  }
  const withdrawal = await changeRegistration(readerContext, ['spa'])
  await changeRegistration(adminContext, ['jpn', 'spa'])

  const page = await adminContext.newPage()
  await openModeration(page, contest.id)
  const sections = page.getByRole('navigation', { name: 'Contest sections' })
  const search = page.getByRole('searchbox', { name: 'Participant name' })
  await search.fill(admin.name)
  await search.press('Enter')
  const participants = page.getByRole('list', { name: 'Participants' })
  await expect(participants.getByRole('link')).toHaveCount(1)
  await participants.getByRole('link', { name: new RegExp(admin.name) }).click()
  await expect(page).toHaveURL(url => url.searchParams.has('participant'))
  const leaderboard = page.url()
  const audit = sections.getByRole('link', { name: 'Audit log' })
  await expect(audit).toHaveAttribute('href', /participant=/)
  await audit.press('Enter')
  const events = page.getByRole('list', { name: 'Contest audit events' })
  await expect(events.getByRole('link')).toHaveCount(4)
  await events.getByRole('link', { name: `${reader.name} · Log removed` }).press('Enter')
  await expect(page).toHaveURL(url => url.searchParams.has('event'))
  await page.reload()
  const details = page.getByRole('region', { name: 'Audit details' })
  await expect(details).toContainText(reason)
  await expect(details).toContainText(admin.name)
  await expect(details).not.toContainText(other)
  await expect(page.getByText('Private reading notes')).toHaveCount(0)

  await events.getByRole('link', { name: `${reader.name} · Registration updated` }).press('Enter')
  await expect(details.getByRole('heading', { name: 'Registration updated' })).toBeVisible()
  await expect(details).toContainText('Japanese → Spanish')
  await expect(details).toContainText(`1 log withdrawn · ${score.format(withdrawal.removed_score)} points`)
  await expect(details).not.toContainText(reason)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(details).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.getByRole('link', { name: 'Participant history' }).click()
  const history = page.getByRole('list', { name: 'Participant audit events' })
  await expect(history).toContainText(reason)
  await expect(history).toContainText('Japanese → Spanish')
  await expect(history).not.toContainText(other)
  await page.getByRole('link', { name: 'Contest audit log' }).click()
  await page.getByRole('button', { name: 'Open menu', exact: true }).click()
  await sections.getByRole('link', { name: 'Leaderboard' }).click()
  await expect(page).toHaveURL(leaderboard)
  await expect(page.getByRole('heading', { name: admin.name, exact: true })).toBeVisible()
  const tabs = page.getByRole('navigation', { name: 'Participant' })
  await tabs.getByRole('link', { name: 'Audit log' }).click()
  await expect(history).toContainText(other)
  await expect(history).toContainText('Japanese → Japanese, Spanish')
  await expect(history).not.toContainText('withdrawn')
  await expect(history).not.toContainText(reason)
  await tabs.getByRole('link', { name: 'Logs' }).click()
  await expect(page.getByText('No logs in this contest.')).toBeVisible()
  await expect(history).toHaveCount(0)
})
