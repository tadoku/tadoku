import { randomUUID } from 'node:crypto'
import { test, expect } from '@playwright/test'
import { expectContained, expectSettings, logIn, newPage, origins, waitForHydration } from './support'

// Supply any account with oauth-apps access. Each run creates its own private app.
test('an owner publishes an existing app and a guest can follow its developer link', async ({ browser }, testInfo) => {
  const owner = await newPage(browser, testInfo)
  const { authv2, main } = origins(testInfo)
  const { AUTHV2_READER_EMAIL: email, AUTHV2_READER_PASSWORD: password } = process.env
  if (!email || !password) throw new Error('Provide AUTHV2_READER_EMAIL and AUTHV2_READER_PASSWORD for an account with oauth-apps')
  await logIn(owner, email, password)
  await expectSettings(owner)
  const session = await owner.request.get(`${main}/api/internal/identity/session`)
  const { account } = await session.json() as { account: { id: string; display_name: string } }
  const name = `PageTurn ${randomUUID().slice(0, 8)}`
  const headers = { Origin: authv2, 'Content-Type': 'application/json' }
  const apps = `${main}/api/internal/identity/oauth/apps`
  const created = await owner.request.post(apps, {
    headers, data: { name, scopes: ['logs:write'], server: false, redirect_uris: [] },
  })
  expect(created.status()).toBe(201)
  const { app } = await created.json() as { app: { id: string } }
  const guest = await browser.newPage({ viewport: { width: 390, height: 844 } })
  try {
    await owner.goto(`/apps/${app.id}?view=edit`)
    await waitForHydration(owner)
    const publish = owner.getByRole('checkbox', { name: 'Publish app profile' })
    await expect(publish).not.toBeChecked()
    await expect(publish).toHaveAccessibleDescription(/will be public until you delete the app/)
    const save = owner.getByRole('button', { name: 'Save changes' })
    await expect(save).toBeDisabled()
    await publish.check()
    await expect(owner.getByRole('main')).toContainText(`Submitted by ${name}`)
    await save.click()
    const link = owner.getByRole('link', { name: 'Public profile' })
    await expect(link).toBeVisible()
    await owner.reload()
    const href = await link.getAttribute('href')
    expect(href).toContain(`/apps/${app.id}`)
    if (!href) throw new Error('Missing app profile link')
    await guest.goto(href)
    await expect(guest.getByRole('heading', { level: 1, name })).toBeVisible()
    await expect(guest.getByText('Not reviewed by Tadoku')).toBeVisible()
    await expect(guest.getByText('Add, edit and delete logs')).toBeVisible()
    await expectContained(guest)
    await guest.getByRole('link', { name: account.display_name, exact: true }).click()
    await expect(guest).toHaveURL(`${new URL(href).origin}/profile/${account.id}/statistics`)
  } finally {
    expect((await owner.request.delete(`${apps}/${app.id}`, { headers })).status()).toBe(204)
    await guest.close()
    await owner.context().close()
  }
})
