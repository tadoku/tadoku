import { randomUUID } from 'node:crypto'
import type { APIRequestContext, Page } from '@playwright/test'
import { createContest, createLog, filterQuery, register, submitLog, type Contest, type Filters } from './contest-profile'
import { accountId, admin, api, expect, reader, test as base, webv3 } from './logging-fixtures'
import { apiJson, type Board } from './standings'

interface Seeded { contest: Contest; readerId: string; adminId: string }
interface Facets { languages: { code: string; participants: number }[]; activities: { id: number; participants: number }[]; tags: { tag: string; participants: number }[] }

/**
 * A contest Dev Admin creates once per worker. Dev Reader and Dev Admin tie on one podcast listening log each; Dev Reader
 * also reads manga, so they lead overall, and Dev Admin reads a book. The official boards have a score this year too.
 */
export const test = base.extend<{ seeded: Seeded }, { seededBoard: Seeded | undefined }>({
  seededBoard: [async ({ browser, readerCookies, adminCookies }, provide) => {
    if (!webv3 || !api || !readerCookies.length || !adminCookies.length) return provide(undefined)
    const [readerContext, adminContext] = await Promise.all([browser.newContext({ baseURL: webv3 }), browser.newContext({ baseURL: webv3 })])
    await readerContext.addCookies(readerCookies)
    await adminContext.addCookies(adminCookies)
    const contest = await createContest(adminContext, 30, `Webv3 board filters ${randomUUID().slice(0, 8)}`)
    const readerRegistration = await register(readerContext, contest.id, ['jpn', 'kor'])
    const adminRegistration = await register(adminContext, contest.id, ['jpn'])
    await createLog(readerContext, readerRegistration, { language: 'jpn', activity: 2, minutes: 20, tags: ['podcast'] }, 'webv3-board-0')
    await createLog(readerContext, readerRegistration, { language: 'kor', activity: 1, pages: 30, tags: ['manga'] }, 'webv3-board-1')
    await createLog(adminContext, adminRegistration, { language: 'jpn', activity: 2, minutes: 20, tags: ['podcast'] }, 'webv3-board-2')
    await createLog(adminContext, adminRegistration, { language: 'jpn', activity: 1, pages: 10, tags: ['book'] }, 'webv3-board-3')
    // The yearly and all-time boards count official rounds only. When the tenant has no such score this year, Dev
    // Reader gets one in a round that started last year, which is never the latest official round other journeys read.
    const year = new Date().getUTCFullYear()
    if (!(await filteredBoard(readerContext.request, `/immersion/leaderboard/yearly/${year}`)).total_size) {
      const official = await adminContext.request.post(`${api}/immersion/contests`, {
        data: {
          title: `Webv3 official board ${randomUUID().slice(0, 8)}`,
          description: 'Created by the Webv3 leaderboard filter journeys.',
          contest_start: `${year - 1}-01-01`,
          contest_end: `${year + 1}-12-31`,
          registration_end: `${year + 1}-12-31`,
          private: false,
          official: true,
          language_code_allow_list: [],
          activity_type_id_allow_list: [1, 2],
        },
      })
      expect(official.ok(), `official contest creation answered ${official.status()}`).toBeTruthy()
      await submitLog(readerContext, (await official.json() as { id: string }).id, 'webv3-official-board')
    }
    const [readerId, adminId] = await Promise.all([accountId(readerContext), accountId(adminContext)])
    await Promise.all([readerContext.close(), adminContext.close()])
    await provide({ contest, readerId, adminId })
  }, { scope: 'worker' }],
  seeded: async ({ seededBoard }, provide) => {
    base.skip(!reader.email || !admin.email || !seededBoard, 'Set WEBV3_BASE_URL, TADOKU_API_URL and both development fixture identities')
    await provide(seededBoard!)
  },
})

/** One page of a board as the API ranks it under these filters. */
export const filteredBoard = (request: APIRequestContext, path: string, filters: Filters = {}, page = 1) => {
  const query = filterQuery(filters)
  query.set('page_size', '50')
  query.set('page', String(page - 1))
  return apiJson<Board>(request, `${path}?${query}`)
}

export const facets = (request: APIRequestContext, path: string, filters: Filters = {}) =>
  apiJson<Facets>(request, `${path}/facets?${filterQuery(filters)}`)

export const contestBoard = (id: string) => `/immersion/contests/${id}/leaderboard`
export const filtersButton = (page: Page) => page.getByRole('button', { name: /^Filters/ }).filter({ visible: true })
export const menuValue = (page: Page, name: string) => page.getByRole('menuitemcheckbox', { name: new RegExp(`^${name}`) })
export const sheet = (page: Page) => page.getByRole('dialog', { name: 'Filters' })

/** The Filters control is the only place that lists or clears the filters, and nothing explains how tags overlap. */
export async function expectNoFilterRow(page: Page, board: string) {
  const region = page.getByRole('region', { name: board, exact: true })
  await expect(region.getByRole('group', { name: 'Applied filters' })).toHaveCount(0)
  await expect(region.getByRole('button', { name: /^(Remove |Clear)/ })).toHaveCount(0)
  await expect(page.getByText(/overlap|on both boards/i)).toHaveCount(0)
}

/** The browser lays each column heading out on one line. */
export const headingLines = (page: Page) => page.getByRole('table').getByRole('columnheader').evaluateAll(cells => cells.map(cell => {
  const text = document.createRange()
  text.selectNodeContents(cell)
  return text.getClientRects().length
}))

/** The table's name and ranks off the podium identify a filtered ranking; only the Filters control changes it. */
export async function expectFilteredMarkers(page: Page, { board, names, title }: { board: string; names: string[]; title: string }) {
  await expect(page).toHaveTitle(`${title} (filtered) · Tadoku`)
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex')
  const region = page.getByRole('region', { name: board, exact: true })
  await expect(region.getByText('Filtered', { exact: true })).toHaveCount(0)
  await expectNoFilterRow(page, board)
  await expect(page.getByText(/Ranked by .* only\.|not the overall ranking/i)).toHaveCount(0)
  await expect(region.getByRole('link', { name: 'Overall standings' })).toHaveCount(0)
  const table = page.getByRole('table')
  await expect(table.getByRole('columnheader')).toHaveText(['Rank', 'Participant', 'Score'])
  await expect(table).toHaveAccessibleName(new RegExp(`, filtered by ${names.join(', ')}$`))
  await expect(table.locator('[data-podium]')).toHaveCount(0)
}

/** None of the markers remain on an unfiltered board. */
export async function expectUnfiltered(page: Page, board: string, title: string) {
  await expect(page).toHaveTitle(`${title} · Tadoku`)
  await expect(page.getByRole('region', { name: board, exact: true })).toBeVisible()
  await expect(page.getByRole('table').getByRole('columnheader')).toHaveText(['Rank', 'Participant', 'Score'])
  await expect(page.getByRole('table')).not.toHaveAccessibleName(/filtered by/)
  await expectNoFilterRow(page, board)
  await expect(page.locator('meta[name="robots"]')).toHaveCount(0)
}
