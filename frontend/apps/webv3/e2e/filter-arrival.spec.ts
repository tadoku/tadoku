import { filtersButton, menuValue, sheet, test } from './board-filters'
import { expect, hydrated } from './logging-fixtures'

for (const mobile of [false, true]) {
  test(`changing the path keeps keyboard focus on the filter in the ${mobile ? 'sheet' : 'menu'}`, async ({ page, seeded }, testInfo) => {
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 })
    const board = `/contests/${seeded.contest.id}/leaderboard`
    await page.goto(`${board}/2?language=jpn`)
    await hydrated(page)
    await filtersButton(page).press('Enter')
    const japanese = mobile ? sheet(page).getByRole('checkbox', { name: /^Japanese/ }) : menuValue(page, 'Japanese')
    await expect(japanese).toBeChecked()
    await expect(mobile ? sheet(page).getByRole('checkbox', { name: /^Reading/ }) : menuValue(page, 'Reading')).toBeVisible()
    await japanese.focus()
    await expect(japanese).toBeFocused()
    await japanese.press('Space')
    await expect(page).toHaveURL(url => url.pathname === board + '/1' && !url.search)
    await expect(page.getByRole('status', { includeHidden: true }).filter({ hasText: await page.title() })).toHaveCount(1)
    await page.screenshot({ path: testInfo.outputPath('filter-after-navigation.png') })
    await expect(japanese).not.toBeChecked()
    await expect(japanese).toBeFocused()
  })
}
