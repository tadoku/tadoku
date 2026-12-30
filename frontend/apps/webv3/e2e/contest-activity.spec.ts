import { randomUUID } from 'node:crypto'
import type { APIRequestContext, BrowserContext, Page } from '@playwright/test'
import { watchToast } from './contest-announcement'
import { activityChart, contestLogs, createContest, createLog, expectSummary, fitsViewport, profilePath, profileSummary, register, submitLog, type Contest, type Logs, type NewLog, day } from './contest-profile'
import { accountId, activityEntries, admin, api, expect, hydrated, linkTo, logActions, logLinks, reader, test, webv3 } from './logging-fixtures'
import { apiJson, score, standingRows } from './standings'

interface Profile { scores: { language_code: string; score: number }[] }

const updatesPath = (id: string, page = 1) => `/contests/${id}/updates/${page}`
const latest = (request: APIRequestContext) => apiJson<Contest>(request, '/immersion/contests/latest-official')

const removeButtons = (page: Page) => page.getByRole('button', { name: 'Remove from contest' })

/** The page lists exactly the API's logs in order, each linking to its native detail page and naming its learner. */
async function expectLogs(page: Page, expected: Logs, participants: boolean) {
  const titles = logLinks(page)
  await expect(titles).toHaveCount(expected.logs.length)
  // Retried: after a client navigation the URL changes before the new page's rows replace the old ones.
  await expect.poll(() => titles.evaluateAll(links => links.map(link => link.getAttribute('href'))))
    .toEqual(expected.logs.map(log => `/logs/${log.id}`))
  if (participants) {
    await expect(activityEntries(page)).toContainText(expected.logs.map(log => log.user_display_name ?? 'Unknown user'))
  }
  // The range summary appears only beside page links.
  if (expected.total_size > 25) {
    await expect(page.getByText(new RegExp(`of ${expected.total_size} logs$`))).toBeVisible()
  } else {
    await expect(page.getByText(/ of [\d,]+ logs$/)).toHaveCount(0)
  }
}


/**
 * The lead's overall score agrees with the API's contest profile, and the summary and activity chart with its unfiltered
 * summary. The page no longer lists each day or each language's score.
 */
async function expectScores(page: Page, request: APIRequestContext, contestId: string, userId: string) {
  const profile = await apiJson<Profile>(request, `/immersion/contests/${contestId}/profile/${userId}/scores`)
  const total = profile.scores.reduce((sum, item) => sum + item.score, 0)
  await expect(page.getByText(new RegExp(`${score.format(total).replace('.', '\\.')} points? in `))).toBeVisible()
  const summary = await profileSummary(request, contestId, userId)
  expect(summary.score).toBeCloseTo(total, 1)
  await expectSummary(page, summary)
  await expect(activityChart(page)).toBeVisible()
  await expect(page.getByRole('table')).toHaveCount(0)
}

test.beforeEach(() => {
  test.skip(!webv3 || !api, 'Set WEBV3_BASE_URL and TADOKU_API_URL')
})

test('the server-rendered updates feed lists the API\'s contest logs, pages through them and opens a log', async ({ browser, request }, testInfo) => {
  const contest = await latest(request)
  const first = await contestLogs(request, contest.id)
  const context = await browser.newContext({ javaScriptEnabled: false })
  const page = await context.newPage()

  const response = await page.goto(updatesPath(contest.id))
  expect(response?.status()).toBe(200)
  await expect(page).toHaveTitle(`Activity · ${contest.title} · Tadoku`)
  await expect(page.getByRole('heading', { level: 1, name: contest.title })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Activity', exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('navigation', { name: 'Contest views' }).getByRole('link', { name: 'Leaderboard', exact: true })).toHaveAttribute('href', `/contests/${contest.id}/leaderboard/1`)
  await expectLogs(page, first, true)
  await expect(removeButtons(page)).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath('updates-ssr.png'), fullPage: true })
  await context.close()

  const live = await browser.newPage()
  await live.goto(`/contests/${contest.id}/leaderboard/1`)
  await hydrated(live)
  await live.getByRole('link', { name: 'Activity', exact: true }).click()
  await expect(live).toHaveURL(new RegExp(`${updatesPath(contest.id)}$`))
  if (first.total_size > 25) {
    await live.getByRole('navigation', { name: 'Update pages', exact: true }).getByRole('link', { name: 'Next page' }).click()
    await expect(live).toHaveURL(new RegExp(`${updatesPath(contest.id, 2)}$`))
    await expectLogs(live, await contestLogs(request, contest.id, 2), true)
  }
  if (first.total_size > 0) {
    await live.goto(updatesPath(contest.id, Math.ceil(first.total_size / 25) + 1))
    await expect(live.getByRole('heading', { name: 'This page is past the end of the activity' })).toBeVisible()
    await live.goto(updatesPath(contest.id))
    const entry = first.logs[0]
    await linkTo(live, `/logs/${entry.id}`).click()
    await expect(live).toHaveURL(new RegExp(`/logs/${entry.id}$`))
    await expect(live.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(logActions(live)).toHaveCount(0)
  }
  await live.close()
})

test('a standings participant opens their contest profile, with the API\'s scores and logs', async ({ page, request, readerContext, adminContext }, testInfo) => {
  test.skip(!reader.email || !admin.email, 'Set both development fixture identities')
  const contest = await createContest(adminContext)
  await submitLog(readerContext, contest.id, `webv3-participant-${randomUUID().slice(0, 8)}`)
  const standings = await apiJson<{ entries: { user_id: string; user_display_name: string }[] }>(
    request,
    `/immersion/contests/${contest.id}/leaderboard?page_size=50&page=0`,
  )
  const participant = standings.entries[0]

  await page.goto(`/contests/${contest.id}/leaderboard/1`)
  await standingRows(page).getByRole('link', { name: participant.user_display_name, exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`${profilePath(contest.id, participant.user_id)}$`))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(participant.user_display_name)
  await expect(page).toHaveTitle(`${participant.user_display_name} · ${contest.title} · Tadoku`)
  await expect(page.getByRole('link', { name: 'View profile' })).toHaveAttribute('href', `/profile/${participant.user_id}/statistics`)
  await expectScores(page, request, contest.id, participant.user_id)
  const logs = await contestLogs(request, contest.id, 1, participant.user_id)
  await expectLogs(page, logs, false)
  await page.screenshot({ path: testInfo.outputPath('contest-profile.png'), fullPage: true })

  if (logs.total_size > 25) {
    await page.getByRole('navigation', { name: 'Update pages', exact: true }).getByRole('link', { name: 'Next page' }).click()
    await expect(page).toHaveURL(new RegExp(`${profilePath(contest.id, participant.user_id, 2)}$`))
    await expectLogs(page, await contestLogs(request, contest.id, 2, participant.user_id), false)
  }
})

test('unknown and malformed contests and participants are not found', async ({ page, request }) => {
  const contest = await latest(request)
  for (const path of [updatesPath(randomUUID()), '/contests/not-a-contest/updates/1']) {
    expect((await page.goto(path))?.status(), path).toBe(404)
    await expect(page.getByRole('heading', { level: 1, name: 'Contest not found' })).toBeVisible()
  }
  for (const path of [profilePath(contest.id, randomUUID()), profilePath(randomUUID(), randomUUID()), `/contests/${contest.id}/profile/not-a-user/1`]) {
    expect((await page.goto(path))?.status(), path).toBe(404)
    await expect(page.getByRole('heading', { level: 1, name: 'Participant not found' })).toBeVisible()
  }
})

test('the updates feed and a contest profile fit at 390px', async ({ page, request }, testInfo) => {
  const contest = await latest(request)
  const standings = await apiJson<{ entries: { user_id: string }[] }>(request, `/immersion/contests/${contest.id}/leaderboard?page_size=1&page=0`)
  const paths = [['updates', updatesPath(contest.id)]]
  if (standings.entries[0]) paths.push(['profile', profilePath(contest.id, standings.entries[0].user_id)])

  await page.setViewportSize({ width: 390, height: 900 })
  for (const [name, path] of paths) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    expect(await fitsViewport(page), `${path} at 390px`).toBe(true)
    await page.screenshot({ path: testInfo.outputPath(`${name}-390.png`), fullPage: true })
  }
})

/**
 * A contest Dev Reader owns that is open today. The yearly creation quota counts every contest an account has created,
 * so this reuses an open one, such as the seeded contest, and otherwise creates one that stays open for most of a year.
 */
async function readerOwnContest(context: BrowserContext): Promise<Contest> {
  const query = `page_size=25&page=0&official=false&include_deleted=false&user_id=${await accountId(context)}`
  const { contests } = await apiJson<{ contests: (Contest & { contest_start: string; contest_end: string; registration_end: string })[] }>(
    context.request,
    `/immersion/contests?${query}`,
  )
  const today = day()
  return contests.find(contest => contest.contest_start <= today && today < contest.contest_end && today < contest.registration_end)
    ?? createContest(context, 360)
}

test('the removal dialog hides tagged descriptions and wraps long titles at 320px', async ({ readerContext, adminContext }, testInfo) => {
  test.skip(!reader.email || !admin.email, 'Set both development fixture identities')
  const contest = await createContest(adminContext)
  const registration = await register(readerContext, contest.id)
  const listening: NewLog = { language: 'jpn', activity: 2, minutes: 10, tags: [] }
  const hidden = await createLog(readerContext, registration, { ...listening, tags: ['nsfw'] }, 'Morning radio')
  const title = 'x'.repeat(240)
  const long = await createLog(readerContext, registration, listening, title)
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 320, height: 844 })
  await page.goto(updatesPath(contest.id))
  const dialog = page.getByRole('dialog', { name: 'Remove log from contest', exact: true })
  for (const [id, name] of [[hidden.id, 'Japanese listening'], [long.id, title]]) {
    const entry = activityEntries(page).filter({ has: linkTo(page, `/logs/${id}`) })
    const remove = entry.getByRole('button', { name: 'Remove from contest' })
    await expect(remove).toHaveAccessibleName(`Remove from contest: ${name}`)
    await expect(remove).not.toHaveAccessibleDescription(/Morning radio/)
    await remove.click()
    const description = `${name} by ${reader.name}`
    await expect(dialog).toHaveAccessibleDescription(description)
    const text = dialog.getByText(description, { exact: true })
    await expect(text).toBeVisible()
    const cancel = dialog.getByRole('button', { name: 'Cancel' })
    if (id === long.id) {
      await page.evaluate(() => document.fonts.ready)
      expect(await text.evaluate(node => {
        const range = document.createRange()
        range.selectNodeContents(node)
        return range.getClientRects().length
      })).toBeGreaterThan(2)
      expect(await text.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0)
      expect(await dialog.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0)
      expect(await dialog.evaluate(node => {
        const viewport = node.parentElement!
        const { left, right } = node.getBoundingClientRect()
        return viewport.scrollWidth === viewport.clientWidth && viewport.scrollLeft === 0 && left >= 0 && right <= innerWidth
      })).toBe(true)
      expect(await fitsViewport(page)).toBe(true)
      await dialog.getByRole('button', { name: 'Yes, remove it' }).click({ trial: true })
    }
    await page.screenshot({ path: testInfo.outputPath(id === long.id ? 'long-title.png' : 'hidden-title.png'), animations: 'disabled' })
    await cancel.click()
    await expect(dialog).toHaveCount(0)
  }
  const { logs } = await contestLogs(adminContext.request, contest.id)
  expect(logs.map(log => log.id).sort()).toEqual([hidden.id, long.id].sort())
  await page.close()
})

test('an administrator removes a log from a contest with a reason; a participant sees no such action', async ({ readerContext, adminContext }, testInfo) => {
  test.skip(!reader.email || !admin.email, 'Set both development fixture identities')
  const contest = await createContest(adminContext)
  const readerId = await accountId(readerContext)
  const registration = await register(readerContext, contest.id)
  const listening: NewLog = { language: 'jpn', activity: 2, minutes: 10, tags: [] }
  const log = await createLog(readerContext, registration, listening, `webv3-moderation-${randomUUID().slice(0, 8)}`)

  // The participant's contest profile shows the submitted log's score.
  const own = await readerContext.newPage()
  await own.goto(profilePath(contest.id, readerId))
  await expectScores(own, readerContext.request, contest.id, readerId)
  await expect(own.getByRole('main')).toContainText(score.format(log.score))
  await expectLogs(own, await contestLogs(readerContext.request, contest.id, 1, readerId), false)
  await expect(removeButtons(own)).toHaveCount(0)
  await own.goto(updatesPath(contest.id))
  await expectLogs(own, await contestLogs(readerContext.request, contest.id), true)
  await expect(removeButtons(own)).toHaveCount(0)
  await own.close()

  const page = await adminContext.newPage()
  // A count of one takes the singular noun.
  await page.goto(updatesPath(contest.id, 2))
  await expect(page.getByText('This activity has 1 log.', { exact: true })).toBeVisible()
  await page.goto(`/contests/${contest.id}/leaderboard/2`)
  await expect(page.getByText('The standings have 1 participant.', { exact: true })).toBeVisible()

  await page.goto(updatesPath(contest.id))
  await expect(activityEntries(page)).toHaveCount(1)
  await expect(removeButtons(page)).toHaveAccessibleName(`Remove from contest: ${log.description}`)
  await removeButtons(page).click()
  const dialog = page.getByRole('dialog', { name: 'Remove log from contest' })
  await expect(dialog).toHaveAccessibleDescription(`${log.description} by ${reader.name}`)
  // As in Paper's other dialogs, Cancel leads and the confirmation ends the actions row at the dialog's far edge.
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('textbox', { name: 'Reason' })).toBeFocused()
  await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running'))
  const cancel = await dialog.getByRole('button', { name: 'Cancel' }).boundingBox()
  const confirm = await dialog.getByRole('button', { name: 'Yes, remove it' }).boundingBox()
  const frame = await dialog.boundingBox()
  expect(Math.abs(cancel!.y - confirm!.y)).toBeLessThan(2)
  expect(confirm!.x - (cancel!.x + cancel!.width)).toBeGreaterThanOrEqual(8)
  expect(frame!.x + frame!.width - (confirm!.x + confirm!.width)).toBeLessThanOrEqual(32)
  await dialog.getByRole('button', { name: 'Yes, remove it' }).click()
  await expect(dialog.getByText('Give a reason for removing this log.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toHaveCount(0)
  expect((await contestLogs(adminContext.request, contest.id)).total_size).toBe(1)

  await createLog(readerContext, registration, listening, 'Second listening session')
  await page.reload()
  await expect(removeButtons(page)).toHaveCount(2)
  const notifications = page.getByRole('region', { name: 'Notifications' })
  for (const remaining of [1, 0]) {
    await expect(removeButtons(page).first()).toBeEnabled()
    const announced = await watchToast(page, 'Log removed from contest.', 'removal', 2 - remaining)
    await removeButtons(page).first().press('Enter')
    await dialog.getByLabel('Reason').fill('Duplicate entry from the Webv3 moderation journey')
    await expect(dialog).toBeVisible()
    if (remaining === 1) {
      await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running'))
      await page.screenshot({ path: testInfo.outputPath('moderation-dialog.png') })
    }
    await dialog.getByRole('button', { name: 'Yes, remove it' }).press('Enter')
    await expect(dialog).toHaveCount(0)
    await expect(removeButtons(page)).toHaveCount(remaining)
    await expect(page.getByRole('region', { name: 'Activity' })).toBeFocused()
    const message = await announced()
    if (remaining === 1) {
      await notifications.getByRole('button', { name: 'Dismiss notification' }).click()
      await expect(message).toHaveCount(0)
    }
  }
  await expect(page.getByRole('heading', { name: 'No activity yet' })).toBeVisible()
  expect((await contestLogs(adminContext.request, contest.id)).total_size).toBe(0)
  await page.screenshot({ path: testInfo.outputPath('moderation-removed.png'), fullPage: true })

  // The log itself remains in the learner's personal record.
  expect((await readerContext.request.get(`${api}/immersion/logs/${log.id}`)).status()).toBe(200)
  await page.goto(profilePath(contest.id, readerId))
  await expect(page.getByRole('heading', { name: 'No activity yet' })).toBeVisible()
  await page.close()
})

test('a community contest\'s organizer removes logs from its Activity tab and a participant\'s contest page', async ({ readerContext, adminContext }) => {
  test.skip(!reader.email || !admin.email, 'Set both development fixture identities')
  const contest = await readerOwnContest(readerContext)
  const adminId = await accountId(adminContext)

  const page = await readerContext.newPage()
  const remove = async (path: string, logId: string) => {
    await page.goto(path)
    const entry = activityEntries(page).filter({ has: linkTo(page, `/logs/${logId}`) })
    await expect(entry, path).toBeVisible()
    const trigger = entry.getByRole('button', { name: 'Remove from contest' })
    await expect(trigger).toBeEnabled()
    await trigger.press('Enter')
    const dialog = page.getByRole('dialog', { name: 'Remove log from contest' })
    await dialog.getByLabel('Reason').fill('Organizer moderation check')
    await dialog.getByRole('button', { name: 'Yes, remove it' }).press('Enter')
    await expect(dialog).toHaveCount(0)
    await expect(entry).toHaveCount(0)
    await expect(page.getByText('Log removed from contest.')).toBeVisible()
    expect((await contestLogs(readerContext.request, contest.id)).logs.map(item => item.id)).not.toContain(logId)
  }

  const tag = `organizer-${randomUUID().slice(0, 8)}`
  const registration = await register(adminContext, contest.id)
  const listening: NewLog = { language: 'jpn', activity: 2, minutes: 10, tags: [tag] }
  const update = await createLog(adminContext, registration, listening, 'Remove from Activity')
  await remove(updatesPath(contest.id), update.id)

  // A unique tag isolates the two profile entries even when the organizer reuses a contest.
  const first = await createLog(adminContext, registration, listening, 'First matching log')
  const last = await createLog(adminContext, registration, listening, 'Last matching log')
  const profile = `${profilePath(contest.id, adminId)}?tag=${tag}`
  const logs = page.getByRole('heading', { name: 'Logs', exact: true })
  await remove(profile, first.id)
  await expect(linkTo(page, `/logs/${last.id}`)).toBeVisible()
  await expect(logs).toBeVisible()
  await expect(logs).toBeFocused()

  await remove(profile, last.id)
  await expect(page.getByRole('heading', { name: 'No logs match these filters' })).toBeVisible()
  await expect(logs).toHaveCount(0)
  const activity = page.getByRole('heading', { name: 'Activity', exact: true })
  await expect(activity).toBeVisible()
  await expect(activity).toBeFocused()
  await page.close()
})
