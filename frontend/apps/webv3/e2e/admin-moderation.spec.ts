import { join } from 'node:path'
import type { BrowserContext, Page, Route } from '@playwright/test'
import { localAdmin } from './admin-language-helpers'
import { createContest, createLog, fitsViewport, register, submitLog } from './contest-profile'
import { faultyWebv3 } from './fault-server'
import { accountId, admin, api, expect, hydrated, reader, test, webv3 } from './logging-fixtures'
import { apiJson, score } from './standings'
import { serverFunctionIds } from './server-function-ids'
import { sessionChange } from './session-change'

async function openContests(page: Page, context: BrowserContext, contestId: string) {
  await page.goto('/admin')
  await hydrated(page)
  return openModeration(page, context, contestId)
}

async function openModeration(page: Page, context: BrowserContext, contestId: string) {
  await page.getByRole('navigation', { name: 'Admin sections' }).getByRole('link', { name: 'Moderation' }).click()
  await page.getByRole('combobox', { name: 'Contest type' }).selectOption('community')
  await expect(page).toHaveURL(url => url.searchParams.get('type') === 'community')
  const picker = page.getByRole('combobox', { name: 'Switch contest' })
  // Other journeys also create contests that start today.
  for (let index = 0; ; index++) {
    const list = await apiJson<{ contests: { id: string }[]; next_page_token: string }>(context.request,
      `/immersion/admin/contests?official=false&page_size=20&page=${index}`)
    if (list.contests.some(item => item.id === contestId)) break
    expect(list.next_page_token).not.toBe('')
    await page.getByRole('navigation', { name: 'Contest pages' }).getByRole('link', { name: 'Next page' }).click()
    await expect(page).toHaveURL(url => url.searchParams.get('contests') === String(index + 2))
  }
  return picker
}

test('contest moderation follows the selected reader and closes on loss of admin access', async ({
  adminContext, readerContext, readerCookies,
}) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  const contest = await createContest(adminContext)
  const log = await submitLog(readerContext, contest.id, 'A chapter at the lake')
  await register(adminContext, contest.id)
  const page = await adminContext.newPage()
  const picker = await openContests(page, adminContext, contest.id)
  const bookmark = new URL(page.url())
  bookmark.searchParams.set('contest', '00000000-0000-4000-8000-000000000099')
  await page.goto(bookmark.href)
  await expect(page.getByText('Contest not on this page')).toBeVisible()
  await expect(picker).toHaveValue('')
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
  const ids = serverFunctionIds('src/lib/admin-moderation.ts', 'getLogs')
  const logsRead = (url: string) => ids.some(id => new URL(url).pathname.endsWith(`/_serverFn/${id}`))
  await page.route(url => logsRead(url.href), route => route.fulfill({ status: 500, body: 'outage' }), { times: 1 })
  await participants.getByRole('link', { name: new RegExp(reader.name) }).click()
  const retry = page.getByRole('button', { name: 'Try again' })
  await expect(retry).toBeVisible()
  const change = sessionChange(page)
  await change.switchTo(readerCookies)
  const denied = page.waitForResponse(response => logsRead(response.url()))
  await retry.click()
  expect((await denied).status()).toBe(403)
  expect(change.checksBefore(logsRead)).toEqual([])
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
  await expect(participants).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Moderation' })).toHaveCount(0)
  const response = await page.goto('/admin/contests')
  expect(response?.status()).toBe(404)
})

test('an admin sees changed languages on the user and log forms without a reload', async ({ adminContext, readerContext }) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  const contest = await createContest(adminContext)
  const log = await submitLog(readerContext, contest.id, 'A listening break')
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1920, height: 1000 })
  await page.goto(`/logs/${log.id}/contests`)
  await hydrated(page)
  const choice = page.getByRole('checkbox', { name: new RegExp(contest.title) })
  await expect(choice).toBeEnabled()
  const logStep = await page.evaluate(() => history.length)
  const start = await page.evaluate(() => performance.timeOrigin)

  await page.getByRole('button', { name: admin.name, exact: true }).click()
  await page.getByRole('menuitem', { name: 'Admin', exact: true }).click()
  await page.getByRole('navigation', { name: 'Admin sections' }).getByRole('link', { name: 'Users' }).click()
  const search = page.getByRole('searchbox', { name: 'Name or email' })
  await search.fill(reader.name)
  await search.press('Enter')
  await page.getByRole('list', { name: /Users matching/ }).getByRole('link', { name: new RegExp(reader.name) }).click()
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

  const picker = await openModeration(page, adminContext, contest.id)
  await picker.selectOption(contest.id)
  await expect(page.getByRole('heading', { name: reader.name, exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Update registration' }).click()
  await page.getByRole('combobox', { name: 'Languages' }).fill('Spanish')
  await page.getByRole('option', { name: 'Spanish', exact: true }).click()
  await page.getByRole('button', { name: 'Remove Japanese' }).click()
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText(/0 logs · Spanish/)).toBeVisible()

  await page.evaluate(step => history.go(step - history.length), userStep)
  await expect.soft(row).toContainText('Spanish')
  await page.evaluate(steps => history.go(steps), logStep - userStep)
  await expect(choice).toBeDisabled()
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(start)
})

test('reopening an original log after changing sessions discards the pending admin response', async ({ adminContext, readerCookies }) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  const contest = await createContest(adminContext)
  await submitLog(adminContext, contest.id, 'Morning radio')
  const page = await adminContext.newPage()
  const picker = await openContests(page, adminContext, contest.id)
  await picker.selectOption(contest.id)
  await page.getByRole('link', { name: /Morning radio/ }).click()
  const original = page.getByRole('button', { name: 'View original' })
  const ids = serverFunctionIds('src/lib/admin-moderation.ts', 'getOriginalLog')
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
  const picker = await openContests(page, adminContext, contest.id)
  await picker.selectOption(contest.id)
  const sections = page.getByRole('navigation', { name: 'Contest sections' })
  const search = page.getByRole('searchbox', { name: 'Participant name' })
  await search.fill(admin.name)
  await search.press('Enter')
  const participants = page.getByRole('list', { name: 'Participants' })
  await expect(participants.getByRole('link')).toHaveCount(1)
  await participants.getByRole('link', { name: new RegExp(admin.name) }).click()
  await expect(page).toHaveURL(url => url.searchParams.has('participant'))
  const leaderboard = page.url()
  await sections.getByRole('link', { name: 'Audit log' }).press('Enter')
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

test('a blocked registration save ends editing without prompting another review', async ({ adminContext, readerContext }, testInfo) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  test.setTimeout(240_000)
  const contest = await createContest(adminContext)
  await register(readerContext, contest.id)
  const server = await faultyWebv3(join(testInfo.project.testDir, '..'), api!, { TADOKU_WEB_URL: 'http://localhost' })
  try {
    const { page } = await localAdmin(server, adminContext, '/admin')
    const picker = await openModeration(page, adminContext, contest.id)
    await picker.selectOption(contest.id)
    await page.getByRole('list', { name: 'Participants' }).getByRole('link', { name: new RegExp(reader.name) }).click()
    await page.getByRole('button', { name: 'Update registration' }).click()
    const languages = page.getByRole('combobox', { name: 'Languages' })
    await languages.fill('Spanish')
    await page.getByRole('option', { name: 'Spanish', exact: true }).click()
    const save = page.getByRole('button', { name: 'Save changes' })
    await expect(save).toHaveAccessibleDescription('No logs will be withdrawn.')

    // Return the lock refusal on save without filing a deletion for the reader.
    server.faults.push({
      path: new RegExp(`^/immersion/admin/contests/${contest.id}/moderation/participants/${await accountId(readerContext)}/registration$`),
      kind: 'json', status: 409, body: { error: 'account_deletion_in_progress' },
    })
    await save.click()
    await expect(page.getByRole('alert')).toHaveText('This registration can’t be changed. Nothing was saved.')
    await expect(save).toBeDisabled()
    await expect(languages).toBeDisabled()
    await expect(page.getByText('No logs will be withdrawn.')).toHaveCount(0)
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByText(/0 logs · Japanese$/)).toBeVisible()
  } finally {
    await server.close()
  }
})

test('an admin reviews a changed withdrawal before updating a registration', async ({ adminContext, readerContext, readerCookies }) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  const contest = await createContest(adminContext)
  const registration = await register(readerContext, contest.id)
  const listening = { language: 'jpn', activity: 2 as const, minutes: 10, tags: [] }
  const log = await createLog(readerContext, registration, listening, 'First chapter')
  const page = await adminContext.newPage()
  const picker = await openContests(page, adminContext, contest.id)
  await picker.selectOption(contest.id)
  await page.getByRole('list', { name: 'Participants' }).getByRole('link', { name: new RegExp(reader.name) }).press('Enter')
  const edit = page.getByRole('button', { name: 'Update registration' })
  await edit.click()
  const save = page.getByRole('button', { name: 'Save changes' })
  await expect(save).toBeDisabled()
  await page.getByRole('combobox', { name: 'Languages' }).fill('Spanish')
  await page.getByRole('option', { name: 'Spanish', exact: true }).click()
  await expect(page.getByText('No logs will be withdrawn.')).toBeVisible()
  await page.getByRole('button', { name: 'Remove Japanese' }).click()
  await expect(save).toHaveAccessibleDescription(`1 log worth ${score.format(log.score)} points will be withdrawn from this contest.`)

  await createLog(readerContext, registration, listening, 'Next chapter')
  const preview = await apiJson<{ removed_score: number }>(adminContext.request,
    `/immersion/admin/contests/${contest.id}/moderation/participants/${await accountId(readerContext)}/registration-preview?language=spa`)
  await save.click()
  await expect(page.getByText('Nothing saved. Review the latest impact.')).toBeVisible()
  await expect(save).toHaveAccessibleDescription(`2 logs worth ${score.format(preview.removed_score)} points will be withdrawn from this contest.`)
  await expect(page.getByRole('list', { name: 'Participants' })).toContainText('2 logs')
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await fitsViewport(page)).toBe(true)
  await save.click()
  await expect(page.getByText('No logs in this contest.')).toBeVisible()
  await expect(page.getByText(/0 logs · Spanish/)).toBeVisible()
  await page.getByRole('navigation', { name: 'Participant' }).getByRole('link', { name: 'Audit log' }).click()
  const history = page.getByRole('list', { name: 'Participant audit events' })
  await expect(history.getByRole('heading', { name: 'Registration updated' })).toHaveCount(1)
  await expect(history).toContainText('Japanese → Spanish')
  await page.reload()
  await expect(history).toContainText('2 logs withdrawn')
  await edit.click()
  await expect(page.getByRole('button', { name: 'Remove Spanish' })).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(history).toBeVisible()

  await edit.click()
  await page.getByRole('combobox', { name: 'Languages' }).fill('Japanese')
  await page.getByRole('option', { name: 'Japanese', exact: true }).click()
  await expect(save).toBeEnabled()
  await sessionChange(page).switchTo(readerCookies)
  await save.click()
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
  await expect(save).toHaveCount(0)
})
