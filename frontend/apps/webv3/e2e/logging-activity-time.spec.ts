import type { BrowserContext, Locator, Page } from '@playwright/test'
import { amountInput, api, branch, createLog, expect, isSaveRequest, openForm, reader, saveButton, test, webv3 } from './logging-fixtures'

const activity = (page: Page) => page.getByLabel('Activity', { exact: true })
const timeSpent = (page: Page) => page.getByRole('spinbutton', { name: /^Time spent/ })
/** Whether the field holds text that is not a number, which the browser reports as an empty value. */
const unfinished = (input: Locator) => input.evaluate((element: HTMLInputElement) => element.validity.badInput)

async function record(context: BrowserContext, id: string) {
  const response = await context.request.get(`${api}/immersion/logs/${id}`)
  expect(response.headers()['x-dev-selected']).toBe(branch)
  return response.json()
}

test('changing the activity keeps an optional time and clears a required one', async ({ readerContext }, testInfo) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  const page = await readerContext.newPage()
  const time = timeSpent(page)
  await openForm(page)

  await activity(page).selectOption({ label: 'Reading' })
  await amountInput(page).fill('20')
  await time.fill('30')
  // Listening requires a time, where an empty field gives an error.
  await activity(page).selectOption({ label: 'Listening' })
  await expect(time).toHaveValue('')
  await expect(time).not.toHaveAccessibleName(/optional/)

  await time.fill('45')
  await activity(page).selectOption({ label: 'Reading' })
  await expect(time).toHaveValue('45')
  await expect(amountInput(page)).toHaveValue('')

  await time.fill('30')
  // Writing counts in other units, and its time is optional too.
  await activity(page).selectOption({ label: 'Writing' })
  await expect(amountInput(page)).toHaveValue('')
  await expect(time).toHaveValue('30')
  await expect(time).toHaveAccessibleName(/optional/)
  await page.screenshot({ path: testInfo.outputPath('reading-to-writing.png') })

  await amountInput(page).fill('200')
  const saved = await record(readerContext, await createLog(page))
  expect(saved).toMatchObject({ activity: { name: 'Writing' }, amount: 200, duration_seconds: 1800 })
})

test('changing the activity keeps the error on a kept time', async ({ readerContext }, testInfo) => {
  test.skip(!webv3 || !reader.email, 'Set development fixture credentials')
  const page = await readerContext.newPage()
  const time = timeSpent(page)
  await openForm(page)

  await activity(page).selectOption({ label: 'Reading' })
  await amountInput(page).fill('20')
  await time.fill('0')
  await saveButton(page).click()
  await expect(time).toHaveAccessibleDescription('Enter minutes greater than zero.')

  await activity(page).selectOption({ label: 'Writing' })
  await expect(time).toHaveValue('0')
  await expect(time).toHaveAccessibleDescription('Enter minutes greater than zero.')
  await page.screenshot({ path: testInfo.outputPath('kept-error.png') })

  await activity(page).selectOption({ label: 'Listening' })
  await saveButton(page).click()
  await expect(time).toHaveAccessibleDescription('Enter minutes.')
  // Reading doesn't require the time that Listening asked for.
  await activity(page).selectOption({ label: 'Reading' })
  await expect(time).toHaveAccessibleName(/optional/)
  await expect(time).toHaveAccessibleDescription('')
})

test('changing the activity keeps an unfinished time until a time is required', async ({ readerContext }, testInfo) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  const page = await readerContext.newPage()
  const time = timeSpent(page)
  await openForm(page)
  let saves = 0
  page.on('request', request => { if (isSaveRequest(request)) saves++ })

  await activity(page).selectOption({ label: 'Reading' })
  await time.pressSequentially('30e')
  expect(await unfinished(time)).toBe(true)
  await activity(page).selectOption({ label: 'Writing' })
  expect(await unfinished(time)).toBe(true)
  await amountInput(page).fill('200')
  await saveButton(page).click()
  await expect(time).toHaveAccessibleDescription('Enter minutes.')
  await expect(time).toBeFocused()
  expect(saves).toBe(0)
  await page.screenshot({ path: testInfo.outputPath('unfinished-time.png') })

  await activity(page).selectOption({ label: 'Listening' })
  await expect(time).not.toHaveAccessibleName(/optional/)
  expect(await unfinished(time)).toBe(false)
  // The cleared text no longer stops a save without a time.
  await activity(page).selectOption({ label: 'Reading' })
  await amountInput(page).fill('20')
  const saved = await record(readerContext, await createLog(page))
  expect(saved).toMatchObject({ activity: { name: 'Reading' }, amount: 20 })
  expect(saved.duration_seconds).toBeUndefined()
})
