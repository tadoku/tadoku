import type { Page } from '@playwright/test'
import {
  amountInput,
  api,
  branch,
  chooseLogAction,
  createLog,
  expect,
  openForm,
  reader,
  saveButton,
  statValue,
  test,
  webv3,
} from './logging-fixtures'
import { score } from './standings'

const estimate = (page: Page) => page.getByText(/^Estimated score:/).getByRole('strong')
const saveChanges = (page: Page) => page.getByRole('button', { name: 'Save', exact: true })

test('the log form refuses amounts that would change on save', async ({ readerContext }) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  const page = await readerContext.newPage()
  await openForm(page)
  await page.getByLabel('Language', { exact: true }).selectOption('jpn')
  await page.getByLabel('Activity', { exact: true }).selectOption({ label: 'Reading' })
  const amount = amountInput(page)
  await amount.fill('12345678.9')
  await saveButton(page).click()
  await expect(amount).toBeFocused()
  await expect(amount).toHaveAccessibleDescription('This amount would round to 12345679.')
  await expect(estimate(page)).toHaveText('—')

  await amount.fill('1048576.25')
  await saveButton(page).click()
  await expect(amount).toHaveAccessibleDescription('This amount would round to 1048576.2.')

  await amount.fill('17.1')
  const id = await createLog(page)
  await expect(statValue(page, 'Amount')).toContainText('17.1 ')
  await chooseLogAction(page, 'Edit log')
  await expect(amount).toHaveValue('17.1')
  await amount.fill('16777217')
  await saveChanges(page).click()
  await expect(amount).toHaveAccessibleDescription('This amount would round to 16777216.')
  await page.reload()
  await expect(amount).toHaveValue('17.1')

  await amount.fill('16777218')
  await saveChanges(page).click()
  await expect(page).toHaveURL(`${webv3}/logs/${id}`)
  await expect(statValue(page, 'Amount')).toContainText('16,777,218 ')
})

test('a saved Reading amount just above a rounding tie survives a description edit', async ({ learner }) => {
  const draft = { language_code: 'jpn', activity_id: 1, amount: 6.2038205e29, unit_key: 'pages', tags: [] }
  const saved = await learner.context.request.post(`${api}/immersion/logs`, { data: draft })
  expect(saved.ok()).toBe(true)
  const { id } = await saved.json() as { id: string }
  const page = await learner.context.newPage()
  await page.goto(`/logs/${id}/edit`)
  await expect(saveChanges(page)).toBeEnabled({ timeout: 15_000 })
  await expect(amountInput(page)).toHaveValue(String(draft.amount))
  const preview = await learner.context.request.post(`${api}/immersion/logs/score-preview`, { data: draft })
  expect(preview.status()).toBe(200)
  await expect(estimate(page)).toHaveText(score.format((await preview.json()).platform.score))
  await page.getByLabel(/^Description/).fill('Updated note')
  await saveChanges(page).click()
  await expect(page).toHaveURL(`${webv3}/logs/${id}`)
  const after = await learner.context.request.get(`${api}/immersion/logs/${id}`)
  expect(after.headers()['x-dev-selected']).toBe(branch)
  expect(await after.json()).toMatchObject({ amount: draft.amount, description: 'Updated note' })
})
