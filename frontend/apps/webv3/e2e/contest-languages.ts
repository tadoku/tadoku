import type { Locator, Page } from '@playwright/test'
import { expect } from './logging-fixtures'

export async function checkLanguageSearch(page: Page, input: Locator, screenshot: string) {
  await input.press('ArrowDown')
  await expect(page.getByRole('option', { name: 'Vietnamese', exact: true })).toBeVisible()
  for (const query of ['Chinese (Mandarin)', 'Chinese Mandarin', 'ChineseMandarin']) {
    await input.fill(query)
    await expect(page.getByRole('option', { name: 'Chinese (Mandarin)', exact: true })).toBeVisible()
  }
  await page.screenshot({ path: screenshot })
  await input.fill('Japanese ')
  await expect(page.getByRole('option', { name: 'Japanese', exact: true })).toBeVisible()
}
