import { join } from 'node:path'
import type { BrowserContext, Cookie, Page } from '@playwright/test'
import { createContest, day, type Contest } from './contest-profile'
import { faultyWebv3, type Fault } from './fault-server'
import { admin, api, expect, hydrated, reader, statValue, test, webv3 } from './logging-fixtures'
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
    // Compile home before any test so its first render doesn't outlast the deadline for its API reads. The expired
    // session keeps the server from holding this request's public reads in memory for the tests that follow.
    await fetch(server.url, { headers: { Cookie: 'tadoku_session=expired' } })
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

  async function timedDocument(page: Page, url: string, limitMs: number) {
    let elapsed = Infinity
    await page.route(url, async route => {
      const started = performance.now()
      const response = await route.fetch({ maxRedirects: 0 })
      elapsed = performance.now() - started
      await route.fulfill({ response })
    }, { times: 1 })
    const response = await page.goto(url, { waitUntil: 'commit' })
    expect(response?.request().redirectedFrom()).toBeNull()
    expect(response?.status()).toBe(200)
    expect(elapsed).toBeLessThan(limitMs)
  }

  test('a section slower than the request deadline is marked and the page still answers in time', async ({ page }) => {
    const { userId, name } = await participant(page)
    // Compile the profile before timing it, even when this test runs alone.
    const url = `${server.url}/profile/${userId}/statistics/${year}`
    await page.goto(url)
    const slow: Fault = { path: new RegExp(`^/immersion/users/${userId}/summary`), kind: 'slow', delayMs: 15_000 }
    // An expired session makes contest history retry as a guest. Each read fits
    // the per-call timeout, but the two together exceed the shared deadline.
    await page.context().addCookies([{ name: 'tadoku_session', value: 'expired', url: server.url }])
    const history: Fault = {
      path: new RegExp(`^/immersion/users/${userId}/contest-registrations/${year}`),
      kind: 'json',
      delayMs: 5_000,
      rejectSession: true,
      body: { registrations: [], next_page_token: '', total_size: 0 },
    }
    inject(slow, history)

    await timedDocument(page, url, 14_000)
    expect(slow.hits, 'the server requested the slow summary').toBeGreaterThan(0)
    expect(history.hits, 'the server retried the expired session as a guest').toBe(2)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(name)
    await expect(page.getByText(summaryFailed)).toBeVisible()
    await expect(page.getByRole('region', { name: 'Daily activity' })).toBeVisible()
    await expect(page.getByText('Could not retrieve contests.')).toBeVisible()
    await page.waitForLoadState('load')
  })

  const activeAnnouncements = /^\/content\/announcements\/tadoku\/active/
  /** Signs in on the local server, which answers a signed-out visitor's announcements from memory for 10 seconds. */
  const signIn = (page: Page, cookies: Cookie[]) =>
    page.context().addCookies(cookies.map(({ name, value }) => ({ name, value, domain: '127.0.0.1', path: '/' })))

  test('a slow or failing announcement list neither delays nor breaks a page', async ({ page, readerCookies }) => {
    await signIn(page, readerCookies)
    const path = activeAnnouncements
    const slow: Fault = { path, kind: 'slow', delayMs: 15_000 }
    inject(slow)
    // The first visit also compiles the page, so the second one is timed.
    await page.goto(`${server.url}/blog/1`)
    await timedDocument(page, `${server.url}/blog/1`, 5_000)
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

  test('an announcement on screen stays while its list cannot be read again', async ({ page, readerCookies }) => {
    await signIn(page, readerCookies)
    const announcement = (index: number) => ({
      id: `00000000-0000-4000-8000-00000000000${index}`,
      namespace: 'tadoku',
      title: `Notice ${index}`,
      content: `Outage notice ${index}`,
      style: 'info',
      starts_at: '2020-01-01T00:00:00Z',
      ends_at: '2099-12-31T00:00:00Z',
    })
    const answers = (...announcements: unknown[]): Fault => ({ path: activeAnnouncements, kind: 'json', body: { announcements } })
    inject(answers(announcement(1)))
    await page.clock.install()
    await page.goto(`${server.url}/blog/1`)
    await hydrated(page)
    const first = page.getByText('Outage notice 1')
    await expect(first).toBeVisible()
    // Set if the announcement ever leaves the page, however briefly.
    await first.evaluate(element => new MutationObserver(() => {
      if (!element.isConnected) document.documentElement.dataset.announcementLeft = 'true'
    }).observe(document.body, { childList: true, subtree: true }))

    /** Returns to the tab after the list has gone stale, which reads it again, and waits for the server's answer. */
    const refetch = async (fault: Fault) => {
      inject(fault)
      const answered = page.waitForResponse(response =>
        Buffer.from(response.url().split('/_serverFn/')[1] ?? '', 'base64url').toString().includes('getAnnouncements'))
      await page.clock.fastForward(61_000)
      await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
      await (await answered).finished()
      expect(fault.hits, `${fault.kind}: the list was read again`).toBe(1)
    }
    await refetch({ path: activeAnnouncements, kind: 'status', status: 503 })
    await refetch({ path: activeAnnouncements, kind: 'slow', delayMs: 15_000 })
    // The next good answer shows the earlier ones have been handled, and an emptied list still clears the page.
    await refetch(answers(announcement(1), announcement(2)))
    await expect(page.getByText('Outage notice 2')).toBeVisible()
    await expect(page.locator('html[data-announcement-left]')).toHaveCount(0)
    await refetch(answers())
    await expect(first).toHaveCount(0)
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

  test.describe('home between official rounds', () => {
    test.skip(!admin.email, 'Set the Dev Admin fixture account')
    const path = /^\/immersion\/contests\/latest-official(\?|$)/

    /** A contest of this run, for a test to give the dates it needs and stand in as the latest official round. */
    async function round(adminContext: BrowserContext) {
      const { id } = await createContest(adminContext)
      return apiJson<Contest>(adminContext.request, `/immersion/contests/${id}`)
    }

    // An expired session makes the visitor a guest whose reads the server sends to the API each time. Without a
    // session cookie it answers public reads from memory for ten seconds, which would hand one test's round to the next.
    test.beforeEach(async ({ page, readerCookies }) => {
      const session = readerCookies.find(cookie => cookie.name.startsWith('tadoku_session'))!
      await page.context().addCookies([{ name: session.name, value: 'expired', domain: '127.0.0.1', path: '/' }])
    })

    async function showHome(page: Page, fault: Fault) {
      inject(fault)
      page.on('requestfailed', request => {
        if (request.resourceType() === 'script') console.error('Home script failed', new URL(request.url()).pathname, request.failure()?.errorText)
      })
      page.on('response', response => {
        if (response.request().resourceType() === 'script' && response.status() >= 400) {
          console.error('Home script failed', new URL(response.url()).pathname, response.status())
        }
      })
      const response = await page.goto(server.url)
      expect(response?.status()).toBe(200)
      expect(fault.hits, 'the server-rendered page read the latest official round').toBeGreaterThan(0)
      await hydrated(page, 30_000)
    }

    test('a finished round shows its final results', async ({ page, adminContext }, testInfo) => {
      const contest = await round(adminContext)
      await showHome(page, { path, kind: 'json', body: { ...contest, contest_start: day(-44), contest_end: day(-14), registration_end: day(-30) } })
      await expect(page.getByRole('heading', { name: contest.title, exact: true })).toBeVisible()
      await expect(page.getByText('Final results')).toBeVisible()
      await expect(page.getByText(/Day \d+ of \d+/)).toHaveCount(0)
      await expect(page.getByRole('link', { name: `Join ${contest.title}` })).toHaveCount(0)
      await expect(page.getByRole('link', { name: 'See final board' })).toHaveAttribute('href', `/contests/${contest.id}/leaderboard/1`)
      await page.screenshot({ path: testInfo.outputPath('home-ended.png'), fullPage: true })
    })

    test('an upcoming round offers registration and its details', async ({ page, adminContext }, testInfo) => {
      const contest = await round(adminContext)
      await showHome(page, { path, kind: 'json', body: { ...contest, contest_start: day(7), contest_end: day(37), registration_end: day(21) } })
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('The next round starts soon.')
      await expect(page.getByRole('link', { name: `Join ${contest.title}` })).toHaveAttribute('href', `/contests/${contest.id}/registration`)
      await expect(page.getByRole('link', { name: 'Contest details' })).toHaveAttribute('href', `/contests/${contest.id}/leaderboard/1`)
      await page.screenshot({ path: testInfo.outputPath('home-upcoming.png'), fullPage: true })
    })

    test('no official round offers the contest list', async ({ page }, testInfo) => {
      await showHome(page, { path, kind: 'status', status: 404 })
      await expect(page.getByRole('heading', { name: 'No official round right now' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Browse contests' })).toHaveAttribute('href', '/contests/official/1')
      await page.screenshot({ path: testInfo.outputPath('home-no-round.png'), fullPage: true })
    })

    test('Retry standings shows the round once it can be read again', async ({ page, adminContext }, testInfo) => {
      const contest = await round(adminContext)
      await showHome(page, { path, kind: 'status', status: 503 })
      await expect(page.getByRole('heading', { name: 'The board could not be loaded' })).toBeVisible()
      const retry = page.getByRole('button', { name: 'Retry standings' })
      await page.screenshot({ path: testInfo.outputPath('home-unavailable.png'), fullPage: true })

      inject({ path, kind: 'json', body: contest })
      await retry.click()
      await expect(page.getByRole('heading', { name: contest.title, exact: true })).toBeVisible()
      await expect(retry).toHaveCount(0)
    })
  })
})
