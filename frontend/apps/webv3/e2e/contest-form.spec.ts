import { randomUUID } from 'node:crypto'
import type { BrowserContext, Page } from '@playwright/test'
import { accountId, admin, api, expect, hydrated, isSaveRequest, reader, statValue, test, webv3 } from './logging-fixtures'

const utcDay = (offset = 0) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)
const createdId = (page: Page) => new URL(page.url()).pathname.split('/')[2]

async function expectStored(context: BrowserContext, id: string, expected: Record<string, unknown>) {
  const contest = await (await context.request.get(`${api}/immersion/contests/${id}`)).json() as Record<string, unknown>
  expect(contest).toMatchObject({ ...expected, owner_user_id: await accountId(context) })
}

test('a member creates a community contest that starts today', async ({ readerContext }, testInfo) => {
  test.skip(!webv3 || !api, 'Set WEBV3_BASE_URL and TADOKU_API_URL')
  test.skip(!reader.email || !reader.password, 'Set E2E_READER_EMAIL and E2E_READER_PASSWORD')
  const permission = await readerContext.request.get(`${api}/immersion/contests/create-permissions`)
  expect(permission.status(), 'Dev Reader must be at least 28 days old with fewer than 12 contests this year; use a fresh tenant').toBe(200)
  const page = await readerContext.newPage()
  await page.goto('/contests/new')
  await hydrated(page)

  const title = `Webv3 member contest ${randomUUID().slice(0, 8)} `.padEnd(254, '本') + '📖'
  const titleField = page.getByRole('textbox', { name: 'Title', exact: true })
  const [start, end, deadline] = [utcDay(), utcDay(30), utcDay(14)]
  await titleField.fill(' abc ')
  await page.getByLabel('Start date').fill(start)
  await page.getByLabel('End date').fill(end)
  const signUp = page.getByLabel('Sign-up deadline')
  await signUp.fill(utcDay(-1))
  await expect(page.getByLabel('Official round')).toHaveCount(0)
  const create = page.getByRole('button', { name: 'Create contest', exact: true })
  await create.click()
  await expect(page.getByText('Use a title of at least 4 characters.')).toBeVisible()
  await expect(titleField).toBeFocused()

  await titleField.fill(` \u0085${title}\u3000 `)
  await create.click()
  await expect(signUp).toHaveAccessibleDescription(/Choose today or a later date for the sign-up deadline\. The contest was not created\./)
  await page.screenshot({ path: testInfo.outputPath('deadline-refused.png'), fullPage: true })
  await signUp.fill(deadline)
  await create.click()

  await expect(page).toHaveURL(/\/contests\/[0-9a-f-]{36}\/leaderboard\/1$/)
  await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('member-contest.png'), fullPage: true })
  await expectStored(readerContext, createdId(page), {
    title, official: false, contest_start: start, contest_end: end, registration_end: deadline,
  })
})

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
  await expectStored(adminContext, createdId(page), {
    title, official: true, contest_start: `${year}-01-01`, contest_end: `${year}-01-31`, registration_end: `${year}-01-15`,
  })
})
