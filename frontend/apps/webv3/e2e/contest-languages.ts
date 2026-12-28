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

export async function checkRegistrationRefusals(page: Page, openId: string, closedId: string) {
  const register = page.getByRole('button', { name: 'Register' })
  let unknownReason = true
  await page.route('**/_serverFn/**', async route => {
    const body = route.request().postData()
    if (route.request().method() !== 'POST' || !body?.includes(openId)) return route.continue()
    const postData = body.replaceAll(openId, closedId)
    if (!unknownReason) return route.continue({ postData })
    const response = await route.fetch({ postData })
    const result = await response.text()
    expect(result).toContain('"closed"')
    await route.fulfill({ response, body: result.replace('"closed"', '"new-server-reason"') })
  })
  await register.click()
  await expect(page.getByText('We could not confirm whether your registration was saved. Reload to check before trying again.')).toBeVisible()
  await expect(page.locator('form').getByText('Japanese', { exact: true })).toBeVisible()
  unknownReason = false
  await register.click()
  await expect(page.getByText('Registration for this contest has closed.')).toBeVisible()
}
