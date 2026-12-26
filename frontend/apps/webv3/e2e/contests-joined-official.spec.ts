import type { APIRequestContext, BrowserContext } from '@playwright/test'
import { admin, api, contestRows, expect, reader, test, webv3 } from './logging-fixtures'

/** The Joined list's page size, so an API page maps to the Joined page with the same number. */
const pageSize = 25

test.beforeEach(() => {
  test.skip(!webv3 || !api, 'Set WEBV3_BASE_URL and TADOKU_API_URL')
})

interface Registration {
  contest: {
    id: string
    title: string
    official: boolean
    owner_user_display_name?: string
    allowed_activities: { name: string }[]
    allowed_languages: { name: string }[] | null
  }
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
 * Gives Dev Reader a registration in a round of this journey's own, reused across runs. It started last year, so it is
 * never the latest official round other journeys read, and its registration stays open until next year.
 */
async function ensureJoined(readerContext: BrowserContext, adminContext: BrowserContext, { title, official, languages }: {
  title: string
  official: boolean
  languages: string[]
}) {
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
      official,
      language_code_allow_list: languages,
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
  const { page: number, contest } = await ensureJoined(readerContext, adminContext, { title: 'Webv3 joined official check', official: true, languages: [] })
  expect(contest.official).toBe(true)

  const page = await readerContext.newPage()
  await page.goto(`/contests/joined/${number}`)
  const row = contestRows(page).filter({ has: page.getByRole('heading', { name: contest.title, exact: true }) })
  await expect(row.getByText(contest.allowed_activities.map(activity => activity.name).join(', '), { exact: true })).toBeVisible()
  await row.screenshot({ path: testInfo.outputPath('joined-official-row.png') })
})

/** A contest an administrator organizes that is not an official round, open to Japanese and Korean. */
const restricted = { title: 'Webv3 joined languages check', official: false, languages: ['jpn', 'kor'] }

test('the Joined list names the languages a contest is restricted to', async ({ readerContext, adminContext }, testInfo) => {
  test.skip(!reader.email || !reader.password || !admin.email || !admin.password, 'Set E2E_READER_EMAIL, E2E_READER_PASSWORD, E2E_SECOND_EMAIL and E2E_SECOND_PASSWORD')
  const { page: number, contest } = await ensureJoined(readerContext, adminContext, restricted)
  const languages = (contest.allowed_languages ?? []).map(language => language.name).join(', ')
  expect(languages, 'the registration names no languages').not.toBe('')

  const page = await readerContext.newPage()
  await page.goto(`/contests/joined/${number}`)
  const row = contestRows(page).filter({ has: page.getByRole('heading', { name: contest.title, exact: true }) })
  await expect(row.getByText(languages, { exact: true })).toBeVisible()
  await row.screenshot({ path: testInfo.outputPath('joined-languages-row.png') })
})

test('an administrator choosing contests for a learner’s log sees who organizes them', async ({ readerContext, adminContext }, testInfo) => {
  test.skip(!reader.email || !reader.password || !admin.email || !admin.password, 'Set E2E_READER_EMAIL, E2E_READER_PASSWORD, E2E_SECOND_EMAIL and E2E_SECOND_PASSWORD')
  const { contest } = await ensureJoined(readerContext, adminContext, restricted)
  const organizer = contest.owner_user_display_name
  expect(organizer, 'the learner’s registration names no organizer').toBeTruthy()
  const created = await readerContext.request.post(`${api}/immersion/logs`, {
    data: { language_code: 'jpn', activity_id: 1, unit_key: 'pages', amount: 3, description: `admin-organizer-${Date.now()}`, tags: [] },
  })
  expect(created.ok(), `log creation answered ${created.status()}`).toBeTruthy()
  const { id } = await created.json() as { id: string }

  const page = await adminContext.newPage()
  await page.goto(`/logs/${id}/contests`)
  const choice = page.getByRole('checkbox', { name: contest.title, exact: true })
  await expect(choice).toHaveAccessibleDescription(`Organized by ${organizer}`)
  await page.screenshot({ path: testInfo.outputPath('admin-contests-organizer.png'), fullPage: true })
})
