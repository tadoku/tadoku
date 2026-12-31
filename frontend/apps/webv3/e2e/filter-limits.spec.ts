import { randomUUID } from 'node:crypto'
import { createContest, createLog, profilePath, register, type Contest } from './contest-profile'
import { accountId, admin, api, expect, hydrated, reader, statValue, test as base, webv3 } from './logging-fixtures'

interface Seeded { contest: Contest; userId: string }

// One more tag than a filter accepts, so the last one is always past the limit.
const tags = Array.from({ length: 21 }, (_, index) => `limit-${String(index + 1).padStart(2, '0')}`)

/** Dev Reader's profile in a contest Dev Admin creates once per worker: 20 tags over three logs, and the 21st on a fourth. */
const test = base.extend<{ profile: Seeded }, { seededProfile: Seeded | undefined }>({
  seededProfile: [async ({ browser, readerCookies, adminCookies }, provide) => {
    if (!webv3 || !api || !readerCookies.length || !adminCookies.length) return provide(undefined)
    const [readerContext, adminContext] = await Promise.all([browser.newContext({ baseURL: webv3 }), browser.newContext({ baseURL: webv3 })])
    await readerContext.addCookies(readerCookies)
    await adminContext.addCookies(adminCookies)
    const contest = await createContest(adminContext, 30, `Webv3 filter limits ${randomUUID().slice(0, 8)}`)
    const registration = await register(readerContext, contest.id)
    for (const [index, chunk] of [tags.slice(0, 7), tags.slice(7, 14), tags.slice(14, 20), tags.slice(20)].entries()) {
      await createLog(readerContext, registration, { language: 'jpn', activity: 2, minutes: 10, tags: chunk }, `webv3-limits-${index}`)
    }
    const userId = await accountId(readerContext)
    await Promise.all([readerContext.close(), adminContext.close()])
    await provide({ contest, userId })
  }, { scope: 'worker' }],
  profile: async ({ seededProfile }, provide) => {
    base.skip(!reader.email || !admin.email || !seededProfile, 'Set WEBV3_BASE_URL, TADOKU_API_URL and both development fixture identities')
    await provide(seededProfile!)
  },
})

const query = (chosen: string[]) => chosen.map(tag => `tag=${tag}`).join('&')

test('at 20 tags the menu stops further tags, and removing one makes them available again', async ({ page, profile }, testInfo) => {
  const path = profilePath(profile.contest.id, profile.userId)
  await page.goto(`${path}?${query(tags.slice(0, 19))}`)
  await hydrated(page)
  // Enter skips the opening animation so scrolling to Show all cannot flip the menu mid-click.
  await page.getByRole('button', { name: /^Filters/ }).filter({ visible: true }).press('Enter')
  const tag = (name: string) => page.getByRole('menuitemcheckbox', { name: new RegExp(`^${name}`) })
  await page.getByRole('menuitem', { name: 'Show all 21' }).click()

  await tag(tags[19]).click()
  await expect(page).toHaveURL(url => url.searchParams.getAll('tag').length === 20)
  await expect(tag(tags[19])).toBeChecked()
  await expect(tag(tags[20])).toBeDisabled()
  await expect(page.getByRole('group', { name: /^Tag/ })).toContainText(/limit reached/i)
  await page.screenshot({ path: testInfo.outputPath('tag-limit-menu.png') })

  await tag(tags[0]).click()
  await expect(page).toHaveURL(url => url.searchParams.getAll('tag').length === 19)
  await expect(tag(tags[20])).toBeEnabled()
  await expect(page.getByRole('group', { name: /^Tag/ })).not.toContainText(/limit reached/i)
  await tag(tags[20]).click()
  await expect(page).toHaveURL(url => url.searchParams.getAll('tag').at(-1) === tags[20])
})

for (const phone of [false, true]) {
  test(`unchecking an excess tag keeps focus on a selected tag in the ${phone ? 'sheet' : 'menu'}`, async ({ page, profile }, testInfo) => {
    if (phone) await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`${profilePath(profile.contest.id, profile.userId)}?${query(tags)}`)
    await hydrated(page)
    await page.getByRole('button', { name: /^Filters/ }).filter({ visible: true }).press('Enter')
    const popup = page.getByRole(phone ? 'dialog' : 'menu')
    const group = popup.getByRole('group', { name: /^Tag/ })
    const tag = (name: string) => group.getByRole(phone ? 'checkbox' : 'menuitemcheckbox', { name: new RegExp(`^${name}`) })
    await tag(tags[0]).press('Space')
    await expect(tag(tags[0])).toBeDisabled()
    await expect(group).toHaveAccessibleName(/Tag, limit reached/i)
    await expect(tag(tags[1])).toBeFocused()
    await expect(page).toHaveURL(url => url.searchParams.getAll('tag').length === 20)
    await page.screenshot({ path: testInfo.outputPath('tag-limit-focus.png'), animations: 'disabled' })

    await page.keyboard.press('Space')
    await expect(tag(tags[0])).toBeEnabled()
    const label = group.getByText('Tag', { exact: true })
    await expect(label).toHaveAttribute('aria-live', 'polite')
    await expect(label).toHaveAttribute('aria-atomic', 'true')
    await tag(tags[0]).press('Space')
    await expect(group).toHaveAccessibleName(/Tag, limit reached/i)
    await expect(tag(tags[0])).toBeFocused()
  })
}

test('without JavaScript, submitting 21 tags says only the first 20 apply', async ({ browser, profile }, testInfo) => {
  const context = await browser.newContext({ baseURL: webv3, javaScriptEnabled: false })
  const page = await context.newPage()
  const path = profilePath(profile.contest.id, profile.userId)
  await page.goto(path)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.getByText('Filters', { exact: true }).click()
  const form = page.getByRole('form', { name: 'Filters' })
  for (const name of tags) await form.getByRole('checkbox', { name: new RegExp(`^${name}`) }).check()
  await form.getByRole('button', { name: 'Apply' }).click()

  await expect(page).toHaveURL(url => url.searchParams.getAll('tag').length === 21)
  await expect(page.getByRole('alert')).toHaveText('Choose up to 20 tags. Only the first 20 apply.')
  await expect(page.getByText('Filters (21)', { exact: true })).toBeVisible()
  // The API read the first 20 tags: the fourth log, tagged only with the 21st, doesn't match.
  await expect(statValue(page, 'Logs')).toHaveText('3')
  await page.screenshot({ path: testInfo.outputPath('tag-limit-form.png'), fullPage: true })

  await page.goto(`${path}?${query(tags.slice(0, 20))}`)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await context.close()
})

test('an oversized board address keeps one extra tag and names only the applied tags', async ({ browser, profile }, testInfo) => {
  const context = await browser.newContext({ baseURL: webv3, javaScriptEnabled: false })
  const page = await context.newPage()
  const path = `/contests/${profile.contest.id}/leaderboard/1`
  const extra = Array.from({ length: 80 }, (_, index) => `extra-${index}`)
  await page.goto(`${path}?${query(['', 'LIMIT-01', ...tags, ...extra])}`)
  await expect(page.getByRole('alert')).toHaveText('Choose up to 20 tags. Only the first 20 apply.')
  const table = page.getByRole('table')
  await page.screenshot({ path: testInfo.outputPath('oversized-board.png') })
  await expect.soft(table).toHaveAccessibleName(new RegExp(`filtered by ${tags.slice(0, 20).join(', ')}$`))
  await expect.soft(table.getByRole('link').first()).toHaveAttribute('href', `/contests/${profile.contest.id}/profile/${profile.userId}/1?${query(tags)}`)
  await page.getByText(/^Filters \(\d+\)$/).click()
  const form = page.getByRole('form', { name: 'Filters' })
  await expect(form.getByRole('checkbox', { checked: true })).toHaveCount(21)
  await form.getByRole('checkbox', { name: /^limit-21/ }).uncheck()
  await form.getByRole('button', { name: 'Apply' }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByText('Filters (20)', { exact: true })).toBeVisible()
  await context.close()
})
