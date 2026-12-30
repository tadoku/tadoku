import { randomUUID } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import { test, expect } from '@playwright/test'
import {
  adminEmail, adminPassword, expectContained, expectSettings, logIn, newPage, openSetting, origins, readerEmail,
  readerPassword, settingRow, settingValue, waitForHydration,
} from './support'

// Failure modes: guests stranded on Settings or returned without their continuation; profile and email changes that
// do not persist or are not explained; the old address never told about an email change; crafted continuations
// rendered as links; foreign-origin native posts accepted; logout that leaves a usable session; stale sessions
// without a way to log in again and come back to the editor they were using.

test('guests log in and come back to Settings with its continuation', async ({ browser }, testInfo) => {
  const { authv2, main } = origins(testInfo)
  const page = await newPage(browser, testInfo)
  const destination = `${main}/pages/dev-welcome?w2=settings`
  const settings = `${authv2}/settings?return_to=${encodeURIComponent(destination)}`

  // The destination still fits the recovery URL's byte limit if login drops just the tab.
  const recovery = `${authv2}/?edit=password&return_to=${encodeURIComponent(settings)}`
  const longest = settings + 'x'.repeat(2048 - recovery.length)
  await page.goto(`${longest}&tab=security`)
  await expect(page).toHaveURL(`${authv2}/login?return_to=${encodeURIComponent(longest)}`)

  await page.goto(settings)
  await expect(page).toHaveURL(`${authv2}/login?return_to=${encodeURIComponent(settings)}`)
  await logIn(page, readerEmail, readerPassword(), new URL(page.url()).pathname + new URL(page.url()).search)
  await expect(page).toHaveURL(settings)
  await expectSettings(page)
  await expect(page.getByRole('link', { name: 'Back to Tadoku' })).toHaveAttribute('href', destination)

  await page.goto(`/?return_to=${encodeURIComponent('https://evil.example/steal')}`)
  await expectSettings(page)
  await expect(page.locator('a[href*="evil.example"], input[value*="evil.example"]')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Back to Tadoku' })).toHaveCount(0)
  await page.context().close()
})

test('profile and email changes persist, explain problems and notify the old address', async ({ browser }, testInfo) => {
  const { main } = origins(testInfo)
  const page = await newPage(browser, testInfo, { viewport: { width: 1280, height: 900 } })
  const original = `w2-settings-${randomUUID()}@example.test`
  await page.goto('/register')
  await page.getByLabel('Display name').fill('Settings Reader')
  await page.getByLabel('Email').fill(original)
  await page.getByLabel('Password').fill(`Settings-${randomUUID()}`)
  await page.getByRole('button', { name: 'Create account', exact: true }).click()
  await expectSettings(page)
  await waitForHydration(page)

  const profile = settingRow(page, 'Display name')
  await openSetting(page, 'Display name')
  const name = profile.getByRole('textbox', { name: 'Display name' })
  const save = profile.getByRole('button', { name: 'Save display name' })
  await name.fill('x')
  await save.click()
  await expect(name).toHaveAccessibleDescription(/Use 2 to 32 characters/)
  await name.fill('\u200b\u200b')
  const submitted = page.waitForResponse(response =>
    response.url() === `${main}/api/internal/identity/settings/profile` && response.request().method() === 'PATCH')
  await save.click()
  await submitted
  await expect(name).toHaveAccessibleDescription(/Use 2 to 32 characters, including a visible one/)
  const trimmed = 'W2 Reader'.padEnd(32, 'a')
  await name.fill(`  ${trimmed}  `)
  await save.click()
  await expect(profile.getByRole('status')).toHaveText('Display name saved.')
  await expect(settingValue(page, 'Display name')).toHaveText(trimmed)
  await expect(page.getByRole('banner')).toContainText(trimmed)
  await page.reload()
  await waitForHydration(page)
  expect(await settingValue(page, 'Display name').textContent()).toBe(trimmed)

  const email = settingRow(page, 'Email')
  await openSetting(page, 'Email')
  await email.getByRole('textbox', { name: 'New email' }).fill(adminEmail)
  await email.getByRole('button', { name: 'Save email' }).click()
  await expect(email.getByRole('textbox', { name: 'New email' })).toHaveAccessibleDescription(/already registered/)
  const changed = `w2-reader-${randomUUID()}@example.test`
  await email.getByRole('textbox', { name: 'New email' }).fill(changed)
  await email.getByRole('button', { name: 'Save email' }).click()
  await expect(email.getByRole('status')).toContainText('Email changed.')
  await expect(settingValue(page, 'Email')).toHaveText(changed)
  await page.reload()
  await waitForHydration(page)
  await expect(settingValue(page, 'Email')).toHaveText(changed)
  await page.screenshot({ path: testInfo.outputPath('settings-desktop.png'), fullPage: true })

  const admin = await newPage(browser, testInfo)
  await logIn(admin, adminEmail, adminPassword())
  await expectSettings(admin)
  await expect.poll(async () => {
    const list = await admin.request.get(`${main}/api/internal/emails?recipient=${encodeURIComponent(original)}&template=account.email_changed&status=held`)
    expect(list.status()).toBe(200)
    const body = await list.json() as { emails: { params: Record<string, string> }[] }
    return body.emails.some(message => message.params.new_email === changed)
  }, { timeout: 30_000 }).toBe(true)
  await admin.context().close()

  await openSetting(page, 'Email')
  await email.getByRole('textbox', { name: 'New email' }).fill(original)
  await email.getByRole('button', { name: 'Save email' }).click()
  await expect(email.getByRole('status')).toContainText('Email changed.')
  await expect(settingValue(page, 'Email')).toHaveText(original)
  await page.setViewportSize({ width: 390, height: 844 })
  await expectContained(page)
  await page.screenshot({ path: testInfo.outputPath('settings-mobile.png'), fullPage: true })
  await page.context().close()
})

test('password problems are explained and foreign-origin posts are refused', async ({ browser }, testInfo) => {
  const page = await newPage(browser, testInfo)
  await logIn(page, readerEmail, readerPassword())
  await expectSettings(page)
  await waitForHydration(page)

  const password = settingRow(page, 'Password')
  await openSetting(page, 'Password')
  await password.getByLabel('New password').fill(readerEmail)
  await password.getByRole('button', { name: 'Save password' }).click()
  await expect(password.getByLabel('New password')).toHaveAccessibleDescription(/too similar to your email/)

  const foreign = await page.request.post('/actions/password', {
    headers: { Origin: 'https://evil.example' },
    form: { password: `Foreign-${randomUUID()}` },
    maxRedirects: 0,
  })
  expect(foreign.status()).toBe(403)
  await page.context().close()
})

test('logging out ends the session', async ({ browser }, testInfo) => {
  const page = await newPage(browser, testInfo)
  await logIn(page, readerEmail, readerPassword())
  await expectSettings(page)
  await page.getByRole('button', { name: 'Log out', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible()
  await page.goto('/')
  await expect(page).toHaveURL(/\/login$/)
  await page.context().close()
})

// Run with AUTHV2_STALE_SESSION_DIR set, then age the Reader's sessions once `ready` appears there and create `aged`.
test('stale sessions keep display names editable and log in again for email changes', async ({ browser }, testInfo) => {
  const directory = process.env.AUTHV2_STALE_SESSION_DIR
  test.skip(!directory, 'needs an operator to age the branch Reader session')
  const page = await newPage(browser, testInfo)
  await logIn(page, readerEmail, readerPassword())
  await expectSettings(page)
  writeFileSync(`${directory}/ready`, '')
  await expect.poll(() => existsSync(`${directory}/aged`), { timeout: 600_000, intervals: [2_000] }).toBe(true)

  await page.reload()
  await waitForHydration(page)
  const profile = settingRow(page, 'Display name')
  await openSetting(page, 'Display name')
  await profile.getByRole('textbox', { name: 'Display name' }).fill('Stale Reader')
  await profile.getByRole('button', { name: 'Save display name' }).click()
  await expect(profile.getByRole('status')).toHaveText('Display name saved.')

  const email = settingRow(page, 'Email')
  await openSetting(page, 'Email')
  await email.getByRole('textbox', { name: 'New email' }).fill(`w2-stale-${randomUUID()}@example.test`)
  await email.getByRole('button', { name: 'Save email' }).click()
  await expect(email.getByRole('alert')).toContainText('log in again')
  await page.screenshot({ path: testInfo.outputPath('settings-stale-session.png'), fullPage: true })

  await email.getByRole('link', { name: 'Log in again' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible()
  await page.getByLabel('Email').fill(readerEmail)
  await page.getByLabel('Password').fill(readerPassword())
  await page.getByRole('button', { name: 'Log in', exact: true }).click()
  await expectSettings(page)
  await waitForHydration(page)
  expect(new URL(page.url()).searchParams.get('edit')).toBe('email')
  await expect(email.getByRole('textbox', { name: 'New email' })).toBeFocused()
  await openSetting(page, 'Display name')
  await profile.getByRole('textbox', { name: 'Display name' }).fill('Dev Reader')
  await profile.getByRole('button', { name: 'Save display name' }).click()
  await expect(profile.getByRole('status')).toHaveText('Display name saved.')
  await page.context().close()
})
