// k6 script for the board suite (C1–C4), run inside the perf lab pod by one VU, one request at a time. Each round
// reads every board view on four paths: a cache hit, a cache rebuild (a log write bumps the board first), a filtered
// read and the PostgreSQL-only path (an API whose Valkey is unreachable). Valkey sits behind toxiproxy, which adds
// each round trip in config.valkeyRttsMs in turn. tools/perf/suites/board.mjs reads the CSV it writes.
import http from 'k6/http'
import { Counter } from 'k6/metrics'
import { uuid } from './classes.js'

const config = JSON.parse(open(__ENV.LAB_CONFIG))
const tokens = JSON.parse(open(__ENV.LAB_TOKENS))
const outcomes = new Counter('lab_board_outcome')
const commands = new Counter('lab_board_valkey_commands')

const contest = uuid('contest-1')
const writer = tokens.users[0]
const guest = { Authorization: `Bearer ${tokens.guest}` }

// Each view names a board and the write that bumps its version.
const views = {
  'small contest page 1': `/immersion/contests/${uuid('contest-5')}/leaderboard?page=0&page_size=25`,
  'contest page 1': `/immersion/contests/${contest}/leaderboard?page=0&page_size=25`,
  'contest deep page': `/immersion/contests/${contest}/leaderboard?page=20&page_size=25`,
  'contest member': `/immersion/contests/${contest}/leaderboard/${writer.id}`,
  'global page 1': '/immersion/leaderboard/global?page=0&page_size=25',
  'global deep page': '/immersion/leaderboard/global?page=700&page_size=25',
}
const filtered = path => `${path}${path.includes('?') ? '&' : '?'}language_code=jpn`
const paths = ['hit', 'rebuild', 'filtered', 'pg-only']
// A member's entry has no language filter.
const unfiltered = new Set(['contest member'])
const failed = response => response.status < 200 || response.status >= 300

export const options = {
  scenarios: {
    board: { executor: 'shared-iterations', vus: 1, iterations: 1, maxDuration: `${config.maxMinutes}m` },
  },
  discardResponseBodies: true,
  systemTags: ['status', 'error_code'],
  summaryTrendStats: ['med', 'p(95)', 'count'],
}

function proxy(method, path, body) {
  const response = http.request(method, `${config.toxiproxy}${path}`, body && JSON.stringify(body),
    { headers: { 'Content-Type': 'application/json' }, tags: { name: 'setup' } })
  if (failed(response) && response.status !== 404) throw new Error(`toxiproxy ${path}: ${response.status}`)
}

// Sets the round trip toxiproxy adds between the cached API and Valkey, split across the two directions in whole
// milliseconds, the only unit toxiproxy takes.
function setRtt(ms) {
  const latency = { upstream: Math.floor(ms / 2), downstream: ms - Math.floor(ms / 2) }
  for (const stream of ['upstream', 'downstream']) {
    const toxic = { name: `rtt-${stream}`, type: 'latency', stream, attributes: { latency: latency[stream] } }
    proxy('DELETE', `/proxies/valkey/toxics/rtt-${stream}`)
    proxy('POST', '/proxies/valkey/toxics', toxic)
  }
}

// Contests 1 and 5 carry the contest views; contest 2 is official, so the log also bumps the yearly and global
// boards.
function bump() {
  const body = JSON.stringify({
    language_code: 'jpn', activity_id: 1, amount: 10, unit_key: 'pages', tags: [],
    registration_ids: [uuid('registration-1-2'), uuid('registration-2-2'), uuid('registration-5-2')],
  })
  const response = http.post(`${config.targets.cache}/immersion/logs`, body, {
    headers: { Authorization: `Bearer ${writer.token}`, 'Content-Type': 'application/json' },
    tags: { name: 'bump' },
  })
  if (failed(response)) throw new Error(`bump failed: ${response.status}`)
}

const counter = (text, name, label) => {
  let total = 0
  for (const line of text.split('\n')) {
    if (line.startsWith(`${name}{`) && (!label || line.includes(label))) total += Number(line.split(' ').pop())
  }
  return total
}
const scrape = base => http.get(`${base}/metrics`, { responseType: 'text', tags: { name: 'probe' } }).body

function read(path, view, round, rtt) {
  const base = path === 'pg-only' ? config.targets.nocache : config.targets.cache
  const metrics = path === 'pg-only' ? config.metrics.nocache : config.metrics.cache
  const url = base + (path === 'filtered' ? filtered(views[view]) : views[view])
  if (path === 'rebuild') bump()
  if (path === 'hit') http.get(url, { headers: guest, tags: { name: 'prime' } })

  const before = scrape(metrics)
  const tags = { view, path, rtt: `${rtt}` }
  const response = http.get(url, { headers: guest, tags: { name: 'read', round: `${round}`, ...tags } })
  const after = scrape(metrics)
  if (failed(response)) throw new Error(`${view} ${path}: ${response.status}`)
  for (const outcome of ['hit', 'rebuild', 'filtered', 'fallback']) {
    const delta = counter(after, 'tadoku_api_leaderboard_reads_total', `outcome="${outcome}"`) -
      counter(before, 'tadoku_api_leaderboard_reads_total', `outcome="${outcome}"`)
    if (delta) outcomes.add(delta, { ...tags, outcome })
  }
  commands.add(counter(after, 'tadoku_api_valkey_command_duration_seconds_count') -
    counter(before, 'tadoku_api_valkey_command_duration_seconds_count'), tags)
}

export default function () {
  for (const rtt of config.valkeyRttsMs) {
    setRtt(rtt)
    for (let round = 0; round < config.rounds; round++) {
      // Rotate the path order every round so drift and warm caches fall on every path alike.
      const order = paths.map((_, i) => paths[(i + round) % paths.length])
      for (const view of Object.keys(views)) {
        for (const path of order) {
          if (path !== 'filtered' || !unfiltered.has(view)) read(path, view, round, rtt)
        }
      }
    }
  }
}
