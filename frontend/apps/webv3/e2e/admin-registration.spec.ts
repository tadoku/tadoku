import type { BrowserContext, Page } from '@playwright/test'
import { openModeration, replaceJapaneseWithSpanish } from './admin-moderation-helpers'
import { createContest, createLog, fitsViewport, register, submitLog, type Contest, type Log } from './contest-profile'
import { accountId, admin, api, expect, hydrated, reader, storedLearner, test, webv3 } from './logging-fixtures'
import { sessionChange } from './session-change'
import { apiJson, score } from './standings'

test('a registration confirmation disappears when the viewer loses access', async ({ adminContext, readerContext, readerCookies }) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  const contest = await createContest(adminContext)
  await submitLog(readerContext, contest.id, 'Morning radio')
  const page = await adminContext.newPage()
  await openModeration(page, contest.id)
  await replaceJapaneseWithSpanish(page)
  const confirmation = page.getByText(`Registration updated for ${reader.name}`)
  await confirmation.hover()
  await sessionChange(page).switchTo(readerCookies)
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
  expect(await confirmation.count()).toBe(0)
})

test('a stale preview keeps the default participant’s draft when the lead changes', async ({ adminContext, readerContext }) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  const contest = await createContest(adminContext)
  await submitLog(adminContext, contest.id, 'Morning radio')
  const registration = await register(readerContext, contest.id, ['jpn', 'spa'])
  const log = await createLog(readerContext, registration, { language: 'jpn', activity: 2, minutes: 20, tags: [] }, 'First chapter')

  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(`/contests/${contest.id}/moderation`)
  await hydrated(page)
  const rows = page.getByRole('list', { name: 'Participants' }).getByRole('link')
  await expect(rows).toContainText([reader.name, admin.name])
  await expect(page).toHaveURL(url => !url.searchParams.has('participant'))
  await saveStalePreview(page, readerContext, contest, log)
  await expect(rows).toContainText([admin.name, reader.name])
  await expect(rows.last()).toHaveAttribute('aria-current', 'page')

  await page.reload()
  await expect(page.getByRole('heading', { name: reader.name, exact: true })).toBeVisible()
  await expect(page.getByText(/0 logs · Japanese, Spanish$/)).toBeVisible()
  await rows.first().click()
  await expect(page.getByRole('heading', { name: admin.name, exact: true })).toBeVisible()
  await expect(page.getByText(/1 log · Japanese$/)).toBeVisible()
})

const paged = test.extend<{ crowdedContest: Contest }>({
  crowdedContest: [async ({ browser, adminContext }, use) => {
    test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
    const contest = await createContest(adminContext)
    const adminRegistration = await register(adminContext, contest.id)
    await createLog(adminContext, adminRegistration, { language: 'jpn', activity: 2, minutes: 2, tags: [] }, 'News')
    for (let i = 0; i < 19; i++) {
      const { cookies } = await storedLearner(browser, false, `field-${i}`)
      const context = await browser.newContext()
      await context.addCookies(cookies)
      await submitLog(context, contest.id, 'Morning radio')
      await context.close()
    }
    await use(contest)
  }, { timeout: 32 * 60_000 }], // A shared API allows ten new accounts per 15-minute window.
})

paged('a stale preview keeps the draft when the participant falls off the page', async ({ adminContext, readerContext, crowdedContest }) => {
  const registration = await register(readerContext, crowdedContest.id, ['jpn', 'spa'])
  const log = await createLog(readerContext, registration, { language: 'jpn', activity: 2, minutes: 6, tags: [] }, 'First chapter')
  const page = await adminContext.newPage()
  await page.goto(`/contests/${crowdedContest.id}/moderation`)
  await hydrated(page)
  const rows = page.getByRole('list', { name: 'Participants' }).getByRole('link')
  const participant = rows.filter({ hasText: reader.name })
  await expect(rows).toHaveCount(20)
  await expect(rows.last()).toContainText(reader.name)
  await participant.click()
  await saveStalePreview(page, readerContext, crowdedContest, log)
  await expect(participant).toHaveCount(0)
  await expect(rows.last()).toContainText(admin.name)

  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByText('Participant not on this page', { exact: true }).filter({ visible: true })).toBeVisible()
  await page.getByRole('navigation', { name: 'Participant pages' }).getByRole('link', { name: 'Next page' }).click()
  await expect(rows).toHaveCount(1)
  await expect(page.getByRole('heading', { name: reader.name, exact: true })).toBeVisible()
  await expect(page.getByText(/0 logs · Japanese, Spanish$/)).toBeVisible()
})

async function saveStalePreview(page: Page, readerContext: BrowserContext, contest: Contest, log: Log) {
  await page.getByRole('button', { name: 'Update registration' }).click()
  await page.getByRole('button', { name: 'Remove Japanese' }).click()
  const save = page.getByRole('button', { name: 'Save changes' })
  await expect(save).toHaveAccessibleDescription(`1 log worth ${score.format(log.score)} points will be withdrawn from this contest.`)

  const deleted = await readerContext.request.delete(`${api}/immersion/logs/${log.id}`)
  expect(deleted.ok()).toBe(true)
  await save.click()
  await expect(page.getByText(`${reader.name} · ${contest.title}`)).toBeVisible()
  await expect(page.getByText('Nothing saved. Review the latest impact.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Remove Spanish' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Remove Japanese' })).toHaveCount(0)
  await expect(save).toHaveAccessibleDescription('No logs will be withdrawn.')
  await expect(save).toBeEnabled()
}

test('an admin reviews a changed withdrawal before updating a registration', async ({ adminContext, readerContext, readerCookies }) => {
  test.skip(!webv3 || !api || !admin.email || !reader.email, 'Set development URLs and fixture credentials')
  const contest = await createContest(adminContext)
  const registration = await register(readerContext, contest.id)
  const listening = { language: 'jpn', activity: 2 as const, minutes: 10, tags: [] }
  const log = await createLog(readerContext, registration, listening, 'First chapter')
  const page = await adminContext.newPage()
  await page.goto(`/contests/${contest.id}/moderation`)
  await hydrated(page)
  await page.getByRole('list', { name: 'Participants' }).getByRole('link', { name: new RegExp(reader.name) }).press('Enter')
  const edit = page.getByRole('button', { name: 'Update registration' })
  await edit.click()
  const save = page.getByRole('button', { name: 'Save changes' })
  await expect(save).toBeDisabled()
  await page.getByRole('combobox', { name: 'Languages' }).fill('Spanish')
  await page.getByRole('option', { name: 'Spanish', exact: true }).click()
  await expect(page.getByText('No logs will be withdrawn.')).toBeVisible()
  await page.getByRole('button', { name: 'Remove Japanese' }).click()
  await expect(save).toHaveAccessibleDescription(`1 log worth ${score.format(log.score)} points will be withdrawn from this contest.`)

  await createLog(readerContext, registration, listening, 'Next chapter')
  const preview = await apiJson<{ removed_score: number }>(adminContext.request,
    `/immersion/admin/contests/${contest.id}/moderation/participants/${await accountId(readerContext)}/registration-preview?language=spa`)
  await save.click()
  await expect(page.getByText('Nothing saved. Review the latest impact.')).toBeVisible()
  await expect(save).toHaveAccessibleDescription(`2 logs worth ${score.format(preview.removed_score)} points will be withdrawn from this contest.`)
  await expect(page.getByRole('list', { name: 'Participants' })).toContainText('2 logs')
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await fitsViewport(page)).toBe(true)
  await save.click()
  await expect(page.getByText('No logs in this contest.')).toBeVisible()
  await expect(page.getByText(/0 logs · Spanish/)).toBeVisible()
  await page.getByRole('navigation', { name: 'Participant' }).getByRole('link', { name: 'Audit log' }).click()
  const history = page.getByRole('list', { name: 'Participant audit events' })
  await expect(history.getByRole('heading', { name: 'Registration updated' })).toHaveCount(1)
  await expect(history).toContainText('Japanese → Spanish')
  await page.reload()
  await expect(history).toContainText('2 logs withdrawn')
  await edit.click()
  await expect(page.getByRole('button', { name: 'Remove Spanish' })).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(history).toBeVisible()

  await edit.click()
  await page.getByRole('combobox', { name: 'Languages' }).fill('Japanese')
  await page.getByRole('option', { name: 'Japanese', exact: true }).click()
  await expect(save).toBeEnabled()
  await sessionChange(page).switchTo(readerCookies)
  await save.click()
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
  await expect(save).toHaveCount(0)
})

paged('paging through participants keeps an unsaved registration draft without applying it', async ({ adminContext, readerContext, crowdedContest }) => {
  const registration = await register(readerContext, crowdedContest.id, ['jpn', 'spa'])
  const log = await createLog(readerContext, registration, { language: 'jpn', activity: 2, minutes: 6, tags: [] }, 'First chapter')
  const page = await adminContext.newPage()
  await openModeration(page, crowdedContest.id)
  const rows = page.getByRole('list', { name: 'Participants' }).getByRole('link')
  const participant = rows.filter({ hasText: reader.name })
  await participant.click()
  await page.getByRole('button', { name: 'Update registration' }).click()
  await page.getByRole('button', { name: 'Remove Japanese' }).click()
  const save = page.getByRole('button', { name: 'Save changes' })
  const impact = `1 log worth ${score.format(log.score)} points will be withdrawn from this contest.`
  await expect(save).toHaveAccessibleDescription(impact)

  const pages = page.getByRole('navigation', { name: 'Participant pages' })
  for (const [link, count] of [['Next page', 1], ['Previous page', 20]] as const) {
    await pages.getByRole('link', { name: link }).click()
    await expect(rows).toHaveCount(count)
    await expect(page.getByText(`${reader.name} · ${crowdedContest.title}`)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Remove Spanish' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Remove Japanese' })).toHaveCount(0)
    await expect(save).toHaveAccessibleDescription(impact)
    await expect(save).toBeEnabled()
  }
  await expect(participant).toHaveAttribute('aria-current', 'page')
  await page.getByRole('button', { name: 'Cancel' }).click()
  await page.reload()
  await expect(page.getByRole('heading', { name: reader.name, exact: true })).toBeVisible()
  await expect(page.getByText(/1 log · Japanese, Spanish$/)).toBeVisible()
})
