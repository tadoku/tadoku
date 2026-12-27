import { api, expect, isSaveRequest, reader, test, webv3 } from './logging-fixtures'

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
}
