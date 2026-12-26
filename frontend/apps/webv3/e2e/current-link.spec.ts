import type { Cookie } from '@playwright/test'
import { api, expect, hydrated, reader, test, webv3 } from './logging-fixtures'

for (const javaScriptEnabled of [false, true]) {
  test(`only a link to this exact address is the current page ${javaScriptEnabled ? 'once hydrated' : 'in the server’s HTML'}`, async ({ browser, returningLearner, readerCookies }, testInfo) => {
    test.skip(!reader.email, 'Set development fixture credentials')
    const { context, id } = returningLearner
    const response = await context.request.post(`${api}/immersion/logs`, {
      data: { language_code: 'jpn', activity_id: 2, duration_seconds: 600, tags: [], registration_ids: [] },
    })
    expect(response.status()).toBe(200)
    const log = await response.json() as { id: string }
    const pageFor = async (cookies: Cookie[]) => {
      const visitor = await browser.newContext({ baseURL: webv3, javaScriptEnabled })
      await visitor.addCookies(cookies)
      return visitor.newPage()
    }
    const owner = await pageFor(await context.cookies())
    const other = await pageFor(readerCookies)

    // Each of these leads to the address above the page, or to this page without its query.
    for (const [page, path, name, shot] of [
      [owner, `/logs/${log.id}/edit`, 'Cancel', 'edit'],
      [owner, `/logs/${log.id}/contests`, 'Cancel', 'contest-step'],
      [owner, `/profile/${id}/updates/1?date=2000-01-01`, 'Show all activity', 'profile-day'],
      [owner, `/profile/${id}/statistics/all?tag=no-such-tag`, 'Clear filters', 'profile-filtered'],
      [other, `/logs/${log.id}/edit`, 'View the log', 'edit-refused'],
      [other, `/logs/${log.id}/contests`, 'View the log', 'contest-step-refused'],
    ] as const) {
      const link = page.getByRole('main').getByRole('link', { name, exact: true })
      await page.goto(path)
      if (javaScriptEnabled) await hydrated(page)
      await expect(link).toBeVisible()
      await expect(link).not.toHaveAttribute('aria-current')
      if (javaScriptEnabled) await page.screenshot({ path: testInfo.outputPath(`${shot}.png`) })
    }
    // The tab of the page itself still is.
    await owner.goto(`/profile/${id}/statistics/all?tag=no-such-tag`)
    await expect(owner.getByRole('main').getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page')
    await owner.context().close()
    await other.context().close()
  })
}

test('the phone menu marks Profile on a year of the viewer’s own profile, and not elsewhere', async ({ returningLearner }) => {
  const page = await returningLearner.context.newPage()
  await page.setViewportSize({ width: 390, height: 844 })
  const profile = page.getByRole('region', { name: `${returningLearner.name} account` }).getByRole('link', { name: 'Profile', exact: true })

  await page.goto(`/profile/${returningLearner.id}/statistics/all`)
  await hydrated(page)
  await page.getByRole('button', { name: 'Open menu', exact: true }).click()
  await expect(profile).toHaveAttribute('aria-current', 'page')

  await page.goto('/')
  await hydrated(page)
  await page.getByRole('button', { name: 'Open menu', exact: true }).click()
  await expect(profile).toBeVisible()
  await expect(profile).not.toHaveAttribute('aria-current')
})
