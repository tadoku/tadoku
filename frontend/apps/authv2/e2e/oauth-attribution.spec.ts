import { randomUUID } from 'node:crypto'
import { test, expect } from '@playwright/test'
import { expectSettings, logIn, newPage, origins, waitForHydration } from './support'

// An existing grant must stay private when the app publishes. A new write grant must disclose credit before Allow.
test('a learner can agree to credit in Connected apps or during device sign-in', async ({ browser, request }, testInfo) => {
  const { AUTHV2_READER_EMAIL: email, AUTHV2_READER_PASSWORD: password } = process.env
  if (!email || !password) throw new Error('Provide AUTHV2_READER_EMAIL and AUTHV2_READER_PASSWORD for an account with oauth-apps')
  const { authv2, main } = origins(testInfo)
  const page = await newPage(browser, testInfo, { viewport: { width: 1280, height: 900 } })
  await logIn(page, email, password)
  await expectSettings(page)
  const name = `PageTurn ${randomUUID().slice(0, 8)}`
  const api = `${main}/api/internal/identity/oauth`
  const headers = { Origin: authv2, 'Content-Type': 'application/json' }
  const settings = { scopes: ['logs:write'], redirect_uris: [] }
  const created = await page.request.post(`${api}/apps`, { headers, data: { name, server: false, ...settings } })
  expect(created.status()).toBe(201)
  const { app } = await created.json() as { app: { id: string; client_id: string } }
  const appUrl = `${api}/apps/${app.id}`
  const disclosure = page.getByText(`Anyone who can see a log added by ${name} will see the app’s name.`)
  const connect = async (published: boolean) => {
    const response = await request.post('/oauth/device_authorization', { form: { client_id: app.client_id, scope: 'logs:write' } })
    expect(response.status()).toBe(200)
    const { user_code } = await response.json() as { user_code: string }
    await page.goto(`/device?user_code=${user_code}`)
    const allow = page.getByRole('button', { name: 'Allow', exact: true })
    await expect(allow).toBeVisible()
    if (published) await expect(disclosure).toBeVisible()
    else await expect(disclosure).toHaveCount(0)
    await allow.click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`You’ve connected ${name}.`)
  }
  const row = page.getByRole('table', { name: 'Connected apps' }).getByRole('row').filter({ hasText: name })
  try {
    await connect(false)
    expect((await page.request.put(appUrl, { headers, data: { ...settings, publish: true } })).status()).toBe(200)
    await page.goto('/settings?tab=apps')
    await waitForHydration(page)
    await row.getByRole('link', { name: /Show app on logs/ }).click()
    await expect(disclosure).toBeVisible()
    await page.getByRole('button', { name: 'Show app on logs', exact: true }).click()
    await expect(row).toContainText('Shown on new logs')
    await page.reload()
    await expect(row).toContainText('Shown on new logs')
    expect((await page.request.delete(`${api}/connections/${app.id}`, { headers })).status()).toBe(204)
    await connect(true)
    await page.goto('/settings?tab=apps')
    await expect(row).toContainText('Shown on new logs')
  } finally {
    expect((await page.request.delete(appUrl, { headers })).status()).toBe(204)
    await page.context().close()
  }
})
