import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { Page, Route } from '@playwright/test'
import { openModeration } from './admin-moderation-helpers'
import { createContest, ownedContest, submitLog } from './contest-profile'
import { faultyWebv3 } from './fault-server'
import { accountId, admin, api, expect, hydrated, organizer, reader, test, viewerRead, webv3 } from './logging-fixtures'
import { serverFunctionIds } from './server-function-ids'
import { sessionChange } from './session-change'
import { apiJson } from './standings'

async function openOwnerModeration(owner: Page, contestId: string, role: 'user' | 'admin', ownerName: string) {
  const board = `/contests/${contestId}/leaderboard/1`
  await owner.setViewportSize({ width: 1440, height: 900 })
  await owner.goto(board)
  await hydrated(owner)
  await expect(owner.getByRole('button', { name: ownerName, exact: true })).toBeVisible()
  const action = owner.getByRole('link', { name: 'Moderation', exact: true })
  await expect(action).toHaveAttribute('href', `/contests/${contestId}/moderation`)
  await expect(owner.getByRole('link', { name: 'Scoring rules' })).toHaveCount(role === 'admin' ? 1 : 0)
  await action.click()
  const sections = owner.getByRole('navigation', { name: 'Contest sections' })
  await expect(sections.getByRole('link', { name: 'Leaderboard' })).toHaveAttribute('aria-current', 'page')
  await expect(sections.getByRole('link')).toHaveCount(2)
  await owner.getByRole('button', { name: 'Expand sidebar' }).click()
  await owner.reload()
  await expect(owner.getByRole('button', { name: 'Collapse sidebar' })).toBeVisible()
  await owner.getByRole('link', { name: 'Back to site' }).click()
  await expect(owner).toHaveURL(board)

  await owner.getByRole('navigation', { name: 'Contest views' }).getByRole('link', { name: 'Activity' }).click()
  await expect(owner).toHaveURL(`/contests/${contestId}/updates/1`)
  await expect(action).toBeVisible()
  await owner.setViewportSize({ width: 390, height: 844 })
  await owner.getByRole('button', { name: 'Contest options' }).click()
  const moderation = owner.getByRole('menuitem', { name: 'Moderation' })
  await expect(moderation).toBeVisible()
  await expect(owner.getByRole('menuitem', { name: 'Scoring rules' })).toHaveCount(role === 'admin' ? 1 : 0)
  await moderation.click()
  await expect(owner.getByRole('link', { name: 'Back to site' })).toHaveAttribute('href', board)
  await owner.getByRole('button', { name: 'Open menu', exact: true }).click()
  await expect(owner.getByRole('link', { name: 'Admin', exact: true })).toHaveCount(0)
  await sections.getByRole('link', { name: 'Audit log' }).click()
  await expect(owner.getByRole('region', { name: 'Contest history' })).toBeVisible()
}

test('a non-admin owner with moderation enabled can moderate without scoring rules', async ({ organizerContext, readerContext }) => {
  test.skip(!reader.email || !reader.password, 'Set development URLs and fixture credentials')
  const [{ account: organizerAccount }, { account: readerAccount }] = await Promise.all([
    apiJson<{ account: { id: string; email: string; display_name: string } }>(organizerContext.request, '/identity/session'),
    apiJson<{ account: { id: string; email: string; display_name: string } }>(readerContext.request, '/identity/session'),
  ])
  expect(organizerAccount.email).toBe(organizer.email)
  expect(readerAccount.email).toBe(reader.email)
  expect(organizerAccount.id).not.toBe(readerAccount.id)

  const { role } = await apiJson<{ role: string }>(organizerContext.request, '/authz/current-user/role')
  expect(role).toBe('user')
  const contest = await ownedContest(organizerContext)
  const organizerPage = await organizerContext.newPage()
  await openOwnerModeration(organizerPage, contest.id, 'user', organizerAccount.display_name)

  const readerContest = await ownedContest(readerContext)
  await organizerPage.setViewportSize({ width: 1440, height: 900 })
  await organizerPage.goto(`/contests/${readerContest.id}/leaderboard/1`)
  await hydrated(organizerPage)
  await expect(organizerPage.getByRole('button', { name: organizerAccount.display_name, exact: true })).toBeVisible()
  await expect(organizerPage.getByRole('link', { name: 'Moderation' })).toHaveCount(0)

  const visitor = await readerContext.newPage()
  await visitor.setViewportSize({ width: 1440, height: 900 })
  await visitor.goto(`/contests/${contest.id}/leaderboard/1`)
  await hydrated(visitor)
  await expect(visitor.getByRole('button', { name: readerAccount.display_name, exact: true })).toBeVisible()
  await expect(visitor.getByRole('link', { name: 'Moderation' })).toHaveCount(0)
})

test('admins and contest owners with moderation enabled get the Moderation action', async ({ adminContext, readerContext, browser }) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  const contest = await createContest(adminContext)
  const board = `/contests/${contest.id}/leaderboard/1`
  const owner = await adminContext.newPage()
  await openOwnerModeration(owner, contest.id, 'admin', admin.name)

  const other = await ownedContest(readerContext)
  const otherBoard = `/contests/${other.id}/leaderboard/1`
  await owner.setViewportSize({ width: 1440, height: 900 })
  await owner.goto(otherBoard)
  await hydrated(owner)
  const action = owner.getByRole('link', { name: 'Moderation', exact: true })
  await expect(owner.getByRole('link', { name: 'Scoring rules' })).toBeVisible()
  await expect(action).toHaveAttribute('href', `/contests/${other.id}/moderation`)
  await action.click()
  await expect(owner.getByRole('navigation', { name: 'Contest sections' }).getByRole('link', { name: 'Leaderboard' }))
    .toHaveAttribute('aria-current', 'page')
  await owner.getByRole('link', { name: 'Back to site' }).click()
  await expect(owner).toHaveURL(otherBoard)
  await owner.setViewportSize({ width: 390, height: 844 })
  await owner.getByRole('button', { name: 'Contest options' }).click()
  const moderation = owner.getByRole('menuitem', { name: 'Moderation' })
  await expect(moderation).toBeVisible()
  await moderation.click()
  await expect(owner.getByRole('link', { name: 'Back to site' })).toHaveAttribute('href', otherBoard)

  const guest = await browser.newPage({ baseURL: webv3 })
  await guest.goto(board)
  await hydrated(guest)
  await expect(guest.getByRole('link', { name: 'Log in', exact: true })).toBeVisible()
  await expect(guest.getByRole('link', { name: 'Moderation' })).toHaveCount(0)
  await guest.close()
})

test('an account switch cannot give the cached owner another viewer’s moderation access', async ({ readerContext, adminCookies }) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  const contest = await ownedContest(readerContext)
  const unflagged = await readerContext.newPage()
  const ids = serverFunctionIds('src/lib/contests.ts', 'getCanModerateContest')
  const decision = async () => {
    const response = await unflagged.waitForResponse(response => ids.some(id => response.url().includes(`/_serverFn/${id}`)))
    expect(response.ok()).toBe(true)
    await response.finished()
  }
  const initial = decision()
  await unflagged.goto(`/contests/${contest.id}/leaderboard/1`)
  await hydrated(unflagged)
  await initial
  await expect(unflagged.getByRole('link', { name: 'Moderation' })).toHaveCount(0)

  // Refocus while the viewer still names the owner but the cookie belongs to a flagged non-owner.
  await sessionChange(unflagged).switchTo(adminCookies)
  const refreshed = decision()
  await unflagged.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await refreshed
  await unflagged.setViewportSize({ width: 390, height: 844 })
  await unflagged.getByRole('button', { name: 'Contest options' }).click()
  await expect(unflagged.getByRole('menu')).toBeVisible()
  await expect(unflagged.getByRole('menuitem', { name: 'Moderation' })).toHaveCount(0)
})

async function holdRoute(page: Page, match: (url: URL) => boolean) {
  let matched = false
  let hold: (route: Route) => void
  const pending = new Promise<Route>(resolve => { hold = resolve })
  const handler = (route: Route) => {
    if (matched) return route.fallback()
    matched = true
    hold(route)
  }
  await page.route(match, handler)
  return { pending, release: () => page.unroute(match, handler) }
}

test('navigating within moderation redirects to login if the participant read rejects after sign-out', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development URLs and fixture credentials')
  const contest = await createContest(adminContext)
  await submitLog(adminContext, contest.id, 'Signed-out radio')
  const page = await adminContext.newPage()
  await openModeration(page, contest.id)
  const log = page.getByRole('link', { name: /Signed-out radio/ })
  await expect(log).toBeVisible()
  await page.context().clearCookies()

  const viewer = await holdRoute(page, url => viewerRead(url.href))
  const participantIds = serverFunctionIds('src/lib/contest-moderation.ts', 'getParticipants')
  const participant = await holdRoute(page, url => participantIds.some(id => url.pathname.endsWith(`/_serverFn/${id}`)))

  await log.press('Enter')
  const [viewerRoute, participantRoute] = await Promise.all([viewer.pending, participant.pending])
  const details = page.getByRole('complementary', { name: 'Log details' })
  await expect(details).toHaveCount(0)
  const failed = page.waitForEvent('requestfailed', request => request === participantRoute.request())
  await participantRoute.abort('failed')
  await failed
  await viewerRoute.continue()
  await Promise.all([viewer.release(), participant.release()])

  await expect(page).toHaveURL(/\/login\?return_to=/)
  await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible()
  await expect(details).toHaveCount(0)
})

test('a denial during a stale viewer refresh still updates the account label', async ({
  adminContext, readerContext, readerCookies,
}) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  const contest = await createContest(adminContext)
  await submitLog(readerContext, contest.id, 'Morning chapter')
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1280, height: 900 })
  await openModeration(page, contest.id)
  await page.getByRole('button', { name: 'Update registration' }).click()
  const languages = page.getByRole('combobox', { name: 'Languages' })
  await expect(languages).toBeVisible()

  const viewer = await holdRoute(page, url => viewerRead(url.href))
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  const staleViewer = await viewer.pending
  const staleResponse = await staleViewer.fetch()
  expect(staleResponse.status()).toBe(200)

  await page.context().addCookies(readerCookies)
  await languages.fill('Spanish')
  await page.getByRole('option', { name: 'Spanish', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()

  const finished = page.waitForEvent('requestfinished', request => request === staleViewer.request())
  await staleViewer.fulfill({ response: staleResponse })
  await finished
  await viewer.release()

  await page.getByRole('link', { name: 'Return home' }).click()
  await expect(page).toHaveURL(/\/$/)
  const site = page.getByRole('navigation', { name: 'Main navigation' })
  await expect(site.getByRole('button', { name: reader.name, exact: true })).toBeVisible()
  await expect(site.getByRole('button', { name: admin.name, exact: true })).toHaveCount(0)
})

test('a non-admin recorded as organizer on an official contest sees no Remove action on updates or contest profile', async ({
  adminContext, readerContext,
}, testInfo) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  test.setTimeout(150_000)
  const readerId = await accountId(readerContext)
  const contest = await ownedContest(readerContext)
  const description = `Official organizer check ${randomUUID().slice(0, 8)}`
  await submitLog(readerContext, contest.id, description)

  const rawContest = await apiJson<Record<string, unknown>>(readerContext.request, `/immersion/contests/${contest.id}`)
  const rawScores = await apiJson<{ registration: { contest: Record<string, unknown> } }>(
    readerContext.request,
    `/immersion/contests/${contest.id}/profile/${readerId}/scores`,
  )
  expect(rawContest.owner_user_id).toBe(readerId)
  expect(rawScores.registration.contest.owner_user_id).toBe(readerId)

  const server = await faultyWebv3(join(testInfo.project.testDir, '..'), api!, { TADOKU_WEB_URL: 'http://localhost' })
  try {
    server.faults.push(
      { kind: 'json', path: new RegExp(`^/immersion/contests/${contest.id}(\\?|$)`), body: { ...rawContest, official: true } },
      {
        kind: 'json',
        path: new RegExp(`^/immersion/contests/${contest.id}/profile/${readerId}/scores(\\?|$)`),
        body: {
          ...rawScores,
          registration: { ...rawScores.registration, contest: { ...rawScores.registration.contest, official: true } },
        },
      },
    )
    const origin = server.url.replace('127.0.0.1', 'localhost')
    for (const context of [readerContext, adminContext]) {
      const cookies = (await context.cookies()).filter(cookie => cookie.name.startsWith('tadoku_session'))
      await context.addCookies(cookies.map(({ name, value }) => ({ name, value, url: origin })))
    }

    const updatesUrl = `${origin}/contests/${contest.id}/updates/1`
    const profileUrl = `${origin}/contests/${contest.id}/profile/${readerId}/1`
    await readerContext.request.get(updatesUrl)

    const organizerPage = await readerContext.newPage()
    await organizerPage.goto(updatesUrl)
    await hydrated(organizerPage, 30_000)
    await expect(organizerPage.getByRole('button', { name: reader.name, exact: true })).toBeVisible()
    await expect(organizerPage.getByRole('link', { name: description })).toBeVisible()
    await organizerPage.screenshot({ path: testInfo.outputPath('official-organizer-updates.png'), fullPage: true })
    await expect(organizerPage.getByRole('button', { name: 'Remove from contest' })).toHaveCount(0)

    await organizerPage.goto(profileUrl)
    await hydrated(organizerPage, 30_000)
    await expect(organizerPage.getByRole('button', { name: reader.name, exact: true })).toBeVisible()
    await expect(organizerPage.getByRole('link', { name: description })).toBeVisible()
    await expect(organizerPage.getByRole('button', { name: 'Remove from contest' })).toHaveCount(0)
    await organizerPage.close()

    const adminPage = await adminContext.newPage()
    await adminPage.goto(updatesUrl)
    await hydrated(adminPage, 30_000)
    await expect(adminPage.getByRole('button', { name: admin.name, exact: true })).toBeVisible()
    await expect(adminPage.getByRole('link', { name: description })).toBeVisible()
    await expect(adminPage.getByRole('button', { name: `Remove from contest: ${description}` })).toBeVisible()
    await adminPage.screenshot({ path: testInfo.outputPath('official-admin-updates.png'), fullPage: true })
    await adminPage.close()
  } finally {
    await server.close()
  }
})
