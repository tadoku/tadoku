import { amountInput, expect, openForm, reader, test, webv3 } from './logging-fixtures'

test('changing the activity keeps an optional time and clears a required one', async ({ readerContext }, testInfo) => {
  test.skip(!webv3 || !reader.email, 'Set development fixture credentials')
  const page = await readerContext.newPage()
  const activity = page.getByLabel('Activity', { exact: true })
  const time = page.getByRole('spinbutton', { name: /^Time spent/ })
  await openForm(page)

  await activity.selectOption({ label: 'Reading' })
  await amountInput(page).fill('20')
  await time.fill('30')
  // Writing counts in other units, and its time is optional too.
  await activity.selectOption({ label: 'Writing' })
  await expect(amountInput(page)).toHaveValue('')
  await expect(time).toHaveValue('30')
  await expect(time).toHaveAccessibleName(/optional/)
  await page.screenshot({ path: testInfo.outputPath('reading-to-writing.png') })

  // Listening requires a time, where an empty field gives an error.
  await activity.selectOption({ label: 'Listening' })
  await expect(time).toHaveValue('')
  await expect(time).not.toHaveAccessibleName(/optional/)

  await time.fill('45')
  await activity.selectOption({ label: 'Reading' })
  await expect(time).toHaveValue('45')
  await expect(amountInput(page)).toHaveValue('')
})
