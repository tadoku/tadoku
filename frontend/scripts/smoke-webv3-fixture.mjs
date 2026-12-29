// The synthetic, GET-only Tadoku API that scripts/smoke-webv3-image.mjs runs the image against.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'

export const contest = {
  id: '11111111-1111-4111-8111-111111111111', title: 'Container fixture contest',
  contest_start: '2020-01-01', contest_end: '2099-12-31', registration_end: '2099-12-31',
  private: false, official: true,
  allowed_languages: process.env.WEBV3_LANGUAGE_FIXTURE === 'array' ? [{ code: 'jpn', name: 'Japanese' }] : null,
  language_code_allow_list: process.env.WEBV3_LANGUAGE_FIXTURE === 'array' ? ['jpn'] : null,
  allowed_activities: [], activity_type_id_allow_list: [],
}
export const learner = { id: '01000000-0000-0000-0000-000000000000', display_name: 'Fixture learner', created_at: '2024-03-01T08:00:00Z' }
// The learner's profile year: one Japanese reading day in whichever year is requested.
function profileYear(kind, year) {
  const score = 12.5
  switch (kind) {
    case 'activity': return { total_updates: 3, scores: [{ date: `${year}-01-02`, score }] }
    case 'scores': return { overall_score: score, scores: [{ language_code: 'jpn', language_name: 'Japanese', score }] }
    case 'activity-split': return { activities: [{ activity_id: 1, activity_name: 'Reading', score }] }
    case 'contest-registrations': return {
      registrations: [{ id: '22222222-2222-4222-8222-222222222222', contest_id: contest.id, user_id: learner.id,
        user_display_name: learner.display_name, languages: [], contest }],
      total_size: 1, next_page_token: '',
    }
  }
}
// The learner's logs, newest first: 51 fill two pages of 50; the third is tagged NSFW, which hides its description.
const learnerLogs = Array.from({ length: 51 }, (_, index) => ({
  id: `33333333-3333-4333-8333-${String(index).padStart(12, '0')}`, user_id: learner.id,
  user_display_name: learner.display_name, description: `Fixture reading ${51 - index}`,
  language: { code: 'jpn', name: 'Japanese' }, activity: { id: 1, name: 'Reading' }, unit_name: 'Page',
  tags: index === 2 ? ['nsfw'] : [], amount: 4, modifier: 1, score: 4,
  created_at: new Date(Date.parse('2024-03-01T08:00:00Z') + (51 - index) * 3_600_000).toISOString(), deleted: false,
}))
Object.assign(learnerLogs[0], { tags: ['manga'], amount: 20 })
Object.assign(learnerLogs[1], {
  language: { code: 'eng', name: 'English' }, unit_name: 'Character', amount: 600_000, modifier: 1 / 1200, score: 500,
})
// Twelve published posts, newest first, so the blog has two pages; the CMS page holds markup DOMPurify must remove.
const posts = Array.from({ length: 12 }, (_, index) => ({
  id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`, slug: `fixture-post-${12 - index}`,
  title: `Fixture post ${12 - index}`, content: `## Fixture\n\nPost **${12 - index}** from the container fixture.`,
  published_at: `2026-01-${String(24 - index).padStart(2, '0')}T08:00:00Z`,
}))
const cmsPage = {
  id: '00000000-0000-4000-8000-000000000401', slug: 'dev-welcome', title: 'Fixture welcome',
  html: '<p>Fixture page body.</p><img src="data:," alt="" onerror="window.__xss=1"><script>window.__xss=2</script>',
}
const announcement = {
  id: '00000000-0000-4000-8000-000000000501', namespace: 'tadoku', title: 'Fixture notice',
  content: 'The **container fixture** announcement.', style: 'info', href: '/pages/dev-welcome',
  starts_at: '2020-01-01T00:00:00Z', ends_at: '2099-12-31T00:00:00Z',
}
export const writes = []
/**
 * `delayMs` holds every answer whose path starts with `delayPath` that long, so a check can keep a page request open or
 * slow one read; `status` answers every read with that status instead of data. `requestIds` collects each read's
 * `X-Request-Id`.
 */
export const fixtureOptions = { delayMs: 0, delayPath: '/', status: 0, languageFixture: process.env.WEBV3_LANGUAGE_FIXTURE || 'null' }
export const requestIds = []
function currentContest() {
  const isArray = fixtureOptions.languageFixture === 'array'
  return {
    ...contest,
    allowed_languages: isArray ? [{ code: 'jpn', name: 'Japanese' }] : null,
    language_code_allow_list: isArray ? ['jpn'] : null,
  }
}
export const fixture = createServer((request, response) => {
  requestIds.push(request.headers['x-request-id'])
  const delay = request.url.startsWith(fixtureOptions.delayPath) ? fixtureOptions.delayMs : 0
  setTimeout(() => answer(request, response), delay)
})
function answer(request, response) {
  if (fixtureOptions.status) {
    response.writeHead(fixtureOptions.status).end()
    return
  }
  if (request.method !== 'GET') {
    writes.push(`${request.method} ${request.url}`)
    response.writeHead(405).end()
    return
  }
  const url = new URL(request.url, 'http://fixture')
  const path = url.pathname
  let data
  if (path.endsWith('/latest-official') || path === `/immersion/contests/${contest.id}`) data = currentContest()
  else if (path === `/immersion/users/${learner.id}/summary`) {
    const year = url.searchParams.get('year')
    const date = `${year ?? 2026}-01-02`
    const score = 12.5
    data = {
      score, log_count: 3, active_days: 1, best_day: { date, score },
      days: year ? [{ date, score }] : [],
      months: year ? [] : [{ date: '2026-01-01', score, activity_id: 1 }],
      years: year ? [] : [{ date: '2026-01-01', score, activity_id: 1 }],
      activities: [{ id: 1, name: 'Reading', score }],
      languages: [{ code: 'jpn', name: 'Japanese', score }], tags: [],
    }
  }
  else if (path.endsWith('/summary')) data = { participant_count: 1, language_count: 1, total_score: 13319.6455 }
  // Imported accounts keep their source IDs without a UUID version check, so standings can hold a version-0 user ID.
  else if (path.endsWith('/leaderboard') || /^\/immersion\/leaderboard\/(global|yearly\/\d+)$/.test(path)) data = {
    // One participant: later pages are empty. The all-time score differs, so a page that reads another board shows it.
    entries: Number(url.searchParams.get('page') ?? 0) > 0 ? [] : [{ rank: 1, user_id: '01000000-0000-0000-0000-000000000000', user_display_name: 'Fixture learner', score: path.endsWith('/global') ? 20451.25 : 13319.6455, is_tie: false }],
    total_size: 1, next_page_token: '',
  }
  // The fixture contest is official, so community lists are empty.
  else if (path === `/content/pages/tadoku/${cmsPage.slug}`) data = cmsPage
  else if (path === '/content/announcements/tadoku/active') data = { announcements: [announcement] }
  else if (path === '/content/posts/tadoku') {
    const size = Number(url.searchParams.get('page_size') ?? 10)
    const page = Number(url.searchParams.get('page') ?? 0)
    data = { posts: posts.slice(page * size, (page + 1) * size), total_size: posts.length, next_page_token: '' }
  }
  else if (path.startsWith('/content/posts/tadoku/')) data = posts.find(post => path.endsWith(`/${post.slug}`))
  else if (path === '/immersion/contests') data = url.searchParams.get('official') === 'false'
    ? { contests: [], total_size: 0, next_page_token: '' }
    : { contests: [currentContest()], total_size: 1, next_page_token: '' }
  else if (path === `/immersion/users/${learner.id}/profile`) data = learner
  else if (path === `/immersion/users/${learner.id}/logs`) {
    const size = Number(url.searchParams.get('page_size') ?? 50)
    const start = Number(url.searchParams.get('page') ?? 0) * size
    data = { logs: learnerLogs.slice(start, start + size), total_size: learnerLogs.length, next_page_token: '' }
  }
  else if (path.startsWith('/immersion/logs/')) data = learnerLogs.find(log => path === `/immersion/logs/${log.id}`)
  // The contest's updates are the learner's logs, two pages of 50; the learner is its only participant.
  else if (path === `/immersion/contests/${contest.id}/logs`) {
    const size = Number(url.searchParams.get('page_size') ?? 50)
    const start = Number(url.searchParams.get('page') ?? 0) * size
    const logs = [learner.id, null].includes(url.searchParams.get('user_id')) ? learnerLogs : []
    data = { logs: logs.slice(start, start + size), total_size: logs.length, next_page_token: '' }
  }
  else if (path === `/immersion/contests/${contest.id}/profile/${learner.id}/scores`) data = {
    overall_score: 13319.6455, scores: [{ language_code: 'jpn', language_name: 'Japanese', score: 13319.6455 }],
    registration: { id: '22222222-2222-4222-8222-222222222222', contest_id: contest.id, user_id: learner.id,
      user_display_name: learner.display_name, languages: [{ code: 'jpn', name: 'Japanese' }], contest },
  }
  else if (path === `/immersion/contests/${contest.id}/profile/${learner.id}/summary`) data = {
    score: 13319.6455, log_count: learnerLogs.length, active_days: 1, best_day: { date: '2024-03-03', score: 13319.6455 },
    days: [{ date: '2024-03-03', activity_id: 1, score: 13319.6455 }],
    languages: [{ code: 'jpn', name: 'Japanese', score: 13319.6455 }],
    activities: [{ id: 1, name: 'Reading', score: 13319.6455 }],
    tags: [],
  }
  else {
    const match = path.match(new RegExp(`^/immersion/users/${learner.id}/([a-z-]+)/(\\d{4})$`))
    if (match) data = profileYear(match[1], match[2])
  }
  if (!data) { response.writeHead(404).end(); return }
  response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(data))
}
await new Promise(resolve => fixture.listen(0, '0.0.0.0', resolve))
export const apiPort = fixture.address().port

export async function checkLogRates(base) {
  for (const [log, expected] of [
    [learnerLogs[0], '20 pages × 0.2 modifier'],
    [learnerLogs[1], '600,000 characters × 0.0008333 modifier'],
  ]) {
    const response = await fetch(`${base}/logs/${log.id}`, { signal: AbortSignal.timeout(15_000) })
    assert.equal(response.status, 200)
    assert.equal((await response.text()).match(/[\d,]+ \w+ × [\d.]+ modifier/)?.[0], expected)
  }
}

/**
 * The gateway reuses a connection idle for up to 3 seconds. A request it sends into a stalled server is answered once
 * the server runs again: Node's default keep-alive timeout closed the connection unread instead, a 503.
 */
export async function checkStall(base, container) {
  const idle = connect(Number(new URL(base).port), '127.0.0.1')
  // Keep failures between requests and while paused as values until we can check the answer.
  const failure = new Promise(resolve => {
    idle.once('error', error => resolve(error.message))
    idle.once('close', () => resolve('a closed connection'))
    idle.setTimeout(15_000, () => resolve('the health request timed out'))
  })
  const answer = () => {
    const status = new Promise(resolve => idle.once('data', data => resolve(String(data).split('\r\n')[0])))
    idle.write('GET /healthz HTTP/1.1\r\nHost: next.tadoku.app\r\n\r\n')
    return Promise.race([status, failure])
  }
  try {
    assert.match(await answer(), /^HTTP\/1\.1 200/)
    await sleep(1_000)
    assert(idle.readable && idle.writable, 'The idle connection closed before the stall')
    execFileSync('docker', ['pause', container])
    let stalled
    try {
      stalled = answer()
      await Promise.race([sleep(7_000, undefined, { ref: false }), failure])
    } finally {
      execFileSync('docker', ['unpause', container])
    }
    assert.match(await stalled, /^HTTP\/1\.1 200/)
  } finally {
    idle.destroy()
  }
}

/** Proves both null and array language allow-list shapes render without running the whole container smoke twice. */
export async function checkLanguageShapes(base) {
  const fetchText = async (path, headers) => {
    const response = await fetch(`${base}${path}`, { headers, signal: AbortSignal.timeout(15_000) })
    assert.equal(response.status, 200, `Unexpected status ${response.status} for ${path}`)
    return response.text()
  }
  const languagesRow = value => new RegExp(`<dt\\b[^>]*>Languages</dt>\\s*<dd\\b[^>]*>${value}</dd>`)
  const prevFixture = fixtureOptions.languageFixture
  try {
    fixtureOptions.languageFixture = 'null'
    const nullHeaders = { Host: 'null-check.tadoku.app' }
    const nullBoard = await fetchText(`/contests/${contest.id}/leaderboard/1`, nullHeaders)
    assert.match(nullBoard, languagesRow('No restrictions'), 'Null language allow-list did not render as unrestricted')
    const nullList = await fetchText('/contests/official', nullHeaders)
    assert(nullList.includes(contest.title), 'Official contest list did not render null language allow-list contest')
    fixtureOptions.languageFixture = 'array'
    const arrayHeaders = { Host: 'array-check.tadoku.app' }
    const arrayBoard = await fetchText(`/contests/${contest.id}/leaderboard/1`, arrayHeaders)
    assert.match(arrayBoard, languagesRow('Japanese'), 'Array language allow-list did not render Japanese')
    const arrayList = await fetchText('/contests/official', arrayHeaders)
    assert(arrayList.includes(contest.title), 'Official contest list did not render array language allow-list contest')
  } finally {
    fixtureOptions.languageFixture = prevFixture
  }
}

export async function checkOutage(base, container) {
  const newLog = await fetch(`${base}/logs/new`)
  assert.equal(newLog.status, 200)
  assert((await newLog.text()).includes('Sign in to log activity'), 'Anonymous native logging prompt missing')
  await new Promise(resolve => fixture.close(resolve))
  const health = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(2_000) })
  assert.equal(health.status, 200, 'API outage broke health')
  assert.equal(await health.text(), 'ok\n')
  // Without the API, a contest page's main read fails: 503, the error page, one record per failed read and one for the page.
  const apiOutage = await fetch(`${base}/contests/${contest.id}/leaderboard/1`, { headers: { 'X-Request-ID': 'smoke-outage' } })
  assert.equal(apiOutage.status, 503, 'An API outage did not answer 503')
  assert((await apiOutage.text()).includes('This page couldn’t load'), 'An API outage did not render the error page')
  const records = execFileSync('docker', ['logs', container], { encoding: 'utf8' }).split('\n').filter(line => line.includes('"correlation_id":"smoke-outage"')).map(line => JSON.parse(line))
  const failedReads = records.filter(record => record.event === 'upstream_failure').map(record => record.operation)
  assert(failedReads.length > 0, 'An API outage logged no failed read')
  assert.equal(new Set(failedReads).size, failedReads.length, 'An API outage logged a failed read twice')
  assert.deepEqual(records.filter(record => record.event === 'ssr_error').map(record => record.status), [503], 'An API outage did not log exactly one page failure')
  // A logout the API cannot confirm renders its error page in the app shell.
  const logout = await fetch(`${base}/logout`, { method: 'POST', redirect: 'manual',
    headers: { Origin: base.replace('http:', 'https:'), Cookie: 'tadoku_session=fixture', Accept: 'text/html' } })
  const logoutHtml = await logout.text()
  assert.equal(logout.status, 503)
  assert(logoutHtml.includes('Log out is unavailable') && logoutHtml.includes('Skip to content'), 'Failed logout lost the app shell')
}
