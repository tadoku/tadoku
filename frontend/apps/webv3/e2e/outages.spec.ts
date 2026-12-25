import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { faultyWebv3, type Fault } from './fault-server'
import { api, expect, hydrated, reader, statValue, test, webv3 } from './logging-fixtures'
import { apiJson, score as scoreFormat } from './standings'

// One local server for the file: the outages replace API answers the deployed branch's server would read.
let server: Awaited<ReturnType<typeof faultyWebv3>>
const year = new Date().getUTCFullYear()
const summaryFailed = 'Could not load this summary. Try reloading this page.'

/** Applies `faults` alone, so a test starts from a healthy API and ends with whichever faults it left. */
const inject = (...faults: Fault[]) => server.faults.splice(0, server.faults.length, ...faults)

test.describe('partial outages', () => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  test.describe.configure({ timeout: 90_000 })

  test.beforeAll(async () => {
    test.setTimeout(150_000)
    server = await faultyWebv3(join(test.info().project.testDir, '..'), api!)
  })
  test.afterAll(async () => server?.close())
  test.beforeEach(() => { inject() })

  async function participant(page: Page) {
    const contest = await apiJson<{ id: string; title: string }>(page.request, '/immersion/contests/latest-official')
    const { entries: [entry] } = await apiJson<{ entries: { user_id: string; user_display_name: string; score: number }[] }>(
      page.request,
      `/immersion/contests/${contest.id}/leaderboard?page_size=1&page=0`,
    )
    return { contest, userId: entry.user_id, name: entry.user_display_name, score: entry.score }
  }

  test('a failed and a malformed profile section are marked while the rest of the year shows, until the API recovers', async ({ page }, testInfo) => {
    const { userId, name } = await participant(page)
    const summary: Fault = { path: new RegExp(`^/immersion/users/${userId}/summary`), kind: 'status', status: 503 }
    const contests: Fault = { path: new RegExp(`^/immersion/users/${userId}/contest-registrations/${year}`), kind: 'malformed', body: '{"registrations":"none"}' }
    inject(summary, contests)

    const response = await page.goto(`${server.url}/profile/${userId}/statistics/${year}`)
    expect(response?.status()).toBe(200)
    expect(summary.hits, 'the server-rendered page read the failing section').toBeGreaterThan(0)
    expect(contests.hits).toBeGreaterThan(0)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(name)
    await expect(page.getByText(summaryFailed)).toBeVisible()
    await expect(page.getByText('Could not retrieve this breakdown.')).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Daily activity' })).toBeVisible()
    await expect(page.getByText('Could not retrieve contests.')).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath('profile-sections-failed.png'), fullPage: true })

    inject()
    await page.reload()
    await expect(page.getByRole('region', { name: 'Score by activity' }).getByRole('listitem').first()).toBeVisible()
    await expect(page.getByRole('region', { name: 'Score by language' }).getByRole('listitem').first()).toBeVisible()
    await expect(page.getByText(summaryFailed)).toHaveCount(0)
    await expect(statValue(page, 'Score')).toBeVisible()
    await expect(page.getByText('Could not retrieve contests.')).toHaveCount(0)
  })

  test('a section slower than the request deadline is marked and the page still answers in time', async ({ page }) => {
    const { userId, name } = await participant(page)
    const slow: Fault = { path: new RegExp(`^/immersion/users/${userId}/summary`), kind: 'slow', delayMs: 15_000 }
    inject(slow)

    const started = Date.now()
    const response = await page.goto(`${server.url}/profile/${userId}/statistics/${year}`)
    expect(response?.status()).toBe(200)
    // The server's deadline for a request's upstream calls is 8 seconds; the section's answer would take 15.
    expect(Date.now() - started).toBeLessThan(14_000)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(name)
    await expect(page.getByText(summaryFailed)).toBeVisible()
    await expect(page.getByRole('region', { name: 'Daily activity' })).toBeVisible()
  })

  test('a slow or failing announcement list neither delays nor breaks a page', async ({ page }) => {
    const path = /^\/content\/announcements\/tadoku\/active/
    const slow: Fault = { path, kind: 'slow', delayMs: 15_000 }
    inject(slow)
    // The first visit also compiles the page, so the second one is timed.
    await page.goto(`${server.url}/blog/1`)
    const started = Date.now()
    const response = await page.goto(`${server.url}/blog/1`, { waitUntil: 'commit' })
    expect(response?.status()).toBe(200)
    await response!.finished()
    // The server waits 1 second for this list; its limit for a page's other reads is 8.
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(slow.hits, 'both server-rendered pages read the list').toBe(2)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

    const failures: Fault[] = [
      { path, kind: 'status', status: 503 },
      { path, kind: 'reset' },
      { path, kind: 'malformed', body: '{"announcements":"none"}' },
    ]
    for (const failure of failures) {
      inject(failure)
      const answer = await page.goto(`${server.url}/blog/1`)
      expect(answer?.status(), failure.kind).toBe(200)
      expect(failure.hits, failure.kind).toBeGreaterThan(0)
      await expect(page.getByRole('heading', { level: 1 }), failure.kind).toBeVisible()
      await expect(page.getByRole('button', { name: 'Dismiss announcement' }), failure.kind).toHaveCount(0)
    }
  })

  test('home keeps the board when the schedule cannot be read', async ({ page }, testInfo) => {
    const { contest, name, score } = await participant(page)
    const schedule: Fault = { path: /^\/immersion\/contests\?.*upcoming=true/, kind: 'reset' }
    inject(schedule)

    const response = await page.goto(`${server.url}/`)
    expect(response?.status()).toBe(200)
    expect(schedule.hits, 'the server-rendered page read the schedule').toBeGreaterThan(0)
    const board = page.getByRole('region', { name: new RegExp(contest.title) })
    // The board's table still lists the round's leader with the API's score.
    const leader = board.getByRole('table').getByRole('row').filter({ has: page.getByRole('link', { name, exact: true }) })
    await expect(leader.getByRole('cell').last()).toHaveText(scoreFormat.format(score))
    await expect(page.getByText('The board could not be loaded')).toHaveCount(0)
    // A running round covers the schedule, so an unreadable one is left out; otherwise its row says so.
    const next = page.getByRole('region', { name: 'Next official round' })
    if (await next.count()) await expect(next).toContainText('Temporarily unavailable')
    await page.screenshot({ path: testInfo.outputPath('home-schedule-failed.png'), fullPage: true })

    inject()
    await page.reload()
    const { contests: [upcoming] } = await apiJson<{ contests: { registration_end: string }[] }>(
      page.request,
      '/immersion/contests?upcoming=true&official=true&include_deleted=false&page_size=1',
    )
    if (upcoming) await expect(next).toContainText('Registration closes')
    else if (await next.count()) await expect(next).toContainText('Not announced yet')
    await expect(page.getByText('Temporarily unavailable')).toHaveCount(0)
  })

  test('a signed-in viewer whose session or role cannot be read sees the account service unavailable, unless the session has expired', async ({ page, readerCookies }) => {
    const session = readerCookies.find(cookie => cookie.name.startsWith('tadoku_session'))!
    const signedIn = (value: string) => page.context().addCookies([{ name: session.name, value, domain: '127.0.0.1', path: '/' }])
    const unavailable = page.getByText('Account service unavailable')
    const role: Fault = { path: /^\/authz\/current-user\/role/, kind: 'status', status: 503 }
    const identity: Fault = { path: /^\/identity\/session/, kind: 'status', status: 503 }

    await signedIn(session.value)
    await page.goto(`${server.url}/pages/manual`)
    await expect(page.getByRole('button', { name: reader.name, exact: true })).toBeVisible()

    for (const fault of [role, identity]) {
      inject(fault)
      await page.reload()
      expect(fault.hits, fault.path.source).toBeGreaterThan(0)
      await expect(unavailable, fault.path.source).toBeVisible()
    }

    inject(role)
    await signedIn('expired')
    await page.reload()
    await expect(page.getByRole('link', { name: 'Log in', exact: true }).first()).toBeVisible()
    await expect(unavailable).toHaveCount(0)
  })

  test('a contest page whose main read fails or answers malformed is a 503 error page, and Try again recovers it', async ({ page }, testInfo) => {
    const { contest } = await participant(page)
    const main = new RegExp(`^/immersion/contests/${contest.id}(\\?|$)`)
    const errorPage = page.getByRole('heading', { name: 'This page couldn’t load' })
    // The server records a failed main read, so the browser reports nothing for it, nor for hydrating around it.
    const reports: string[] = []
    page.on('request', request => { if (new URL(request.url()).pathname === '/client-error') reports.push(request.postData()!) })

    const faults: Fault[] = [{ path: main, kind: 'reset' }, { path: main, kind: 'malformed', body: '{"id":42}' }]
    for (const fault of faults) {
      inject(fault)
      const response = await page.goto(`${server.url}/contests/${contest.id}/leaderboard/1`)
      expect(response?.status(), fault.kind).toBe(503)
      expect(fault.hits, fault.kind).toBeGreaterThan(0)
      await expect(errorPage, fault.kind).toBeVisible()
    }
    await page.screenshot({ path: testInfo.outputPath('contest-unavailable.png'), fullPage: true })

    inject()
    await hydrated(page)
    expect(reports).toEqual([])
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByRole('heading', { level: 1, name: contest.title })).toBeVisible()
    await expect(errorPage).toHaveCount(0)
  })
})
