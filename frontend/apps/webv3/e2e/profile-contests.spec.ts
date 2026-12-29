import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { createContest, register } from './contest-profile'
import { faultyWebv3 } from './fault-server'
import { accountId, api, expect, hydrated, reader, test, webv3 } from './logging-fixtures'

test('a profile past the last contest page links back to the same filtered year', async ({ adminContext, learner, page }) => {
  const contest = await createContest(adminContext)
  await register(learner.context, contest.id)
  const path = `/profile/${learner.id}/statistics/${new Date().getUTCFullYear()}`
  await page.goto(`${path}?contests=99&language=jpn`)
  const contests = page.getByRole('region', { name: 'Contests', exact: true })
  await contests.getByRole('link', { name: 'Go to the first page' }).click()
  await expect(page).toHaveURL(`${webv3}${path}?contests=1&language=jpn#profile-contests`)
  await expect(contests.getByRole('link', { name: contest.title })).toBeVisible()
})

test('contest pages announce the new title once and keep focus near Contests', async ({ page, readerContext }, testInfo) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  test.setTimeout(150_000)
  const userId = await accountId(readerContext)
  const year = new Date().getUTCFullYear()
  const registrations = Array.from({ length: 51 }, (_, index) => {
    const id = randomUUID()
    return {
      contest_id: id, user_id: userId, user_display_name: 'Dev Reader', languages: [],
      contest: {
        id, title: `Reading round ${index + 1}`, private: false, official: false,
        contest_start: `${year}-01-01`, contest_end: `${year}-01-31`, registration_end: `${year}-01-15`,
        allowed_activities: [], allowed_languages: null,
      },
    }
  })
  const server = await faultyWebv3(join(testInfo.project.testDir, '..'), api!)
  try {
    for (const index of [0, 1]) {
      server.faults.push({
        kind: 'json',
        path: new RegExp(`^/immersion/users/${userId}/contest-registrations/${year}.*[?&]page=${index}(&|$)`),
        body: { registrations: registrations.slice(index * 50, index * 50 + 50), total_size: 51, next_page_token: '' },
      })
    }
    const url = `${server.url}/profile/${userId}/statistics/${year}`
    const first = 'Profile statistics · Dev Reader · Tadoku'
    const second = 'Profile statistics · Dev Reader · page 2 · Tadoku'
    const pageTwo = url + '?contests=2'
    // Compile the profile outside the journey's API deadline without caching its public reads.
    await fetch(pageTwo, { headers: { Cookie: 'tadoku_session=expired' } })
    await page.goto(pageTwo)
    await expect(page).toHaveTitle(second)
    await expect(page.getByRole('link', { name: 'Reading round 51' })).toBeVisible()
    await page.goto(url)
    await hydrated(page)
    await expect(page).toHaveTitle(first)
    const titles = await page.locator('#route-announcer').evaluateHandle(status => {
      const changes: string[] = []
      new MutationObserver(() => {
        if (status.textContent) changes.push(status.textContent)
      }).observe(status, { childList: true, subtree: true, characterData: true })
      return changes
    })
    const expected: string[] = []
    const pager = page.getByRole('navigation', { name: 'Contest pages', exact: true })
    await page.route('**/_serverFn/**', async route => {
      await new Promise(resolve => setTimeout(resolve, 2_000))
      await route.continue()
    })
    for (const [link, number, title] of [['Next page', 2, second], ['Previous page', 1, first]] as const) {
      await pager.getByRole('link', { name: link }).press('Enter')
      await expect(page).toHaveURL(`${url}?contests=${number}#profile-contests`)
      await expect(pager.locator('[aria-current="page"]')).toHaveAccessibleName(`Page ${number} of 2`, { timeout: 1_000 })
      await expect(page).toHaveTitle(title)
      await page.screenshot({ path: testInfo.outputPath(`contests-${number}.png`) })
      expected.push(title)
      await expect.poll(() => titles.jsonValue()).toEqual(expected)
      const heading = page.getByRole('heading', { name: 'Contests', exact: true })
      await expect(heading).toBeFocused()
      await expect(heading).toBeInViewport()
    }
  } finally {
    await server.close()
  }
})
