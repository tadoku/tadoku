import type { Locator } from '@playwright/test'
import { api, expect, hydrated, statValue, test } from './logging-fixtures'

/** Resolves once `popup` has finished opening, so its boxes are final. */
const opened = (popup: Locator) =>
  popup.evaluate(element => Promise.all(element.getAnimations({ subtree: true }).map(animation => animation.finished)))

test('profile links match tags using the same lowercase spelling as saved logs', async ({ learner, page }) => {
  const response = await learner.context.request.post(`${api}/immersion/logs`, {
    data: { language_code: 'jpn', activity_id: 2, duration_seconds: 600, tags: ['ΟΣ', 'İ'], registration_ids: [] },
  })
  expect(response.status()).toBe(200)
  for (const tag of ['ΟΣ', 'İ']) {
    await page.goto(`/profile/${learner.id}/statistics/all?tag=${tag}`)
    await expect(statValue(page, 'Logs')).toHaveText('1 of 1')
  }
})

for (const phone of [false, true]) {
  test(`Filters keeps keyboard focus after Show all, Clear and unchecking a tag in the ${phone ? 'sheet' : 'menu'}`, async ({ learner, page }) => {
    for (const tags of [['a', 'b', 'c'], ['d', 'e', 'f'], ['g', 'h', 'i']]) {
      const response = await learner.context.request.post(`${api}/immersion/logs`, {
        data: { language_code: 'jpn', activity_id: 2, duration_seconds: 600, tags, registration_ids: [] },
      })
      expect(response.status()).toBe(200)
    }
    if (phone) await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`/profile/${learner.id}/statistics/all?tag=b`)
    await hydrated(page)
    await page.getByRole('button', { name: /^Filters/ }).press('Enter')
    const popup = page.getByRole(phone ? 'dialog' : 'menu')
    await opened(popup)
    const group = popup.getByRole('group', { name: 'Tag' })
    const values = group.getByRole(phone ? 'checkbox' : 'menuitemcheckbox')
    const action = phone ? 'button' : 'menuitem'
    const visible = phone ? 8 : 6
    await expect(values).toHaveCount(visible)
    await group.getByRole(action, { name: 'Show all 9' }).press('Enter')
    await expect(values).toHaveCount(9)
    await expect(values.nth(visible - 1)).toBeFocused()
    await page.keyboard.press(phone ? 'Tab' : 'ArrowDown')
    await expect(values.nth(visible)).toBeFocused()

    const selected = group.getByRole(phone ? 'checkbox' : 'menuitemcheckbox', { name: /^b/ })
    await expect(selected).toBeChecked()
    await group.getByRole(action, { name: 'Clear Tag' }).press('Enter')
    await expect(selected).not.toBeChecked()
    await expect(selected).toBeFocused()
    await page.keyboard.press(phone ? 'Tab' : 'ArrowDown')
    await expect(values.nth(2)).toBeFocused()

    // A chosen value past the first ones keeps focus while Clear reveals the values before it.
    await page.goto(`/profile/${learner.id}/statistics/all?tag=i`)
    await hydrated(page)
    await page.getByRole('button', { name: /^Filters/ }).press('Enter')
    await opened(popup)
    const last = group.getByRole(phone ? 'checkbox' : 'menuitemcheckbox', { name: /^i/ })
    await expect(last).toBeChecked()
    await group.getByRole(action, { name: 'Clear Tag' }).press('Enter')
    await expect(last).not.toBeChecked()
    await expect(values).toHaveCount(9)
    await expect(last).toBeFocused()
    await page.keyboard.press(phone ? 'Shift+Tab' : 'ArrowUp')
    await expect(values.nth(7)).toBeFocused()

    await last.press('Space')
    await expect(page).toHaveURL(/\?tag=i$/)
    await page.reload()
    await hydrated(page)
    await page.getByRole('button', { name: /^Filters/ }).press('Enter')
    await opened(popup)
    await expect(values).toHaveCount(visible + 1)
    await expect(last).toBeChecked()
    await last.press('Space')
    await expect(page).toHaveURL(/\/statistics\/all$/)
    await expect(last).not.toBeChecked()
    await expect(last).toBeFocused()
    await page.keyboard.press(phone ? 'Shift+Tab' : 'ArrowUp')
    await expect(values.nth(7)).toBeFocused()
  })
}
