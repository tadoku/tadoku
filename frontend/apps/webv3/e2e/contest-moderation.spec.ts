import { createContest, readerOwnContest } from './contest-profile'
import { admin, api, expect, hydrated, reader, test, webv3 } from './logging-fixtures'
import { serverFunctionIds } from './server-function-ids'

test('only a contest owner with moderation enabled gets the Moderation action', async ({ adminContext, readerContext, page }) => {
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

  const unflagged = await readerContext.newPage()
  const ids = serverFunctionIds('src/lib/contests.ts', 'getCanModerateContest')
  const decision = unflagged.waitForResponse(response => ids.some(id => response.url().includes(`/_serverFn/${id}`)))
  await unflagged.goto(otherBoard)
  await hydrated(unflagged)
  expect((await decision).ok()).toBe(true)
  await expect(unflagged.getByRole('link', { name: 'Moderation' })).toHaveCount(0)

  await page.goto(board)
  await hydrated(page)
  await expect(page.getByRole('link', { name: 'Moderation' })).toHaveCount(0)
})
