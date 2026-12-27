import { randomUUID } from 'node:crypto'
import { contestBoard, expectFilteredMarkers, expectNoFilterRow, expectUnfiltered, facets, filteredBoard, filtersButton, headingLines, menuValue, sheet, test } from './board-filters'
import { day, type Filters } from './contest-profile'
import { admin, api, expect, hydrated, reader, webv3 } from './logging-fixtures'
import { expectRows, standingRows } from './standings'

// Every journey reads the development seed and the real API's filtering; the container's synthetic API has neither.
test.beforeEach(() => {
  test.skip(!webv3 || !api || !reader.email || !admin.email, 'Set development URLs and both fixture identities')
})

test('a filtered contest board shows its filters, the API\'s filtered ranks and filtered profile links', async ({ page, request, seeded }, testInfo) => {
  const { contest } = seeded
  const filters = { activity: [2] }
  const [filtered, whole] = await Promise.all([filteredBoard(request, contestBoard(contest.id), filters), filteredBoard(request, contestBoard(contest.id))])
  expect(filtered.entries.map(entry => entry.is_tie)).toEqual([true, true])

  await page.goto(`/contests/${contest.id}/leaderboard?activity=listening`)
  await expectFilteredMarkers(page, { board: 'Standings', names: ['Listening'], title: contest.title })
  await expectRows(page, filtered.entries, userId => `/contests/${contest.id}/profile/${userId}/1?activity=listening`)
  // Ties keep their T.
  await expect(standingRows(page).first().getByRole('cell').first()).toHaveText('T1')
  const tally = page.getByText(`${filtered.total_size} of ${whole.total_size} participants`, { exact: true })
  await expect(tally).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('contest-filtered-desktop.png'), fullPage: true })

  // Hydration replaces the server's Filters control with a wider button, and fonts change text widths.
  await hydrated(page)
  await page.evaluate(() => document.fonts.ready)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(filtersButton(page)).toHaveText('Filters (1)')
    // The count shares a line with Filters and the column headings follow that line, with no row of filters between.
    // The boxes are separate reads, so measure again if the layout moved between them.
    await expect(async () => {
      const [count, button, table] = [(await tally.boundingBox())!, (await filtersButton(page).boundingBox())!, (await page.getByRole('table').boundingBox())!]
      expect(count.x + count.width).toBeLessThanOrEqual(button.x)
      expect(Math.abs(count.y + count.height / 2 - button.y - button.height / 2)).toBeLessThanOrEqual(2)
      expect(table.y - button.y - button.height).toBeLessThanOrEqual(16)
    }).toPass({ timeout: 5_000 })
    expect(await headingLines(page)).toEqual([1, 1, 1])
    expect(await page.getByRole('region', { name: /filtered by Listening$/ }).evaluate(table => table.scrollWidth - table.clientWidth)).toBe(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
    await page.screenshot({ path: testInfo.outputPath(`contest-filtered-${width}.png`), fullPage: true })
  }
})

test('the Filters menu loads its counts when it opens, and a filter change returns to page 1', async ({ page, request, seeded }) => {
  const { contest } = seeded
  await page.goto(`/contests/${contest.id}/leaderboard/2?language=jpn`)
  await hydrated(page)
  const counts = await facets(request, contestBoard(contest.id), { language: ['jpn'] })
  const reading = counts.activities.find(activity => activity.id === 1)!

  await filtersButton(page).click()
  await expect(page.getByRole('menuitemcheckbox', { name: /^Reading/ })).toHaveText(new RegExp(`^Reading\\s*${reading.participants}$`))
  for (const tag of counts.tags) await expect(page.getByRole('menuitemcheckbox', { name: new RegExp(`^${tag.tag}`) })).toBeVisible()
  await menuValue(page, 'Reading').click()
  await expect(menuValue(page, 'Japanese')).toBeChecked()
  await expect(menuValue(page, 'Reading')).toBeChecked()
  await page.keyboard.press('Escape')

  await expect(page).toHaveURL(new RegExp(`/contests/${contest.id}/leaderboard/1\\?language=jpn&activity=reading$`))
  const filtered = await filteredBoard(request, contestBoard(contest.id), { language: ['jpn'], activity: [1] })
  await expectRows(page, filtered.entries, userId => `/contests/${contest.id}/profile/${userId}/1?language=jpn&activity=reading`)
  await expect(filtersButton(page)).toHaveText('Filters (2)')

  // A filtered page past the end leads back to the first page of the same filters.
  await page.goto(`/contests/${contest.id}/leaderboard/2?language=jpn&activity=reading`)
  await expect(page.getByRole('heading', { name: 'This page is past the end of the standings' })).toBeVisible()
  await hydrated(page)
  await page.getByRole('link', { name: 'Go to the first page' }).click()
  await expect(page).toHaveURL(new RegExp(`/contests/${contest.id}/leaderboard/1\\?language=jpn&activity=reading$`))
  await expectRows(page, filtered.entries, userId => `/contests/${contest.id}/profile/${userId}/1?language=jpn&activity=reading`)
})

test('while a filter change loads, the board shows no rows ranked under other filters, and leaving filters returns focus to Filters', async ({ page, request, seeded }) => {
  const { contest } = seeded
  await page.goto(`/contests/${contest.id}/leaderboard/1`)
  await hydrated(page)
  await expect(page.getByRole('table').locator('[data-podium]')).not.toHaveCount(0)
  await filtersButton(page).click()
  await expect(page.getByRole('menuitemcheckbox', { name: /^Listening/ })).toBeVisible()

  // Hold the standings read, so the page shows what it has while the filtered board loads.
  let release = () => {}
  const held = new Promise<void>(resolve => { release = resolve })
  await page.route('**/_serverFn/**', async route => {
    if (route.request().method() === 'GET') await held
    await route.continue()
  })
  await page.getByRole('menuitemcheckbox', { name: /^Listening/ }).click()
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/\?activity=listening$/)
  await expect(page.getByText('Loading standings…')).toBeVisible()
  await expect(page.getByRole('table')).toHaveCount(0)
  release()
  await page.unrouteAll({ behavior: 'wait' })
  const filtered = await filteredBoard(request, contestBoard(contest.id), { activity: [2] })
  await expectRows(page, filtered.entries, userId => `/contests/${contest.id}/profile/${userId}/1?activity=listening`)

  // No one listened in Korean, so Korean stays in the menu, disabled at 0, instead of disappearing.
  await filtersButton(page).click()
  const korean = page.getByRole('menuitemcheckbox', { name: /^Korean/ })
  await expect(korean).toHaveText(/^Korean\s*0$/)
  await expect(korean).toBeDisabled()
  await page.getByRole('menuitem', { name: 'Clear all' }).click()
  await expect(page).toHaveURL(new RegExp(`/contests/${contest.id}/leaderboard/1$`))
  await expect(filtersButton(page)).toBeFocused()
})

test('Filters shows keyboard focus on menu values and the sheet’s Clear button', async ({ page, seeded }) => {
  const focusRing = /^rgb\(.+\) solid 2px$/
  await page.goto(`/contests/${seeded.contest.id}/leaderboard/1?language=jpn`)
  await hydrated(page)
  await filtersButton(page).press('Enter')
  const japanese = menuValue(page, 'Japanese')
  await expect(japanese).toBeChecked()
  await page.getByRole('menuitem', { name: 'Clear Language' }).press('ArrowDown')
  await expect(japanese).toBeFocused()
  await expect.soft(japanese).toHaveCSS('outline', focusRing)
  await expect.soft(japanese).toHaveCSS('outline-offset', '-2px')
  await page.keyboard.press('Escape')
  await expect(filtersButton(page)).toBeFocused()

  await page.setViewportSize({ width: 390, height: 844 })
  await filtersButton(page).press('Enter')
  const clear = sheet(page).getByRole('button', { name: 'Clear Language' })
  await sheet(page).getByRole('checkbox', { name: /^Japanese/ }).press('Shift+Tab')
  await expect(clear).toBeFocused()
  await expect(clear).toHaveCSS('outline', focusRing)
})

test('the Filters menu removes one tag, clears a section and clears everything from the keyboard', async ({ page, request, seeded }, testInfo) => {
  const { contest } = seeded
  const profile = (query: string) => (userId: string) => `/contests/${contest.id}/profile/${userId}/1${query}`
  const board = (filters?: Filters) => filteredBoard(request, contestBoard(contest.id), filters)

  await page.setViewportSize({ width: 1280, height: 600 })
  await page.goto(`/contests/${contest.id}/leaderboard?language=jpn&tag=podcast&tag=book`)
  await hydrated(page)
  await expectFilteredMarkers(page, { board: 'Standings', names: ['Japanese', 'podcast', 'book'], title: contest.title })
  await expectRows(page, (await board({ language: ['jpn'], tag: ['podcast', 'book'] })).entries, profile('?language=jpn&tag=podcast&tag=book'))
  await expect(filtersButton(page)).toHaveText('Filters (3)')

  // The menu shows what is chosen and stays open while values change.
  await filtersButton(page).focus()
  await page.keyboard.press('Enter')
  for (const name of ['Japanese', 'podcast', 'book']) await expect(menuValue(page, name)).toBeChecked()
  // The full list can arrive before the filtered counts enable Reading and Listening.
  const enabled = page.getByRole('menuitemcheckbox', { disabled: false })
  await expect(enabled).toHaveCount(5)
  for (const name of ['Korean', 'manga']) {
    await expect(menuValue(page, name)).toBeDisabled()
    await expect(menuValue(page, name)).toHaveText(new RegExp(`^${name}\\s*0$`))
  }
  await expect.poll(() => page.getByRole('menu').evaluate(menu => menu.scrollHeight - menu.clientHeight)).toBeGreaterThan(0)
  // Clear all is in view though the menu is too tall for the window, and covers no value reached by keyboard.
  const clearAll = page.getByRole('menuitem', { name: 'Clear all' })
  await expect(clearAll).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: testInfo.outputPath('menu-desktop.png') })
  for (const value of await enabled.all()) {
    await value.focus()
    await expect(value).toBeFocused()
    await expect(async () => {
      const [item, clear] = [(await value.boundingBox())!, (await clearAll.boundingBox())!]
      expect(item.y + item.height).toBeLessThanOrEqual(clear.y)
    }).toPass({ timeout: 2_000 })
  }
  await menuValue(page, 'podcast').focus()
  await page.keyboard.press('Space')
  await expect(page).toHaveURL(new RegExp(`/contests/${contest.id}/leaderboard/1\\?language=jpn&tag=book$`))
  await expect(menuValue(page, 'podcast')).not.toBeChecked()
  await page.getByRole('menuitem', { name: 'Clear Tag' }).focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(new RegExp(`/contests/${contest.id}/leaderboard/1\\?language=jpn$`))
  await expect(menuValue(page, 'Japanese')).toBeChecked()
  await page.getByRole('menuitem', { name: 'Clear all' }).focus()
  await page.keyboard.press('Enter')

  await expect(page).toHaveURL(new RegExp(`/contests/${contest.id}/leaderboard/1$`))
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(filtersButton(page)).toBeFocused()
  await expect(filtersButton(page)).toHaveText('Filters')
  await expectUnfiltered(page, 'Standings', contest.title)
  await expectRows(page, (await board()).entries, profile(''))
})

test('at 320px the Filters sheet removes one tag and clears the rest', async ({ page, request, seeded }, testInfo) => {
  const { contest } = seeded
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto(`/contests/${contest.id}/leaderboard?tag=podcast&tag=book`)
  await hydrated(page)
  await page.screenshot({ path: testInfo.outputPath('multi-tag-320.png') })

  await filtersButton(page).click()
  for (const name of [/^podcast/, /^book/]) await expect(sheet(page).getByRole('checkbox', { name })).toBeChecked()
  await page.screenshot({ path: testInfo.outputPath('sheet-320.png') })
  await sheet(page).getByRole('checkbox', { name: /^podcast/ }).click()
  await expect(page).toHaveURL(new RegExp(`/contests/${contest.id}/leaderboard/1\\?tag=book$`))
  const book = await filteredBoard(request, contestBoard(contest.id), { tag: ['book'] })
  await sheet(page).getByRole('button', { name: /^Show / }).click()
  await expectRows(page, book.entries, userId => `/contests/${contest.id}/profile/${userId}/1?tag=book`)
  await expect(filtersButton(page)).toHaveText('Filters (1)')

  await filtersButton(page).click()
  // Clear all stays in view however long the list is, as tall as the sheet's other targets.
  await expect(sheet(page).getByRole('button', { name: 'Clear all' })).toBeInViewport({ ratio: 1 })
  expect((await sheet(page).getByRole('button', { name: 'Clear all' }).boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await sheet(page).getByRole('button', { name: 'Clear all' }).click()
  await expect(page).toHaveURL(new RegExp(`/contests/${contest.id}/leaderboard/1$`))
  await expect(sheet(page)).toHaveCount(0)
  await expect(filtersButton(page)).toBeFocused()
  await expectUnfiltered(page, 'Standings', contest.title)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
})

test('without JavaScript the Filters form removes a filter from the board', async ({ browser, request, seeded }, testInfo) => {
  const { contest } = seeded
  const context = await browser.newContext({ baseURL: webv3, javaScriptEnabled: false, viewport: { width: 390, height: 844 } })
  const page = await context.newPage()
  await page.goto(`/contests/${contest.id}/leaderboard?tag=podcast&tag=book`)
  await expectNoFilterRow(page, 'Standings')
  await page.getByText('Filters (2)', { exact: true }).click()
  const form = page.getByRole('form', { name: 'Filters' })
  await page.screenshot({ path: testInfo.outputPath('no-js-390.png') })
  await form.getByRole('checkbox', { name: /^podcast/ }).uncheck()
  await form.getByRole('button', { name: 'Apply' }).click()
  await expect(page).toHaveURL(new RegExp(`/contests/${contest.id}/leaderboard/1\\?tag=book$`))
  await expectRows(page, (await filteredBoard(request, contestBoard(contest.id), { tag: ['book'] })).entries, userId => `/contests/${contest.id}/profile/${userId}/1?tag=book`)

  await page.getByText('Filters (1)', { exact: true }).click()
  await form.getByRole('checkbox', { name: /^book/ }).uncheck()
  await form.getByRole('button', { name: 'Apply' }).click()
  await expect(page).toHaveURL(new RegExp(`/contests/${contest.id}/leaderboard/1\\??$`))
  await expectUnfiltered(page, 'Standings', contest.title)
  await context.close()
})

test('Clear all keeps its width while pressed in the filter sheet', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/leaderboard/all-time?tag=nothing-${randomUUID().slice(0, 8)}`)
  await hydrated(page)
  const trigger = filtersButton(page)
  const selectedBorder = await trigger.evaluate(button => getComputedStyle(button).borderTopColor)
  await trigger.hover()
  await trigger.evaluate(button => Promise.all(button.getAnimations().map(animation => animation.finished)))
  await expect(trigger).toHaveCSS('border-top-color', selectedBorder)
  await trigger.click()
  const clear = sheet(page).getByRole('button', { name: 'Clear all' })
  const width = () => clear.evaluate(async button => {
    await Promise.all(button.getAnimations().map(animation => animation.finished))
    return button.getBoundingClientRect().width
  })
  await clear.hover()
  const resting = await width()
  await page.mouse.down()
  const pressed = await width()
  await sheet(page).screenshot({ path: testInfo.outputPath('clear-pressed.png') })
  await page.mouse.up()
  expect(pressed).toBe(resting)
  await expect(sheet(page)).toHaveCount(0)
  await expect(filtersButton(page)).toHaveText('Filters')
})

test('a filter nothing matches offers Clear filters, which restores the unfiltered contest board', async ({ page, request, seeded }) => {
  const { contest } = seeded
  const whole = await filteredBoard(request, contestBoard(contest.id))
  await page.goto(`/contests/${contest.id}/leaderboard?tag=nothing-${randomUUID().slice(0, 8)}`)
  await expect(page.getByRole('heading', { name: 'No one matches these filters' })).toBeVisible()
  await hydrated(page)
  await page.getByRole('link', { name: 'Clear filters' }).click()
  await expect(page).toHaveURL(new RegExp(`/contests/${contest.id}/leaderboard/1$`))
  await expect(filtersButton(page)).toBeFocused()
  await expectUnfiltered(page, 'Standings', contest.title)
  await expectRows(page, whole.entries, userId => `/contests/${contest.id}/profile/${userId}/1`)
})

const year = new Date().getUTCFullYear()
for (const board of [
  { path: '/leaderboard/all-time', api: '/immersion/leaderboard/global', name: 'All-time official standings', title: 'All time leaderboard' },
  { path: `/leaderboard/yearly/${year}`, api: `/immersion/leaderboard/yearly/${year}`, name: `${year} official standings`, title: `${year} leaderboard` },
]) test(`${board.title}: a filter nothing matches empties the board and offers Clear filters, which restores it`, async ({ page, request, seeded }, testInfo) => {
  void seeded
  const whole = await filteredBoard(request, board.api)
  // An empty board would read "0 people" with or without its filter.
  expect(whole.total_size).toBeGreaterThan(0)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${board.path}?tag=nothing-${randomUUID().slice(0, 8)}`)
  await expect(page).toHaveTitle(`${board.title} (filtered) · Tadoku`)
  await expect(page.getByRole('region', { name: board.name }).getByText('0 people', { exact: true })).toBeVisible()
  await expectNoFilterRow(page, board.name)
  await expect(page.getByRole('heading', { name: 'No one matches these filters' })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath(`${board.path.split('/')[2]}-empty-phone.png`), fullPage: true })

  await hydrated(page)
  await page.getByRole('link', { name: 'Clear filters' }).click()
  await expect(page).toHaveURL(new RegExp(`${board.path}/1$`))
  await expectUnfiltered(page, board.name, board.title)
  await expectRows(page, whole.entries, userId => `/profile/${userId}/statistics`)
})

test('an ended contest keeps a tag filter, and a tag nothing matches offers Clear filters', async ({ page, adminContext }) => {
  const created = await adminContext.request.post(`${api}/immersion/contests`, {
    data: {
      title: `Webv3 ended board ${randomUUID().slice(0, 8)}`,
      description: 'Created by the Webv3 leaderboard filter journeys.',
      contest_start: day(-10),
      contest_end: day(-3),
      registration_end: day(-3),
      private: false,
      official: false,
      language_code_allow_list: null,
      activity_type_id_allow_list: [1, 2],
    },
  })
  expect(created.ok(), `contest creation answered ${created.status()}`).toBeTruthy()
  const { id: contestId } = await created.json() as { id: string }
  const tag = `nothing-${randomUUID().slice(0, 8)}`
  await page.goto(`/contests/${contestId}/leaderboard?tag=${tag}`)
  await expect(page).toHaveURL(new RegExp(`/contests/${contestId}/leaderboard\\?tag=${tag}$`))
  await expect(page.getByText('Ended', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'No one matches these filters' })).toBeVisible()
  await hydrated(page)
  await filtersButton(page).click()
  await expect(menuValue(page, tag)).toBeChecked()
  await page.keyboard.press('Escape')
  await page.getByRole('link', { name: 'Clear filters' }).click()
  await expect(page).toHaveURL(new RegExp(`/contests/${contestId}/leaderboard/1$`))
  await expect(filtersButton(page)).toBeFocused()
  await expect(filtersButton(page)).toHaveText('Filters')
})
