import type { Locator } from '@playwright/test'
import { draftPost, proveBranch, toasted, toasts, unique } from './admin-content-helpers'
import { admin, api, expect, hydrated, test, webv3 } from './logging-fixtures'

test.use({ viewport: { width: 640, height: 360 }, isMobile: true, reducedMotion: 'reduce' })

const edges = (element: Locator) => element.evaluate(node => {
  const rect = node.getBoundingClientRect()
  return { top: rect.top, left: rect.left, right: innerWidth - rect.right, bottom: innerHeight - rect.bottom }
})

test('the header spans the screen and keeps both sites’ controls clear of the cutout', async ({ page }) => {
  test.skip(!webv3, 'Set WEBV3_BASE_URL')
  await page.goto('/blog/1')
  await hydrated(page)
  const session = await page.context().newCDPSession(page)
  const banner = page.getByRole('banner')
  const brand = banner.getByRole('link', { name: 'Tadoku', exact: true })
  const menu = banner.getByRole('button', { name: 'Open menu' })
  const initial = await edges(brand)
  await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { left: 48, right: 48, top: 32 } })
  expect(await edges(banner)).toMatchObject({ left: 0, right: 0, top: 0 })
  expect.soft((await edges(brand)).left).toBeGreaterThanOrEqual(48)
  expect.soft((await edges(menu)).right).toBeGreaterThanOrEqual(48)
  expect.soft((await edges(brand)).top).toBe(initial.top + 32)
  expect.soft(await page.locator('meta[name=viewport]').getAttribute('content')).toContain('viewport-fit=cover')
  await banner.getByRole('link', { name: 'Log in' }).click()
  await expect(page.getByLabel('Email')).toBeVisible()
  await page.waitForLoadState()
  await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { left: 48, right: 48, top: 32 } })
  expect.soft((await edges(banner.getByRole('link').first())).left).toBeGreaterThanOrEqual(48)
  expect(await page.locator('meta[name=viewport]').getAttribute('content')).toContain('viewport-fit=cover')
})

test('statistics filters stay operable above the home indicator', async ({ page, learner }) => {
  const log = await learner.context.request.post(`${api}/immersion/logs`, {
    data: { language_code: 'jpn', activity_id: 2, duration_seconds: 900, registration_ids: [] },
  })
  expect(log.status()).toBe(200)
  await page.goto(`/profile/${learner.id}/statistics/all`)
  await hydrated(page)
  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { left: 48, right: 48, bottom: 34 } })
  await page.getByRole('button', { name: 'Filters' }).click()
  const sheet = page.getByRole('dialog', { name: /^Filters/ })
  const show = sheet.getByRole('button', { name: /^Show \d+ logs?$/ })
  await expect(show).toBeInViewport()
  await sheet.getByRole('checkbox').first().click()
  await expect(sheet.getByRole('checkbox').first()).toBeChecked()
  expect.soft((await edges(show)).bottom).toBeGreaterThanOrEqual(34)
  expect.soft((await edges(show)).right).toBeGreaterThanOrEqual(48)
  expect.soft((await edges(sheet.getByRole('button', { name: 'Clear all' }))).left).toBeGreaterThanOrEqual(48)
  await show.click()
  await expect(sheet).toBeHidden()
})

test('the draft confirmation fits between the cutout and the home indicator', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  await proveBranch(adminContext)
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 440, height: 320 })
  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { left: 48, right: 48, bottom: 34 } })
  await draftPost(page, `insets-${unique()}`, 'Reading notes', 'Chapter one')
  await expect(toasted(page, 'Saved.')).toBeVisible()
  const toast = toasts(page).filter({ hasText: 'Saved.' })
  const dismiss = toast.getByRole('button', { name: 'Dismiss notification' })
  await expect(dismiss).toBeVisible()
  const { left, right, bottom } = await edges(toast)
  expect.soft(left).toBeGreaterThanOrEqual(48)
  expect.soft(right).toBeGreaterThanOrEqual(48)
  expect.soft(bottom).toBeGreaterThanOrEqual(34)
  await dismiss.click()
  await expect(dismiss).toBeHidden()
})
