// k6 script for the api suite (A2, E3), run inside the perf lab pod. Each round loads the baseline (a), the
// candidate (b), then the baseline again, every endpoint class at once at a fixed arrival rate, and probes both
// APIs' process counters at each segment boundary. tools/perf/suites/api.mjs reads the CSV it writes.
import http from 'k6/http'
import { Gauge } from 'k6/metrics'
import { classes } from './classes.js'

const config = JSON.parse(open(__ENV.LAB_CONFIG))
const targets = { a: config.targets.a, b: config.targets.b }
const order = ['a', 'b', 'a']
const probe = new Gauge('lab_probe')

const scenarios = {}
const segments = []
let start = 0
const add = (segment, side, duration) => {
  segments.push({ segment, side, start })
  for (const [name, rate] of duration ? Object.entries(config.rates) : []) {
    scenarios[`${segment}_${name}`] = {
      executor: 'constant-arrival-rate',
      exec: 'request',
      rate: Math.round(rate * 100),
      timeUnit: '100s',
      duration: `${duration}s`,
      startTime: `${start}s`,
      preAllocatedVUs: Math.ceil(rate) + 1,
      maxVUs: config.vus,
      gracefulStop: `${config.gapSeconds}s`,
      env: { CLASS: name, SIDE: side },
      tags: { segment, side, class: name },
    }
  }
  scenarios[`${segment}_probe`] = {
    executor: 'shared-iterations',
    exec: 'probeAll',
    iterations: 1,
    vus: 1,
    startTime: `${start}s`,
    tags: { segment, side, class: 'probe' },
  }
  start += duration + config.gapSeconds
}
add('warmup-a', 'a', config.warmupSeconds)
add('warmup-b', 'b', config.warmupSeconds)
for (let round = 0; round < config.rounds; round++) {
  order.forEach((side, i) => add(`r${String(round).padStart(2, '0')}-${i}${side}`, side, config.segmentSeconds))
}
// The last probe closes the last segment.
add('end', 'a', 0)

export const options = {
  scenarios,
  discardResponseBodies: true,
  systemTags: ['status', 'scenario', 'error_code'],
  summaryTrendStats: ['med', 'p(95)', 'count'],
}

export function request() {
  classes[__ENV.CLASS](targets[__ENV.SIDE].api)
}

const counters = ['process_cpu_seconds_total', 'go_memstats_mallocs_total', 'go_memstats_alloc_bytes_total']
export function probeAll() {
  for (const side of ['a', 'b']) {
    const body = http.get(`${targets[side].metrics}/metrics`, { responseType: 'text', tags: { name: 'probe' } }).body
    for (const name of counters) {
      const match = body.match(new RegExp(`^${name} ([0-9.e+-]+)$`, 'm'))
      if (match) probe.add(Number(match[1]), { probe_side: side, counter: name })
    }
  }
}
