// k6 script for the capacity suite (A3, B5), run inside the perf lab pod against one API at production limits.
// A3: ramps of the A2 mix at rising arrival rates; tools/perf/suites/capacity.mjs finds the last step within budget.
// B5: 1 to 16 writers creating contest logs in one tenant as fast as they can, while the lock sampler beside k6
// records how many of them wait on the leaderboard versions' advisory lock.
import http from 'k6/http'
import { Gauge } from 'k6/metrics'
import { classes, uuid } from './classes.js'

const config = JSON.parse(open(__ENV.LAB_CONFIG))
const tokens = JSON.parse(open(__ENV.LAB_TOKENS))
const probe = new Gauge('lab_probe')
const target = config.target

const scenarios = {}
let start = 0
// Adds one step: its scenarios all start together, after a probe of the API's CPU counter. A step's requests stop
// within the gap, so no step's load spills into the next.
const step = (name, tags, entries) => {
  scenarios[`${name}_probe`] = {
    executor: 'shared-iterations', exec: 'probeApi', iterations: 1, vus: 1, startTime: `${start}s`, tags,
  }
  for (const [suffix, scenario, extra] of entries) {
    scenarios[`${name}_${suffix}`] = {
      ...scenario, startTime: `${start}s`, duration: `${config.stepSeconds}s`,
      gracefulStop: `${config.gapSeconds}s`, tags: { ...tags, ...extra },
    }
  }
  start += config.stepSeconds + config.gapSeconds
}

const share = Object.values(config.mix).reduce((x, y) => x + y, 0)
for (let ramp = 0; ramp < config.ramps; ramp++) {
  for (const rate of config.rampRates) {
    step(`a3_${ramp}_${rate}`, { phase: 'a3', ramp: `${ramp}`, step: `${rate}` },
      Object.entries(config.mix).map(([name, weight]) => [name, {
        executor: 'constant-arrival-rate', exec: 'request', env: { CLASS: name },
        rate: Math.max(1, Math.round(rate * weight / share * 100)), timeUnit: '100s',
        preAllocatedVUs: Math.ceil(rate * weight / share) + 1, maxVUs: config.vus,
      }, { class: name }]))
  }
  start += config.cooldownSeconds
}
for (let rep = 0; rep < config.writerReps; rep++) {
  for (const writers of config.writers) {
    step(`b5_${rep}_${writers}`, { phase: 'b5', rep: `${rep}`, step: `${writers}`, class: 'write' },
      // One scenario per writer, each with its own learner: VU numbers from the shared pool would collide.
      Array.from({ length: writers }, (_, i) => [`w${i}`, {
        executor: 'constant-vus', exec: 'contestWrite', vus: 1, env: { WRITER: `${i}` },
      }]))
  }
}
step('end', { phase: 'end' }, [])

export const options = {
  scenarios,
  discardResponseBodies: true,
  systemTags: ['status', 'scenario', 'error_code'],
  summaryTrendStats: ['med', 'p(95)', 'count'],
}

export function request() {
  classes[__ENV.CLASS](target.api)
}

// Each writer is its own learner, registered to contests 1 and 2, so every create raises two contests', the yearly and
// the global board's versions (contest 2 is official), as a log during contests does.
export function contestWrite() {
  const user = tokens.users[Number(__ENV.WRITER)]
  const index = Number(user.number)
  const body = JSON.stringify({
    language_code: 'jpn', activity_id: 1, amount: 10, unit_key: 'pages', tags: [],
    registration_ids: [uuid(`registration-1-${index}`), uuid(`registration-2-${index}`)],
  })
  http.post(`${target.api}/immersion/logs`, body, {
    headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
    tags: { name: 'write', route: 'contest log' },
  })
}

export function probeApi() {
  const body = http.get(`${target.metrics}/metrics`, { responseType: 'text', tags: { name: 'probe' } }).body
  const match = body.match(/^process_cpu_seconds_total ([0-9.e+-]+)$/m)
  if (match) probe.add(Number(match[1]), { counter: 'process_cpu_seconds_total' })
  probe.add(Date.now() / 1000, { counter: 'time' })
}
