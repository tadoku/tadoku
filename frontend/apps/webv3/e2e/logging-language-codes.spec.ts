import type { Page } from '@playwright/test'
import { api, expect, openForm, reader, saveButton, test, webv3 } from './logging-fixtures'

const language = (page: Page) => page.getByLabel('Language', { exact: true })
const activity = (page: Page) => page.getByLabel('Activity', { exact: true })

test('short and hyphenated language codes keep the remembered activity', async ({ page, readerContext, browser }, testInfo) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  test.setTimeout(90_000)
  await openForm(page)
  const initial = await language(page).inputValue()
  const listening = await activity(page).locator('option', { hasText: 'Listening' }).getAttribute('value')
  for (const code of ['en', 'yue-hk']) {
    const offered = await language(page).locator(`option[value="${code}"]`).count()
    await readerContext.addCookies([{ name: 'last_logged', value: `${code}.${listening}`, url: webv3! }])
    await page.goto('/')
    await page.getByRole('banner').getByRole('link', { name: 'Log activity', exact: true }).click()
    await expect(saveButton(page)).toBeEnabled({ timeout: 15_000 })
    await page.screenshot({ path: testInfo.outputPath(`remembered-${code}.png`) })
    await expect(activity(page)).toHaveValue(listening!)
    await expect(language(page)).toHaveValue(offered ? code : initial)
    const html = await browser.newPage({ baseURL: webv3, javaScriptEnabled: false, storageState: await readerContext.storageState() })
    try {
      await html.goto('/logs/new')
      await expect(activity(html)).toHaveValue(listening!)
      await expect(language(html)).toHaveValue(offered ? code : initial)
    } finally {
      await html.close()
    }
  }
})
