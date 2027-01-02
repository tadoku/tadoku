import type { Page } from '@playwright/test'
import { createContest, ownedContest } from './contest-profile'
import { admin, api, expect, hydrated, organizer, reader, test, webv3 } from './logging-fixtures'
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
