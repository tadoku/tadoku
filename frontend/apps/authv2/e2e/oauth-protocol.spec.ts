import { randomUUID } from 'node:crypto'
import { test, expect } from '@playwright/test'
import { expectSettings, logIn, newPage, origins, readerEmail, readerPassword } from './support'

// The OAuth protocol endpoints on a branch tenant's account host, behind real routing, Oathkeeper and the API.
// Failure modes: a protocol path that reaches authv2, which answers 404, instead of the API; an API that answers for
// another tenant, so its issuer or verification page is on another host and codes and tokens don't match this branch.
// Submitting twice must not tell the user nothing changed after the first submission connected the app.

test('an app signs in on the account host with a device code', async ({ browser, request }, testInfo) => {
  const { authv2, main } = origins(testInfo)
  const metadata = await request.get('/.well-known/oauth-authorization-server')
  expect(metadata.status()).toBe(200)
  expect(await metadata.json()).toMatchObject({
    issuer: authv2,
    token_endpoint: `${authv2}/oauth/token`,
    revocation_endpoint: `${authv2}/oauth/revoke`,
    device_authorization_endpoint: `${authv2}/oauth/device_authorization`,
  })

  // Without scripts, the dev server's reload on a new overlay's first visit can't clear the login form.
  const page = await newPage(browser, testInfo, { javaScriptEnabled: false })
  await logIn(page, readerEmail, readerPassword())
  await expectSettings(page)
  const name = `Device ${randomUUID().slice(0, 8)}`
  const apps = `${main}/api/internal/identity/oauth/apps`
  const headers = { Origin: authv2, 'Content-Type': 'application/json' }
  const created = await page.request.post(apps, {
    headers,
    data: { name, scopes: ['profile:read'], server: false, redirect_uris: [] },
  })
  expect(created.status()).toBe(201)
  const { id, client_id } = (await created.json() as { app: { id: string; client_id: string } }).app

  const started = await request.post('/oauth/device_authorization', { form: { client_id, scope: 'profile:read' } })
  expect(started.status()).toBe(200)
  const device = await started.json() as { device_code: string; user_code: string; verification_uri: string }
  expect(device.verification_uri).toBe(`${authv2}/device`)

  await page.goto(`${device.verification_uri}?user_code=${device.user_code}`)
  await expect(page.getByRole('main')).toContainText(device.user_code)
  await page.screenshot({ path: testInfo.outputPath('device-consent.png'), fullPage: true })
  const second = await page.context().newPage()
  await second.goto(page.url())
  await page.getByRole('button', { name: 'Allow' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`You’ve connected ${name}.`)

  await second.getByRole('button', { name: 'Allow' }).click()
  const alert = second.getByRole('alert')
  await alert.screenshot({ path: testInfo.outputPath('device-used.png') })
  await expect.soft(alert).toHaveText('This code has already been used. Trying again didn’t change the original decision.')

  const issued = await request.post('/oauth/token', {
    form: { client_id, grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: device.device_code },
  })
  expect(issued.status()).toBe(200)
  const { refresh_token } = await issued.json() as { refresh_token: string }

  expect((await request.post('/oauth/revoke', { form: { client_id, token: refresh_token } })).status()).toBe(200)
  const revoked = await request.post('/oauth/token', { form: { client_id, grant_type: 'refresh_token', refresh_token } })
  expect(revoked.status()).toBe(400)
  expect(await revoked.json()).toMatchObject({ error: 'invalid_grant' })

  // An account can own five apps, so a repeat run needs the room back.
  const deleted = await page.request.delete(`${apps}/${id}`, { headers })
  expect(deleted.status()).toBe(204)
  await page.context().close()
})
