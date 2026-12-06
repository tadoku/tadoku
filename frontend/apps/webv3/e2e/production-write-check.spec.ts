import type { BrowserContext } from '@playwright/test'
import { accountId, amountInput, api, chooseLogAction, createLog, expect, openForm, reader, saveButton, test, webv3 } from './logging-fixtures'

/** Every log this check saves carries this description prefix, so a leftover is found even when its save never answered. */
const marker = 'production-write-check'

/** The account's logs this check saved and nothing deleted, newest first. */
async function markedLogs(context: BrowserContext, userId: string) {
  const response = await context.request.get(`${api}/immersion/users/${userId}/logs?page_size=100&page=0`)
  expect(response.ok(), `listing the account's logs answered ${response.status()}`).toBeTruthy()
  const { logs } = await response.json() as { logs: { id: string; description?: string }[] }
  return logs.filter(log => log.description?.startsWith(marker)).map(log => log.id)
}

/**
 * The write check `.github/workflows/webv3-production-canary.yaml` runs only when dispatched with `journey: write`. It
 * saves a personal log, submitted to no contest so no standing counts it, and deletes it.
 */
test('a signed-in member saves a personal log and deletes it, leaving no log behind', async ({ page, readerContext }) => {
  test.skip(!webv3 || !api || !reader.email, 'Set WEBV3_BASE_URL, TADOKU_API_URL and the canary account')
  test.setTimeout(90_000)
  const userId = await accountId(readerContext)

  await openForm(page)
  await page.getByLabel('Language', { exact: true }).selectOption('jpn')
  await page.getByLabel('Activity', { exact: true }).selectOption({ label: 'Reading' })
  await amountInput(page).fill('1')
  await page.getByLabel(/^Description/).fill(`${marker} ${new Date().toISOString()}`)
  await expect(saveButton(page)).toBeEnabled()
  const logId = await createLog(page)

  const saved = await readerContext.request.get(`${api}/immersion/logs/${logId}`)
  expect(saved.ok(), `reading the saved log answered ${saved.status()}`).toBeTruthy()
  const { registrations = [] } = await saved.json() as { registrations?: unknown[] }
  expect(registrations, 'the log is submitted to no contest').toEqual([])

  await chooseLogAction(page, 'Delete log')
  await page.getByRole('dialog', { name: 'Delete this log?' }).getByRole('button', { name: 'Delete log', exact: true }).click()
  await page.waitForURL(new RegExp(`/profile/${userId}/statistics`))
  expect((await readerContext.request.get(`${api}/immersion/logs/${logId}`)).status(), 'the deleted log').toBe(404)
})

/**
 * Runs after every attempt, failed or timed out included, within its own timeout: deletes each log this check saved,
 * this attempt's and any an earlier run left, then fails naming any that remain.
 */
test.afterEach(async ({ readerContext }) => {
  if (!webv3 || !api || !reader.email) return
  const userId = await accountId(readerContext)
  for (const id of await markedLogs(readerContext, userId)) {
    const deleted = await readerContext.request.delete(`${api}/immersion/logs/${id}`)
    expect.soft(deleted.ok(), `deleting leftover log ${id} answered ${deleted.status()}`).toBeTruthy()
  }
  expect(await markedLogs(readerContext, userId), 'write-check logs left on the account').toEqual([])
})
