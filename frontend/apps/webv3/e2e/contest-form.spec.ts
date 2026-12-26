import { randomUUID } from 'node:crypto'
import { admin, api, expect, hydrated, isSaveRequest, statValue, test, webv3 } from './logging-fixtures'

test('an administrator creates an official round with dates last year', async ({ adminContext }, testInfo) => {
  test.skip(!webv3 || !api, 'Set WEBV3_BASE_URL and TADOKU_API_URL')
  test.skip(!admin.email || !admin.password, 'Set E2E_SECOND_EMAIL and E2E_SECOND_PASSWORD')
  const page = await adminContext.newPage()
  await page.goto('/contests/new')
  await hydrated(page)

  // Keep the seeded round as the latest official contest for other journeys.
  const year = new Date().getUTCFullYear() - 1
  const title = `Webv3 official round ${randomUUID().slice(0, 8)}`
  await page.getByRole('textbox', { name: 'Title', exact: true }).fill(title)
  await page.getByLabel('Start date').fill(`${year}-01-01`)
  await page.getByLabel('End date').fill(`${year}-01-31`)
  await page.getByLabel('Sign-up deadline').fill(`${year}-01-15`)
  await page.getByLabel('Official round').check()

  // The first save never reaches the server, as on a lost connection: the form says so and keeps the draft.
  let dropped = false
  await page.route('**/*', route => {
    if (dropped || !isSaveRequest(route.request())) return route.continue()
    dropped = true
    return route.abort()
  })
  const create = page.getByRole('button', { name: 'Create contest', exact: true })
  await create.click()
  await expect(page.locator('form').getByRole('alert')).toContainText('We could not confirm whether the contest was created.')
  await expect(page.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(title)
  await expect(page.getByLabel('Official round')).toBeChecked()
  await page.screenshot({ path: testInfo.outputPath('create-failed.png'), fullPage: true })
  await create.click()

  await expect(page).toHaveURL(/\/contests\/[0-9a-f-]{36}\/leaderboard\/1$/)
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible()
  await expect(statValue(page, 'Dates')).toHaveText(`1 Jan – 31 Jan ${year}`)
  // Only official rounds list Tadoku as the organizer. Community contests name their creator.
  await expect(statValue(page, 'Organized by')).toHaveText('Tadoku')
  await page.screenshot({ path: testInfo.outputPath('official-round.png'), fullPage: true })
})
