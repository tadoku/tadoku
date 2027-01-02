import { holdModeration, openModeration } from './admin-moderation-helpers'
import { createContest, createLog, register } from './contest-profile'
import { accountId, admin, api, expect, hydrated, reader, test, webv3 } from './logging-fixtures'
import { apiJson } from './standings'

test('pending moderation refreshes stay perceptible across search, participant pages, logs and audit', async ({ adminContext, readerContext }) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  const contest = await createContest(adminContext)
  await register(adminContext, contest.id)
  const registration = await register(readerContext, contest.id)
  for (let i = 1; i <= 21; i++) {
    await createLog(readerContext, registration, { language: 'jpn', activity: 2, minutes: 5, tags: [] }, `Chapter ${i}`)
  }
  const readerId = await accountId(readerContext)
  const regPath = `/immersion/admin/contests/${contest.id}/moderation/participants/${readerId}/registration`
  for (let i = 0; i < 21; i++) {
    const languages = i % 2 === 0 ? ['jpn', 'spa'] : ['jpn']
    const query = new URLSearchParams()
    for (const code of languages) query.append('language', code)
    const preview = await apiJson<{ revision: string }>(adminContext.request, `${regPath}-preview?${query}`)
    const saved = await adminContext.request.put(`${api}${regPath}`, { data: { language_codes: languages, revision: preview.revision } })
    expect(saved.status()).toBe(204)
  }

  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1280, height: 900 })
  await openModeration(page, contest.id)
  const participants = page.getByRole('list', { name: 'Participants' })
  const search = page.getByRole('searchbox', { name: 'Participant name' })

  // Keep the selected participant steady during a pending search, and let opening a visible row cancel it.
  await participants.getByRole('link', { name: new RegExp(admin.name) }).click()
  await expect(page.getByRole('heading', { name: admin.name, exact: true })).toBeVisible()
  await search.fill(reader.name)
  const pendingSearch = await holdModeration(page, 'getParticipants', () => search.press('Enter'), reader.name)
  const searching = page.getByRole('status').filter({ hasText: 'Searching participants' })
  await expect(searching).toBeVisible()
  await expect(page.locator('[aria-busy="true"]', { has: participants })).toBeVisible()
  await expect(participants.getByRole('link')).toHaveCount(2)
  await expect(page.getByRole('heading', { name: admin.name, exact: true })).toBeVisible()
  await participants.getByRole('link', { name: new RegExp(reader.name) }).click()
  await expect(page.getByRole('heading', { name: reader.name, exact: true })).toBeVisible()
  await expect(search).toHaveValue('')
  await expect(searching).toHaveCount(0)
  await expect(page.locator('[aria-busy="true"]', { has: participants })).toHaveCount(0)
  await pendingSearch.continue()
  await expect(participants.getByRole('link')).toHaveCount(2)
  await expect(page.getByRole('heading', { name: reader.name, exact: true })).toBeVisible()

  // Held participant page response (filtered so beforeLoad's unfiltered page 1 check completes).
  await page.goto(`/contests/${contest.id}/moderation?q=Dev&page=2`)
  await hydrated(page)
  const backToFirst = page.getByRole('link', { name: 'Back to first page' })
  await expect(backToFirst).toBeVisible()
  const pendingPage = await holdModeration(page, 'getParticipants', () => backToFirst.click(), 'Dev')
  const loadingParticipants = page.getByRole('status').filter({ hasText: 'Loading participants' })
  await expect(loadingParticipants).toBeVisible()
  await expect(page.locator('[aria-busy="true"]', { has: backToFirst })).toBeVisible()
  await pendingPage.continue()
  await expect(participants.getByRole('link')).toHaveCount(2)
  await expect(loadingParticipants).toHaveCount(0)

  // Held logs page response.
  await participants.getByRole('link', { name: new RegExp(reader.name) }).click()
  const logsList = page.getByRole('list', { name: 'Contest logs' })
  await expect(logsList.getByRole('link')).toHaveCount(20)
  const logPages = page.getByRole('navigation', { name: 'Log pages' })
  const pendingLogs = await holdModeration(page, 'getLogs', () => logPages.getByRole('link', { name: 'Next page' }).click())
  const loadingLogs = page.getByRole('status').filter({ hasText: 'Loading logs' })
  await expect(loadingLogs).toBeVisible()
  await expect(logsList).toHaveAttribute('aria-busy', 'true')
  await expect(logsList.getByRole('link')).toHaveCount(20)
  await pendingLogs.continue()
  await expect(logsList.getByRole('link')).toHaveCount(1)
  await expect(loadingLogs).toHaveCount(0)
  await expect(logsList).not.toHaveAttribute('aria-busy', 'true')

  // Held participant audit page response.
  await page.getByRole('navigation', { name: 'Participant' }).getByRole('link', { name: 'Audit log' }).click()
  const historyList = page.getByRole('list', { name: 'Participant audit events' })
  await expect(historyList.getByRole('listitem')).toHaveCount(20)
  const historyPages = page.getByRole('navigation', { name: 'Participant audit pages' })
  const pendingHistory = await holdModeration(page, 'getAudit', () => historyPages.getByRole('link', { name: 'Next page' }).click())
  const loadingHistory = page.getByRole('status').filter({ hasText: 'Loading participant history' })
  await expect(loadingHistory).toBeVisible()
  await expect(historyList).toHaveAttribute('aria-busy', 'true')
  await expect(historyList.getByRole('listitem')).toHaveCount(20)
  await pendingHistory.continue()
  await expect(historyList.getByRole('listitem')).toHaveCount(1)
  await expect(loadingHistory).toHaveCount(0)
  await expect(historyList).not.toHaveAttribute('aria-busy', 'true')

  // Held contest audit page response.
  await page.getByRole('navigation', { name: 'Contest sections' }).getByRole('link', { name: 'Audit log' }).click()
  const auditList = page.getByRole('list', { name: 'Contest audit events' })
  await expect(auditList.getByRole('link')).toHaveCount(20)
  const auditPages = page.getByRole('navigation', { name: 'Contest audit pages' })
  const pendingAudit = await holdModeration(page, 'getAudit', () => auditPages.getByRole('link', { name: 'Next page' }).click())
  const loadingAudit = page.getByRole('status').filter({ hasText: 'Loading audit log' })
  await expect(loadingAudit).toBeVisible()
  await expect(page.locator('[aria-busy="true"]', { has: auditList })).toBeVisible()
  await expect(auditList.getByRole('link')).toHaveCount(20)
  await pendingAudit.continue()
  await expect(auditList.getByRole('link')).toHaveCount(1)
  await expect(loadingAudit).toHaveCount(0)
  await expect(page.locator('[aria-busy="true"]', { has: auditList })).toHaveCount(0)
})
