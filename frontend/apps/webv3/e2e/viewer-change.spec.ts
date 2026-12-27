import type { BrowserContext, Page } from '@playwright/test'
import { serverFunctionId } from '../server-function-id.mjs'
import { admin, api, createLog, expect, fillDraft, hydrated, joinedContest, logDescription, openForm, reader, signIn, test, webv3 } from './logging-fixtures'

const errorStates = ['This contest could not be loaded', 'Activity unavailable', 'Activity not available to your account']

declare global {
  interface Window { errorStatesSeen: string[]; leaksSeen: string[] }
}

/** Opens a page under a clock the test can advance, so the viewer read can go stale without waiting for it. */
async function open(page: Page, path: string) {
  await page.clock.install()
  await page.goto(path)
  await hydrated(page)
}

/** Records every error state that reaches the page from now on, however briefly it stays. */
const watchErrors = (page: Page) => page.evaluate(states => {
  window.errorStatesSeen = []
  new MutationObserver(() => {
    const text = document.querySelector('main')?.textContent ?? ''
    window.errorStatesSeen.push(...states.filter(state => text.includes(state)))
  }).observe(document.body, { subtree: true, childList: true, characterData: true })
}, errorStates)

/** Coming back to the tab after the viewer read went stale re-reads the viewer, which resets every per-viewer read. */
async function returnToTab(page: Page) {
  await page.clock.fastForward(31_000)
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
}

const accountMenu = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const errorsSeen = (page: Page) => page.evaluate(() => window.errorStatesSeen)

test('signing in from another tab swaps the contest page without an error state', async ({ page, context, loginLearner }) => {
  test.setTimeout(90_000)
  const contest = await (await context.request.get(`${api}/immersion/contests/latest-official`)).json() as { id: string; title: string }

  await open(page, `/contests/${contest.id}/leaderboard`)
  await watchErrors(page)
  await signIn(await context.newPage(), loginLearner)
  await returnToTab(page)

  await expect(accountMenu(page, loginLearner.name)).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('heading', { level: 1, name: contest.title })).toBeVisible({ timeout: 15_000 })
  expect(await errorsSeen(page)).toEqual([])
})

const recentLogIds = [
  serverFunctionId('src/lib/profile.ts', 'getRecentLogs'),
  Buffer.from(JSON.stringify({ file: '/src/lib/profile.ts?tss-serverfn-split', export: 'getRecentLogs_createServerFn_handler' })).toString('base64url'),
]
const recentLogs = (url: URL) => recentLogIds.some(id => url.pathname.endsWith(`/_serverFn/${id}`))

for (const failure of ['request failed', 'unavailable result']) {
  test(`a failed refresh of an empty profile keeps exports available after a first log in another tab: ${failure}`, async ({ learner }) => {
    const page = await learner.context.newPage()
    await open(page, `/profile/${learner.id}/updates/1`)
    await expect(page.getByRole('heading', { name: 'No activity yet' })).toBeVisible()
    const downloads = page.getByRole('link', { name: /^Download (CSV|JSON)$/ })
    await expect(downloads).toHaveCount(0)

    const other = await learner.context.newPage()
    await openForm(other)
    await other.getByLabel('Language', { exact: true }).selectOption('jpn')
    await other.getByLabel('Activity', { exact: true }).selectOption({ label: 'Reading' })
    await fillDraft(other, '5', 'First log')
    await createLog(other)

    await page.route(recentLogs, route => failure === 'request failed'
      ? route.abort('failed')
      : route.fulfill({ json: { result: { ok: false } } }), { times: 1 })
    const refresh = failure === 'request failed'
      ? page.waitForEvent('requestfailed', request => recentLogs(new URL(request.url())))
      : page.waitForResponse(response => recentLogs(new URL(response.url())) && response.ok())
    await returnToTab(page)
    await refresh
    await expect(page.getByRole('link', { name: 'Download CSV' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Download JSON' })).toBeVisible()
  })
}

test('signing in from another tab keeps exports hidden until the log total is known', async ({ page, context, newcomer }) => {
  await open(page, `/profile/${newcomer.id}/updates/1`)
  const downloads = page.getByRole('link', { name: /^Download (CSV|JSON)$/ })
  await expect(downloads).toHaveCount(0)

  // Hold the first total read so even a flash of both links is visible.
  let release = () => {}
  const held = new Promise<void>(resolve => { release = resolve })
  await page.route(recentLogs, async route => {
    await held
    await route.abort('failed')
  })
  await signIn(await context.newPage(), newcomer)
  const read = page.waitForRequest(request => recentLogs(new URL(request.url())))
  await returnToTab(page)
  await read
  await expect(accountMenu(page, newcomer.name)).toBeVisible()
  await expect(downloads).toHaveCount(0)
  release()
  // A failed read must not block a download.
  await expect(downloads).toHaveCount(2)
})

test('switching accounts swaps the registration page without an error state', async ({ page, readerContext, adminCookies }) => {
  test.skip(!webv3 || !api || !reader.email || !admin.email, 'Set development URLs and fixture credentials')
  test.setTimeout(60_000)
  const contest = await (await readerContext.request.get(`${api}/immersion/contests/latest-official`)).json() as { id: string }

  await open(page, `/contests/${contest.id}/registration`)
  await expect(accountMenu(page, reader.name)).toBeVisible()
  await watchErrors(page)
  await readerContext.addCookies(adminCookies)
  await returnToTab(page)

  await expect(accountMenu(page, admin.name)).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15_000 })
  expect(await errorsSeen(page)).toEqual([])
})

test('switching accounts swaps a log page without an error state', async ({ page, readerContext, adminCookies }) => {
  test.skip(!webv3 || !api || !reader.email || !admin.email, 'Set development URLs and fixture credentials')
  test.setTimeout(60_000)
  const saved = await readerContext.request.post(`${api}/immersion/logs`, {
    data: { language_code: 'jpn', activity_id: 1, amount: 1, unit_key: 'pages', tags: [], description: 'Viewer change', registration_ids: [] },
  })
  expect(saved.ok(), `log answered ${saved.status()}`).toBeTruthy()
  const { id } = await saved.json() as { id: string }

  await open(page, `/logs/${id}`)
  await expect(accountMenu(page, reader.name)).toBeVisible()
  await watchErrors(page)
  await readerContext.addCookies(adminCookies)
  await returnToTab(page)

  await expect(accountMenu(page, admin.name)).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('heading', { level: 1, name: 'Log detail' })).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('main').getByText('Viewer change', { exact: true })).toBeVisible()
  expect(await errorsSeen(page)).toEqual([])
})

/**
 * An unlisted contest that only `owner` joined and a log `owner` submitted to it. Its title is theirs alone to see on
 * their contest history, their log and their home page.
 */
async function ownerOnlyContest(adminContext: BrowserContext, owner: BrowserContext, ownerId: string) {
  const contest = await joinedContest(adminContext, owner, { unlisted: true })
  const description = `Viewer cache ${contest.title.slice(-8)}`
  const saved = await owner.request.post(`${api}/immersion/logs`, {
    data: { language_code: 'jpn', activity_id: 1, amount: 1, unit_key: 'pages', tags: [], description, registration_ids: [contest.registrationId] },
  })
  expect(saved.ok(), `log answered ${saved.status()}`).toBeTruthy()
  const { id: logId } = await saved.json() as { id: string }
  return { ...contest, description, logId, statistics: await statisticsShowing(owner, ownerId, contest.id) }
}

/**
 * The owner's statistics page that lists the contest. Contests that start on the same day keep no fixed order in a
 * history, so the page is read from the API.
 */
async function statisticsShowing(owner: BrowserContext, ownerId: string, contestId: string) {
  const year = new Date().getUTCFullYear()
  for (let page = 0; ; page++) {
    const response = await owner.request.get(`${api}/immersion/users/${ownerId}/contest-registrations/${year}?page_size=50&page=${page}`)
    const { registrations } = await response.json() as { registrations: { contest: { id: string } }[] }
    if (!registrations.length) throw new Error(`contest ${contestId} is not in the owner's history`)
    if (registrations.some(({ contest }) => contest.id === contestId)) return `/profile/${ownerId}/statistics?contests=${page + 1}`
  }
}

/** Records every page that shows `marker` while the account menu names `account`, however briefly. */
const watchLeaks = (page: Page, marker: string, account: string) => page.evaluate(([marker, account]) => {
  window.leaksSeen = []
  const check = () => {
    const signedInAs = document.querySelector(`button[aria-label="${account}"]`)
    if (signedInAs && document.querySelector('main')?.textContent?.includes(marker)) window.leaksSeen.push(location.pathname)
  }
  check()
  new MutationObserver(check).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true })
}, [marker, account])

const leaksSeen = (page: Page) => page.evaluate(() => window.leaksSeen)

/**
 * Holds every server function's answer but the viewer read's, which alone names a `displayName`, so the reads a page
 * refetches on its return are still in flight when the viewer read answers.
 */
const holdReadsButViewer = (page: Page) => page.route('**/_serverFn/**', async route => {
  const response = await route.fetch()
  const body = await response.text()
  if (!body.includes('displayName')) await new Promise(resolve => setTimeout(resolve, 3_000))
  await route.fulfill({ response, body })
})

test('each viewer loads their own view of per-viewer pages', async ({ readerContext, adminContext, returningLearner: owner }) => {
  test.skip(!webv3 || !api || !reader.email || !admin.email, 'Set development URLs and fixture credentials')
  test.setTimeout(120_000)
  const contest = await ownerOnlyContest(adminContext, owner.context, owner.id)
  const asOwner = await owner.context.newPage()
  const asReader = await readerContext.newPage()
  const load = async (page: Page, path: string, name: string) => {
    await page.goto(path)
    await hydrated(page)
    await expect(accountMenu(page, name)).toBeVisible()
    return page.getByRole('main')
  }

  let main = await load(asOwner, '/', owner.name)
  await expect(main.getByText(contest.description, { exact: true })).toBeVisible()
  main = await load(asReader, '/', reader.name)
  await expect(main.getByRole('heading', { name: 'Recent activity' })).toBeVisible()
  await expect(main.getByText(contest.description, { exact: true })).toHaveCount(0)

  const board = `/contests/${contest.id}/leaderboard`
  main = await load(asOwner, board, owner.name)
  await expect(main.getByRole('heading', { level: 1, name: contest.title })).toBeVisible()
  await expect(main.getByRole('link', { name: 'Join contest', exact: true })).toHaveCount(0)
  main = await load(asReader, board, reader.name)
  await expect(main.getByRole('link', { name: 'Join contest', exact: true })).toBeVisible()

  const registration = `/contests/${contest.id}/registration`
  main = await load(asOwner, registration, owner.name)
  await expect(main.getByRole('heading', { level: 1, name: 'Update registration' })).toBeVisible()
  main = await load(asReader, registration, reader.name)
  await expect(main.getByRole('heading', { level: 1, name: `Join ${contest.title}` })).toBeVisible()

  const log = `/logs/${contest.logId}`
  main = await load(asOwner, log, owner.name)
  await expect(main.getByRole('link', { name: contest.title, exact: true })).toBeVisible()
  main = await load(asReader, log, reader.name)
  await expect(logDescription(asReader)).toHaveText(contest.description)
  await expect(main.getByText(contest.title)).toHaveCount(0)

  main = await load(asOwner, contest.statistics, owner.name)
  await expect(main.getByRole('link', { name: contest.title, exact: true })).toBeVisible()
  main = await load(asReader, contest.statistics, reader.name)
  await expect(main.getByRole('heading', { level: 2, name: 'Contests', exact: true })).toBeVisible()
  await expect(main.getByText(contest.title)).toHaveCount(0)
})

test('pages read before an account change never show the previous account\'s data', async ({ page, context, adminContext, returningLearner: owner, readerCookies }) => {
  test.skip(!webv3 || !api || !reader.email || !admin.email, 'Set development URLs and fixture credentials')
  test.setTimeout(120_000)
  const contest = await ownerOnlyContest(adminContext, owner.context, owner.id)
  const ownerCookies = await owner.context.cookies()
  await context.addCookies(ownerCookies)
  const main = page.getByRole('main')

  // The owner reads their statistics and their log, moving through the router so both stay cached in this tab.
  await open(page, contest.statistics)
  await expect(main.getByRole('link', { name: contest.title, exact: true })).toBeVisible()
  await main.getByRole('link', { name: 'Activity', exact: true }).click()
  await main.getByRole('link', { name: contest.description }).first().click()
  await expect(page).toHaveURL(new RegExp(`/logs/${contest.logId}$`))
  await expect(main.getByRole('link', { name: contest.title, exact: true })).toBeVisible()

  // Another tab switches to Dev Reader's account.
  await watchLeaks(page, contest.title, reader.name)
  await context.clearCookies({ name: /^tadoku_session/ })
  await context.addCookies(readerCookies)
  await returnToTab(page)
  await expect(accountMenu(page, reader.name)).toBeVisible({ timeout: 15_000 })
  await expect(logDescription(page)).toHaveText(contest.description)

  await page.goBack()
  await expect(page).toHaveURL(/\/updates/)
  await page.goBack()
  await expect(main.getByRole('heading', { level: 2, name: 'Contests', exact: true })).toBeVisible()
  await expect(main.getByText(contest.title)).toHaveCount(0)
  expect(await leaksSeen(page)).toEqual([])

  // Another tab signs out, then signs the owner back in: their own data returns.
  await context.clearCookies({ name: /^tadoku_session/ })
  await returnToTab(page)
  await expect(page.getByRole('link', { name: 'Log in', exact: true }).first()).toBeVisible({ timeout: 15_000 })
  await expect(main.getByText(contest.title)).toHaveCount(0)
  await context.addCookies(ownerCookies)
  await returnToTab(page)
  await expect(accountMenu(page, owner.name)).toBeVisible({ timeout: 15_000 })
  await expect(main.getByRole('link', { name: contest.title, exact: true })).toBeVisible()
  await page.goForward()
  await page.goForward()
  await expect(main.getByRole('link', { name: contest.title, exact: true })).toBeVisible()
  await page.goBack()
  await page.goBack()
  await expect(main.getByRole('link', { name: contest.title, exact: true })).toBeVisible()

  // Another tab switches to Dev Reader again while the statistics this page refetches on return are still loading.
  await holdReadsButViewer(page)
  await context.clearCookies({ name: /^tadoku_session/ })
  await context.addCookies(readerCookies)
  await returnToTab(page)
  await expect(accountMenu(page, reader.name)).toBeVisible({ timeout: 15_000 })
  await expect(main.getByRole('heading', { level: 2, name: 'Contests', exact: true })).toBeVisible({ timeout: 15_000 })
  await expect(main.getByText(contest.title)).toHaveCount(0)
  await page.unrouteAll({ behavior: 'wait' })
  expect(await leaksSeen(page)).toEqual([])
})
