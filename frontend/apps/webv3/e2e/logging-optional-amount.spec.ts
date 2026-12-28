import type { BrowserContext } from '@playwright/test'
import { api, branch, chooseLogAction, expect, isSaveRequest, logDescription, reader, test, webv3 } from './logging-fixtures'
import { score } from './standings'

async function savedLog(context: BrowserContext, id: string) {
  const response = await context.request.get(`${api}/immersion/logs/${id}`)
  expect(response.headers()['x-dev-selected']).toBe(branch)
  const { description, amount, unit_key, duration_seconds, score } = await response.json()
  return { description, amount, unit_key, duration_seconds, score }
}

for (const [activity, activityId] of [['Reading', 1], ['Writing', 3]] as const) {
  test(`a time-only ${activity} log accepts a blank amount but rejects an incomplete number`, async ({ page, readerContext }, testInfo) => {
    test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
    test.setTimeout(60_000)
    const created = await readerContext.request.post(`${api}/immersion/logs`, {
      data: { language_code: 'jpn', activity_id: activityId, duration_seconds: 1200, tags: [] },
    })
    expect(created.status()).toBe(200)
    const { id } = await created.json()
    await page.goto(`/logs/${id}/edit`)
    const save = page.getByRole('button', { name: 'Save', exact: true })
    await expect(save).toBeEnabled({ timeout: 15_000 })
    const amount = page.getByRole('spinbutton', { name: /^Amount/ })
    let saves = 0
    page.on('request', request => { if (isSaveRequest(request)) saves++ })
    await amount.pressSequentially('1e')
    expect(await amount.evaluate((input: HTMLInputElement) => input.validity.badInput)).toBe(true)
    await save.click()
    await expect(amount).toHaveAccessibleDescription('Enter an amount.')
    await expect(amount).toBeFocused()
    expect(saves).toBe(0)
    await page.screenshot({ path: testInfo.outputPath('incomplete-amount.png') })

    await amount.press('ControlOrMeta+a')
    await amount.press('Backspace')
    await expect(amount).not.toHaveAttribute('aria-invalid', 'true')
    await page.getByLabel(/^Time spent/).fill('25')
    await save.click()
    await expect(page).toHaveURL(`${webv3}/logs/${id}`, { timeout: 15_000 })
    await page.reload()
    await expect(page.getByText('25 min', { exact: true })).toBeVisible()
    await expect(page.getByText('Amount', { exact: true })).toHaveCount(0)
    await page.screenshot({ path: testInfo.outputPath('duration-only.png') })
  })

  test(`editing a time-only ${activity} log keeps its saved seconds, score and absent unit`, async ({ page, readerContext }) => {
    test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
    const data = { language_code: 'jpn', activity_id: activityId, duration_seconds: 1200, tags: [] }
    const created = await readerContext.request.post(`${api}/immersion/logs`, { data })
    expect(created.status()).toBe(200)
    const { id } = await created.json()
    const before = await savedLog(readerContext, id)
    expect(before).toMatchObject({ duration_seconds: 1200, score: expect.any(Number), unit_key: undefined })
    await page.goto(`/logs/${id}`)
    await expect(page.getByText('20 min', { exact: true })).toBeVisible()
    await expect(page.getByText('Amount', { exact: true })).toHaveCount(0)

    await chooseLogAction(page, 'Edit log')
    const save = page.getByRole('button', { name: 'Save', exact: true })
    const timeSpent = page.getByLabel(/^Time spent/)
    await expect(save).toBeEnabled({ timeout: 15_000 })
    await expect(page.getByRole('spinbutton', { name: /^Amount/ })).toHaveValue('')
    const preview = await readerContext.request.post(`${api}/immersion/logs/score-preview`, { data })
    expect(preview.status()).toBe(200)
    await expect(page.getByText(/^Estimated score:/).getByRole('strong')).toHaveText(score.format((await preview.json()).platform.score))
    await timeSpent.fill('0')
    await save.click()
    await expect(timeSpent).toBeFocused()
    await timeSpent.fill('20')
    const text = `edited-${activity}-${Date.now()}`
    await page.getByLabel(/^Description/).fill(text)
    await save.click()
    await expect(page).toHaveURL(`${webv3}/logs/${id}`)
    await page.reload()
    await expect(logDescription(page)).toHaveText(text)
    await expect(page.getByText('20 min', { exact: true })).toBeVisible()
    await expect(page.getByText('Amount', { exact: true })).toHaveCount(0)

    expect(await savedLog(readerContext, id)).toEqual({ ...before, description: text })
  })
}
