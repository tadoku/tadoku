import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { ImmersionContest, ImmersionContestConfigurationOptions, ImmersionContestSummary, ImmersionContestView, ImmersionLeaderboard } from 'api-client'
import type { Page } from '@playwright/test'
import { submitLog } from './contest-profile'
import { faultyWebv3 } from './fault-server'
import { accountId, admin, api, contestRows, expect, hydrated, test, webv3 } from './logging-fixtures'
import { apiJson, standingRows } from './standings'

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)

/** Text of exactly `length` characters, starting with its own ID. */
const text = (length: number) => `${randomUUID().slice(0, 8)} ${'a long autumn of novels and podcasts '.repeat(8)}`.slice(0, length - 1).padEnd(length, '.')

async function fitsWidth(page: Page, at: string) {
  await page.evaluate(() => document.fonts.ready)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `sideways scroll of ${at}`).toBeLessThanOrEqual(0)
}

test.describe('contests and logs with the longest content', () => {
  test.skip(!webv3 || !api || !admin.email || !admin.password, 'Set WEBV3_BASE_URL, TADOKU_API_URL, E2E_SECOND_EMAIL and E2E_SECOND_PASSWORD')
  test.describe.configure({ timeout: 90_000 })

  test('a contest that names every language wraps them inside its row and keeps its title readable', async ({ adminContext }, testInfo) => {
    const { languages } = await apiJson<ImmersionContestConfigurationOptions>(adminContext.request, '/immersion/contests/configuration-options')
    const title = `Every language ${randomUUID().slice(0, 8)}`
    const created = await adminContext.request.post(`${api}/immersion/contests`, {
      data: {
        title,
        contest_start: day(0),
        contest_end: day(30),
        registration_end: day(14),
        private: true,
        official: false,
        language_code_allow_list: languages.map(language => language.code),
        activity_type_id_allow_list: [1, 2],
      },
    })
    expect(created.ok(), `contest creation answered ${created.status()}`).toBeTruthy()

    const page = await adminContext.newPage()
    await page.goto('/contests/my-contests/1')
    await hydrated(page)
    const row = contestRows(page).filter({ has: page.getByRole('heading', { name: title, exact: true }) })
    for (const width of [320, 390, 768, 1024, 1280]) {
      await page.setViewportSize({ width, height: 900 })
      await fitsWidth(page, `the contest list at ${width}px`)
      await expect(row.getByText(languages.at(-1)!.name)).toBeInViewport()
      const heading = (await row.getByRole('link', { name: title, exact: true }).boundingBox())!
      // The 23-character title stays on one line beside the languages.
      expect(heading.height, `height of the contest's title at ${width}px`).toBeLessThan(40)
      await page.screenshot({ path: testInfo.outputPath(`languages-${width}.png`) })
    }
  })

  test('a back link named after a long contest title or log description stays on one line', async ({ adminContext }, testInfo) => {
    // The API takes 255 characters for a log's description.
    const [title, description] = [text(100), text(255)]
    const created = await adminContext.request.post(`${api}/immersion/contests`, {
      data: {
        title,
        contest_start: day(0),
        contest_end: day(30),
        registration_end: day(14),
        private: true,
        official: false,
        language_code_allow_list: null,
        activity_type_id_allow_list: [1, 2],
      },
    })
    expect(created.ok(), `contest creation answered ${created.status()}`).toBeTruthy()
    const contest = await created.json() as ImmersionContest
    const log = await submitLog(adminContext, contest.id!, description)

    const page = await adminContext.newPage()
    for (const [name, path, label] of [
      ['registration', `/contests/${contest.id}/registration`, title],
      ['scoring', `/contests/${contest.id}/scoring`, title],
      ['participant', `/contests/${contest.id}/profile/${await accountId(adminContext)}/1`, title],
      ['log-edit', `/logs/${log.id}/edit`, description],
      ['log-contests', `/logs/${log.id}/contests`, description],
    ]) {
      await page.goto(path)
      await hydrated(page)
      // Assistive technology and the tooltip still get the whole name.
      const back = page.getByRole('main').getByRole('link', { name: label, exact: true })
      for (const width of [320, 390, 768, 1280]) {
        await page.setViewportSize({ width, height: 900 })
        await fitsWidth(page, `${name} at ${width}px`)
        expect((await back.boundingBox())!.height, `height of the ${name} back link at ${width}px`).toBeLessThan(40)
        await page.screenshot({ path: testInfo.outputPath(`back-link-${name}-${width}.png`) })
      }
      await expect(back.getByTitle(label, { exact: true })).toBeVisible()
    }
  })
})

test.describe('boards with an unbreakable name', () => {
  test.skip(!webv3 || !api, 'Set WEBV3_BASE_URL and TADOKU_API_URL')
  test.describe.configure({ timeout: 90_000 })

  // The latest official round is shared by the whole tenant, so a local server stands in one this test owns.
  let server: Awaited<ReturnType<typeof faultyWebv3>>
  test.beforeAll(async () => {
    test.setTimeout(150_000)
    server = await faultyWebv3(join(test.info().project.testDir, '..'), api!)
  })
  test.afterAll(async () => server?.close())

  test('the home top five and the latest leaderboard keep Score beside a long name', async ({ page }, testInfo) => {
    const id = randomUUID()
    const contest: ImmersionContestView = {
      id, title: 'Long name round', contest_start: day(-5), contest_end: day(25), registration_end: day(10),
      private: false, official: true, allowed_languages: null, allowed_activities: [{ id: 1, name: 'Reading' }],
    }
    const summary: ImmersionContestSummary = { participant_count: 2, language_count: 1, total_score: 13000 }
    // The first has 32 characters, the most the API takes, and nowhere to break.
    const names = ['bartholomew_fitzgerald_northwind', 'Ann']
    const board: ImmersionLeaderboard = {
      entries: names.map((name, index) => ({
        rank: index + 1, user_id: randomUUID(), user_display_name: name, score: 12345.6 - index * 11000, is_tie: false,
      })),
      total_size: names.length,
      next_page_token: '',
    }
    server.faults.push(
      { path: /^\/immersion\/contests\/latest-official/, kind: 'json', body: contest },
      { path: new RegExp(`^/immersion/contests/${id}/summary`), kind: 'json', body: summary },
      { path: new RegExp(`^/immersion/contests/${id}/leaderboard`), kind: 'json', body: board },
    )
    // Compiling the first page can outlast the server's deadline for its API reads, which would then show no board.
    await fetch(server.url)

    for (const [name, path] of [['home', '/'], ['latest', '/leaderboard/latest/1']]) {
      await page.goto(`${server.url}${path}`)
      await hydrated(page, testInfo.timeout)
      await page.evaluate(() => document.fonts.ready)
      await expect(standingRows(page)).toHaveCount(names.length)
      const region = page.getByRole('region').filter({ has: page.getByRole('table') }).last()
      for (const width of [320, 390, 768, 1280]) {
        await page.setViewportSize({ width, height: 900 })
        await page.screenshot({ path: testInfo.outputPath(`${name}-${width}.png`), fullPage: true })
        expect(await region.evaluate(table => table.scrollWidth - table.clientWidth), `${name} table's sideways scroll at ${width}px`).toBe(0)
      }
    }
  })
})
