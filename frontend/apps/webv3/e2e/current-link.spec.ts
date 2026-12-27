import { api, expect, hydrated, reader, test } from './logging-fixtures'

for (const javaScriptEnabled of [false, true]) {
  test.describe(javaScriptEnabled ? 'once hydrated' : 'in the server’s HTML', () => {
    test.use({ javaScriptEnabled })

    test('only a link to this exact address is the current page', async ({ returningLearner, readerContext }, testInfo) => {
      test.skip(!reader.email, 'Set development fixture credentials')
      const { context, id } = returningLearner
      const response = await context.request.post(`${api}/immersion/logs`, {
        data: { language_code: 'jpn', activity_id: 2, duration_seconds: 600, tags: [], registration_ids: [] },
      })
      expect(response.status()).toBe(200)
      const log = await response.json() as { id: string }
      const owner = await context.newPage()
      const other = await readerContext.newPage()

      // Each of these leads to the address above the page, or to this page without its query.
      for (const [page, path, name, shot] of [
        [owner, `/logs/${log.id}/edit`, 'Cancel', 'edit'],
        [owner, `/logs/${log.id}/contests`, 'Cancel', 'contest-step'],
        [owner, `/profile/${id}/updates/1?date=2000-01-01`, 'Show all activity', 'profile-day'],
        [owner, `/profile/${id}/statistics/all?tag=no-such-tag`, 'Clear filters', 'profile-filtered'],
        [other, `/logs/${log.id}/edit`, 'View the log', 'edit-refused'],
        [other, `/logs/${log.id}/contests`, 'View the log', 'contest-step-refused'],
      ] as const) {
        const main = page.getByRole('main')
        const link = main.getByRole('link', { name, exact: true })
        await page.goto(path)
        if (javaScriptEnabled) await hydrated(page)
        await expect(link).toBeVisible()
        await expect(link).not.toHaveAttribute('aria-current')
        if (name === 'Clear filters') {
          await expect(main.getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page')
        }
        if (javaScriptEnabled) await page.screenshot({ path: testInfo.outputPath(`${shot}.png`) })
      }
    })

    test('the phone menu marks Profile on a year of the viewer’s own profile, and not elsewhere', async ({ returningLearner }) => {
      const page = await returningLearner.context.newPage()
      await page.setViewportSize({ width: 390, height: 844 })
      const profile = page.getByRole('region', { name: `${returningLearner.name} account` }).getByRole('link', { name: 'Profile', exact: true })
      const openMenu = async (path: string) => {
        await page.goto(path)
        if (javaScriptEnabled) await hydrated(page)
        await page.getByRole(javaScriptEnabled ? 'button' : 'link', { name: 'Open menu', exact: true }).click()
        await expect(profile).toBeVisible()
      }

      await openMenu(`/profile/${returningLearner.id}/statistics/all`)
      await expect(profile).toHaveAttribute('aria-current', 'page')
      await openMenu('/')
      await expect(profile).not.toHaveAttribute('aria-current')
    })
  })
}
