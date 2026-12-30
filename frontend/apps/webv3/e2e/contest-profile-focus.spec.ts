import { createContest, createLog, profilePath, register, type NewLog } from './contest-profile'
import { accountId, admin, expect, hydrated, linkTo, reader, test } from './logging-fixtures'

test('Back from Logs goes directly to the leaderboard heading after moderation', async ({ readerContext, adminContext }) => {
  test.skip(!reader.email || !admin.email, 'Set both development fixture identities')
  const contest = await createContest(adminContext)
  const registration = await register(readerContext, contest.id)
  const listening: NewLog = { language: 'jpn', activity: 2, minutes: 10, tags: [] }
  await createLog(readerContext, registration, listening, 'First listening session')
  await createLog(readerContext, registration, listening, 'Second listening session')

  const page = await adminContext.newPage()
  const leaderboard = `/contests/${contest.id}/leaderboard/1`
  await page.goto(leaderboard)
  await hydrated(page)
  await linkTo(page, profilePath(contest.id, await accountId(readerContext))).first().click()
  const remove = page.getByRole('button', { name: 'Remove from contest' })
  await expect(remove).toHaveCount(2)
  await remove.first().press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Remove log from contest' })
  await dialog.getByLabel('Reason').fill('Duplicate entry')
  await dialog.getByRole('button', { name: 'Yes, remove it' }).press('Enter')
  await expect(remove).toHaveCount(1)
  await expect(page.getByRole('heading', { name: 'Logs', exact: true })).toBeFocused()

  const focused = await page.evaluateHandle(() => {
    const headings: string[] = []
    document.addEventListener('focusin', event => {
      if (event.target instanceof HTMLHeadingElement) headings.push(event.target.tagName)
    })
    return headings
  })
  await page.goBack()
  await expect(page).toHaveURL(leaderboard)
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  expect(await focused.jsonValue()).toEqual(['H1'])
  await page.close()
})
