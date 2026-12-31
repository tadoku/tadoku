import type { ModerationParticipants } from 'api-client'
import { openContests } from './admin-moderation-helpers'
import { createContest, createLog, register, submitLog } from './contest-profile'
import { admin, api, expect, reader, test, webv3 } from './logging-fixtures'
import { apiJson, score } from './standings'

test('a stale preview keeps the default participant’s draft when the lead changes', async ({ adminContext, readerContext }) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  const contest = await createContest(adminContext)
  await submitLog(adminContext, contest.id, 'Morning radio')
  const registration = await register(readerContext, contest.id, ['jpn', 'spa'])
  const log = await createLog(readerContext, registration, { language: 'jpn', activity: 2, minutes: 20, tags: [] }, 'First chapter')

  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1280, height: 900 })
  const picker = await openContests(page, adminContext, contest.id)
  await picker.selectOption(contest.id)
  const rows = page.getByRole('list', { name: 'Participants' }).getByRole('link')
  await expect(rows).toContainText([reader.name, admin.name])
  await expect(page).toHaveURL(url => !url.searchParams.has('participant'))
  await page.getByRole('button', { name: 'Update registration' }).click()
  await page.getByRole('button', { name: 'Remove Japanese' }).click()
  const save = page.getByRole('button', { name: 'Save changes' })
  await expect(save).toHaveAccessibleDescription(`1 log worth ${score.format(log.score)} points will be withdrawn from this contest.`)

  const deleted = await readerContext.request.delete(`${api}/immersion/logs/${log.id}`)
  expect(deleted.ok()).toBe(true)
  await save.click()
  await expect(rows).toContainText([admin.name, reader.name])
  await expect(rows.last()).toHaveAttribute('aria-current', 'page')
  await expect(page.getByText(`${reader.name} · ${contest.title}`)).toBeVisible()
  await expect(page.getByText('Nothing saved. Review the latest impact.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Remove Spanish' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Remove Japanese' })).toHaveCount(0)
  await expect(save).toHaveAccessibleDescription('No logs will be withdrawn.')
  await expect(save).toBeEnabled()

  const { participants } = await apiJson<ModerationParticipants>(adminContext.request,
    `/immersion/admin/contests/${contest.id}/moderation/participants`)
  expect(participants).toMatchObject([
    { display_name: admin.name, language_codes: ['jpn'] },
    { display_name: reader.name, language_codes: ['jpn', 'spa'] },
  ])
})
