import { test, expect, type Page } from '@playwright/test'
import { waitForHydration } from './support'
import { id, serveOAuthFixture, state } from './oauth-fixture'

// A client secret is shown once: an identity API outage must not lose it, and leaving it must not keep it.
// Failure modes: a hydrated create or regenerate whose follow-up session read fails and replaces the secret with the
// outage page; a native create that lands during an outage and spends the secret's cookie on a page that can't show it;
// a regenerated secret that leaving the page keeps, that Back shows again, or that opening Edit in a new tab wipes from
// the page still showing it.
serveOAuthFixture()

// Paper's toasts are dialogs too; the confirmation is the one with a heading.
const confirmation = (page: Page) => page.getByRole('dialog').filter({ has: page.getByRole('heading') })
const heading = (page: Page) => page.getByRole('heading', { level: 1 })
const credentials = (page: Page) => page.getByRole('region', { name: 'Credentials' })
const outage = 'We can’t reach your account right now'

test('a hydrated create keeps its credentials when the session read then fails', async ({ page }) => {
  state.apps = state.apps.slice(0, 2)
  await page.goto('/apps/new')
  await waitForHydration(page)
  await page.getByRole('textbox', { name: 'Name' }).fill('Shiori Two')
  await page.getByRole('checkbox', { name: 'profile:read' }).check()
  await page.getByRole('radio', { name: /Runs on your server/ }).check()
  state.sessionDown = true
  await page.getByRole('button', { name: 'Create app' }).click()
  await expect(heading(page)).toHaveText('Shiori Two')
  await page.waitForLoadState('networkidle')
  await expect(heading(page)).toHaveText('Shiori Two')
  await expect(credentials(page)).toContainText('tdk_secret_created')
})

test('a hydrated regenerate shows the new secret even when the session read then fails', async ({ page }) => {
  await page.goto(`/apps/${id(1)}?view=regenerate`)
  await waitForHydration(page)
  state.sessionDown = true
  await confirmation(page).getByRole('button', { name: 'Regenerate secret' }).click()
  await expect(confirmation(page)).toHaveCount(0)
  await page.waitForLoadState('networkidle')
  await expect(heading(page)).toHaveText('Shiori')
  await expect(credentials(page)).toContainText('tdk_secret_regenerated')
})

test('a native create that lands during an outage keeps its secret for the page after it', async ({ page }) => {
  await page.context().addCookies([{ name: 'tadoku-app-secret', value: 'tdk_secret_landed', domain: '127.0.0.1', path: `/apps/${id(1)}` }])
  state.sessionDown = true
  await page.goto(`/apps/${id(1)}?created=1`)
  await expect(heading(page)).toHaveText(outage)
  state.sessionDown = false
  await page.reload()
  await expect(heading(page)).toHaveText('Shiori')
  await expect(page.getByRole('main')).toContainText('App created')
  await expect(credentials(page)).toContainText('tdk_secret_landed')
})

test('a regenerated secret stays until the page is left, and only there', async ({ page }) => {
  await page.goto(`/apps/${id(1)}`)
  await waitForHydration(page)
  await page.getByRole('link', { name: 'Regenerate' }).click()
  await confirmation(page).getByRole('button', { name: 'Regenerate secret' }).click()
  await expect(credentials(page)).toContainText('tdk_secret_regenerated')
  await expect(page).toHaveURL(new RegExp(`/apps/${id(1)}$`))
  // Opening Edit in a new tab leaves this one showing the secret.
  const edit = page.getByRole('link', { name: 'Edit', exact: true })
  const opened = await page.context().newPage()
  await opened.goto((await edit.getAttribute('href'))!)
  await expect(heading(opened)).toHaveText('Edit Shiori')
  await opened.close()
  await expect(credentials(page)).toContainText('tdk_secret_regenerated')
  await edit.click()
  await expect(heading(page)).toHaveText('Edit Shiori')
  await page.goBack()
  await expect(heading(page)).toHaveText('Shiori')
  await expect(page.getByRole('main')).not.toContainText('tdk_secret_regenerated')
})
