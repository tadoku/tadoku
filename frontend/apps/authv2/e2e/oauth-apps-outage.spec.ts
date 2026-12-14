import { test, expect, type Page } from '@playwright/test'
import { waitForHydration } from './support'
import { id, serveOAuthFixture, state } from './oauth-fixture'

// A client secret is shown once, so an identity API outage around a create or regenerate must not lose it.
// Failure modes: a hydrated create or regenerate whose follow-up session read fails and replaces the secret with the
// outage page; a native create that lands during an outage and spends the secret's cookie on a page that can't show it.
serveOAuthFixture()

const heading = (page: Page) => page.getByRole('heading', { level: 1 })
const outage = 'We can’t reach your account right now'

test('a hydrated create keeps its credentials when the session read then fails', async ({ page }) => {
  state.apps = state.apps.slice(0, 2)
  await page.goto('/apps/new')
  await waitForHydration(page)
  await page.getByLabel('App name').fill('Shiori Two')
  await page.getByLabel('See the user’s display name and user ID').check()
  await page.getByLabel('Runs on a server').check()
  state.sessionDown = true
  await page.getByRole('button', { name: 'Create app' }).click()
  await expect(heading(page)).toHaveText('Shiori Two created.')
  await page.waitForLoadState('networkidle')
  await expect(heading(page)).toHaveText('Shiori Two created.')
  await expect(page.getByRole('main')).toContainText('tdk_secret_created')
})

test('a hydrated regenerate shows the new secret even when the session read then fails', async ({ page }) => {
  await page.goto(`/apps/${id(1)}?view=regenerate`)
  await waitForHydration(page)
  state.sessionDown = true
  await page.getByRole('button', { name: 'Regenerate secret' }).click()
  await expect(heading(page)).toHaveText('New client secret')
  await page.waitForLoadState('networkidle')
  await expect(heading(page)).toHaveText('New client secret')
  await expect(page.getByRole('main')).toContainText('tdk_secret_regenerated')
})

test('a native create that lands during an outage keeps its secret for the page after it', async ({ page }) => {
  await page.context().addCookies([{ name: 'tadoku-app-secret', value: 'tdk_secret_landed', domain: '127.0.0.1', path: `/apps/${id(1)}` }])
  state.sessionDown = true
  await page.goto(`/apps/${id(1)}?created=1`)
  await expect(heading(page)).toHaveText(outage)
  state.sessionDown = false
  await page.reload()
  await expect(heading(page)).toHaveText('Shiori created.')
  await expect(page.getByRole('main')).toContainText('tdk_secret_landed')
})
