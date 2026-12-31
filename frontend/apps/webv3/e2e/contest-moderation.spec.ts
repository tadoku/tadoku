import { createContest, readerOwnContest } from './contest-profile'
import { admin, api, expect, hydrated, reader, test, webv3 } from './logging-fixtures'
import { serverFunctionIds } from './server-function-ids'
import { sessionChange } from './session-change'

test('only a contest owner with moderation enabled gets the Moderation action', async ({ adminContext, readerContext, browser }) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  const contest = await createContest(adminContext)
  const board = `/contests/${contest.id}/leaderboard/1`
  const owner = await adminContext.newPage()
  await owner.setViewportSize({ width: 1440, height: 900 })
  await owner.goto(board)
  await hydrated(owner)
  const action = owner.getByRole('link', { name: 'Moderation', exact: true })
  await expect(action).toHaveAttribute('href', `/contests/${contest.id}/moderation`)
  await action.click()
  await owner.getByRole('link', { name: 'Back to site' }).click()
  await expect(owner).toHaveURL(board)

  await owner.getByRole('navigation', { name: 'Contest views' }).getByRole('link', { name: 'Activity' }).click()
  await expect(owner).toHaveURL(`/contests/${contest.id}/updates/1`)
  await expect(action).toBeVisible()
  await owner.setViewportSize({ width: 390, height: 844 })
  await owner.getByRole('button', { name: 'Contest options' }).click()
  await owner.getByRole('menuitem', { name: 'Moderation' }).click()
  await expect(owner.getByRole('link', { name: 'Back to site' })).toHaveAttribute('href', board)

  const other = await readerOwnContest(readerContext)
  const otherBoard = `/contests/${other.id}/leaderboard/1`
  await owner.setViewportSize({ width: 1440, height: 900 })
  await owner.goto(otherBoard)
  await hydrated(owner)
  await expect(owner.getByRole('link', { name: 'Scoring rules' })).toBeVisible()
  await expect(action).toHaveCount(0)

  const guest = await browser.newPage({ baseURL: webv3 })
  await guest.goto(board)
  await hydrated(guest)
  await expect(guest.getByRole('link', { name: 'Log in', exact: true })).toBeVisible()
  await expect(guest.getByRole('link', { name: 'Moderation' })).toHaveCount(0)
  await guest.close()
})

test('an account switch cannot give the cached owner another viewer’s moderation access', async ({ readerContext, adminCookies }) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  const contest = await readerOwnContest(readerContext)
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
