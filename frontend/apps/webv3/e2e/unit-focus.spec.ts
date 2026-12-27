import { checkFocus } from '../../../e2e/focus-contrast'
import { amountInput, expect, openForm, reader, saveButton, test, webv3 } from './logging-fixtures'

for (const colorScheme of ['light', 'dark'] as const) {
  test(`Amount to Unit focus contrast in ${colorScheme}`, async ({ returningLearner }, testInfo) => {
    test.skip(!webv3 || !reader.email, 'Set development fixture credentials')
    const page = await returningLearner.context.newPage()
    await page.emulateMedia({ colorScheme })
    await openForm(page)
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    await page.getByLabel('Language', { exact: true }).selectOption('jpn')
    await page.getByLabel('Activity', { exact: true }).selectOption({ label: 'Reading' })
    const amount = amountInput(page)
    const unit = page.getByLabel('Unit', { exact: true })
    await amount.fill('3')
    await checkFocus(unit, 'Tab', `unit-${colorScheme}`, testInfo)
    await amount.fill('0')
    await saveButton(page).click()
    await expect(amount).toHaveAttribute('aria-invalid', 'true')
    await amount.focus()
    await checkFocus(unit, 'Tab', `invalid-unit-${colorScheme}`, testInfo)
  })
}
