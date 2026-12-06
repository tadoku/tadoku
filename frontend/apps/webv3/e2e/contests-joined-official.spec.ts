import type { APIRequestContext, BrowserContext } from '@playwright/test'
import { admin, api, contestRows, expect, reader, test, webv3 } from './logging-fixtures'

/** The Joined list's page size, so an API page maps to the Joined page with the same number. */
const pageSize = 25

test.beforeEach(() => {
  test.skip(!webv3 || !api, 'Set WEBV3_BASE_URL and TADOKU_API_URL')
})

interface Registration {
  contest: { id: string; title: string; official: boolean; allowed_activities: { name: string }[] }
}

/** The Joined page, counted from 1, that lists the registration matching `match`, if any. */
async function findRegistration(request: APIRequestContext, match: (registration: Registration) => boolean) {
  for (let number = 1; ; number++) {
    const response = await request.get(`${api}/immersion/contests/registrations?page_size=${pageSize}&page=${number - 1}`)
    expect(response.ok(), `registration list answered ${response.status()}`).toBeTruthy()
    const { registrations } = await response.json() as { registrations: Registration[] }
    const found = registrations.find(match)
    if (found) return { page: number, contest: found.contest }
    if (registrations.length < pageSize) return undefined
  }
}

/**
 * Gives Dev Reader a registration in an official round of this journey's own, reused across runs. It started last
 * year, so it is never the latest official round other journeys read, and its registration stays open until next year.
 */
async function ensureJoinedOfficial(readerContext: BrowserContext, adminContext: BrowserContext) {
  const title = 'Webv3 joined official check'
  const joined = await findRegistration(readerContext.request, registration => registration.contest.title === title)
  if (joined) return joined
  const year = new Date().getUTCFullYear()
  const created = await adminContext.request.post(`${api}/immersion/contests`, {
    data: {
      title,
      description: 'Created by the Webv3 Joined list journey.',
      contest_start: `${year - 1}-01-01`,
      contest_end: `${year + 1}-12-31`,
      registration_end: `${year + 1}-12-31`,
      private: false,
      official: true,
      language_code_allow_list: [],
      activity_type_id_allow_list: [1, 2],
    },
  })
  expect(created.ok(), `contest creation answered ${created.status()}`).toBeTruthy()
  const { id } = await created.json() as { id: string }
  const registered = await readerContext.request.post(`${api}/immersion/contests/${id}/registration`, { data: { language_codes: ['jpn'] } })
  expect(registered.ok(), `registration answered ${registered.status()}`).toBeTruthy()
  return (await findRegistration(readerContext.request, registration => registration.contest.id === id))!
}

test('the Joined list names an official contest’s activities', async ({ readerContext, adminContext }, testInfo) => {
  test.skip(!reader.email || !reader.password || !admin.email || !admin.password, 'Set E2E_READER_EMAIL, E2E_READER_PASSWORD, E2E_SECOND_EMAIL and E2E_SECOND_PASSWORD')
  const { page: number, contest } = await ensureJoinedOfficial(readerContext, adminContext)
  expect(contest.official).toBe(true)

  const page = await readerContext.newPage()
  await page.goto(`/contests/joined/${number}`)
  const row = contestRows(page).filter({ has: page.getByRole('heading', { name: contest.title, exact: true }) })
  await expect(row.getByText(contest.allowed_activities.map(activity => activity.name).join(', '), { exact: true })).toBeVisible()
  await row.screenshot({ path: testInfo.outputPath('joined-official-row.png') })
})
