import { admin, api, expect, hydrated, test } from './logging-fixtures'
import { announce } from './public-announcements'

// Chromium's headless shell keeps both tabs focused. Use the full browser for real tab switches.
test.use({ channel: 'chromium' })

test('keeps the signed-in phone menu open across a tab switch and closes it on Tab from Log out', async ({ returningLearner, adminContext }, testInfo) => {
  test.setTimeout(60_000)
  test.skip(!admin.email, 'Set the Dev Admin fixture account')
  const text = `Keyboard announcement ${Date.now()}`
  const id = await announce(adminContext, text, '/pages/manual')
  try {
    const { context } = returningLearner
    const other = await context.newPage()
    const page = await context.newPage()
    await page.setViewportSize({ width: 640, height: 360 })
    await page.goto('/')
    await hydrated(page)
    const main = page.getByRole('main')
    const others = main.getByRole('status').or(main.getByRole('alert')).filter({ hasNotText: text }).getByRole('button', { name: 'Dismiss announcement' })
    for (let left = await others.count(); left > 0; left--) await others.first().click()
    const next = main.getByRole('status').filter({ hasText: text }).getByRole('link', { name: 'Learn more' })
    await expect(next).toBeVisible()
    // Let the browser report window focus instead of Playwright emulating it in the background.
    const session = await context.newCDPSession(page)
    await session.send('Emulation.setFocusEmulationEnabled', { enabled: false })
    const navigation = page.getByRole('banner').getByRole('navigation')
    const trigger = navigation.getByRole('button', { name: /^(Open|Close) menu$/ })
    await trigger.press('Enter')
    const logout = navigation.getByRole('button', { name: 'Log out' })
    await logout.focus()
    await expect(logout).toBeFocused()
    const focused = () => page.evaluate(() => document.hasFocus())
    await expect.poll(focused).toBe(true)
    await other.bringToFront()
    await expect.poll(focused).toBe(false)
    await page.bringToFront()
    await expect.poll(focused).toBe(true)
    await expect(trigger).toHaveAttribute('aria-expanded', 'true')
    await expect(logout).toBeFocused()
    await page.screenshot({ path: testInfo.outputPath('menu-after-switch.png') })

    await page.keyboard.press('Tab')
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await expect(next).toBeFocused()
    await expect(next.and(page.locator(':focus-visible'))).toBeVisible()
    await expect(next).toBeInViewport()
    await page.screenshot({ path: testInfo.outputPath('focus-after-logout-tab.png') })
  } finally {
    const removed = await adminContext.request.delete(`${api}/content/announcements/tadoku/${id}`)
    expect(removed.ok(), `announcement cleanup answered ${removed.status()}`).toBe(true)
  }
})
