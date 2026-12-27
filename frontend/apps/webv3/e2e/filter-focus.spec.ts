import { filtersButton, menuValue, sheet, test } from './board-filters'
import { expectFocusRing, expectHighlight } from './focus-colors'
import { expect, hydrated } from './logging-fixtures'

for (const theme of ['light', 'dark', 'forced'] as const) {
  test(`Filters shows keyboard focus on menu values and the sheet’s Clear button in ${theme} colors`, async ({ page, seeded }) => {
    const forced = theme === 'forced'
    await page.emulateMedia(forced ? { forcedColors: 'active' } : { colorScheme: theme })
    await page.goto(`/contests/${seeded.contest.id}/leaderboard/1?language=jpn`)
    await hydrated(page)
    await filtersButton(page).press('Enter')
    const japanese = menuValue(page, 'Japanese')
    await expect(japanese).toBeChecked()
    await page.getByRole('menuitem', { name: 'Clear Language' }).press('ArrowDown')
    await expect(japanese).toBeFocused()
    if (forced) {
      const text = await expectHighlight(japanese)
      await expect(japanese.locator('svg path')).toHaveCSS('fill', text)
      await expect(japanese.getByText(/^\d/)).toHaveCSS('color', text)
    } else {
      await expectFocusRing(japanese)
    }
    await expect.soft(japanese).toHaveCSS('outline-offset', '-2px')
    await page.keyboard.press('Escape')
    await expect(filtersButton(page)).toBeFocused()

    await page.setViewportSize({ width: 390, height: 844 })
    await filtersButton(page).press('Enter')
    const clear = sheet(page).getByRole('button', { name: 'Clear Language' })
    await sheet(page).getByRole('checkbox', { name: /^Japanese/ }).press('Shift+Tab')
    await expectFocusRing(clear, forced)
  })
}
