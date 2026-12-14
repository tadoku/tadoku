// Reads the CSV api.js writes into paired samples per endpoint class: A/A pairs from each round's two baseline
// segments, A/B pairs from their geometric mean against the candidate segment, so drift within a round cancels. A class's
// value for a segment is the geometric mean of its routes' values, so routes of different cost weigh alike.
export const quantile = (values, q) => {
  if (!values.length) return NaN
  const sorted = [...values].sort((x, y) => x - y)
  const at = (sorted.length - 1) * q
  const low = Math.floor(at)
  return sorted[low] + (sorted[Math.min(low + 1, sorted.length - 1)] - sorted[low]) * (at - low)
}
const tagsOf = text => Object.fromEntries(text.split('&').filter(Boolean).map(pair => pair.split('=')))

export function readSamples(csv) {
  const lines = csv.split('\n')
  const header = lines[0].split(',')
  const column = name => header.indexOf(name)
  const [metric, value, status, extra] = ['metric_name', 'metric_value', 'status', 'extra_tags'].map(column)
  const requests = new Map()
  const probes = []
  for (const line of lines.slice(1)) {
    if (!line) continue
    const fields = line.split(',')
    const tags = tagsOf(fields[extra])
    if (fields[metric] === 'lab_probe') {
      probes.push({ segment: tags.segment, side: tags.probe_side, counter: tags.counter, value: Number(fields[value]) })
      continue
    }
    if (fields[metric] !== 'http_req_duration' || tags.class === 'probe') continue
    const key = `${tags.segment}|${tags.class}|${tags.route}`
    if (!requests.has(key)) {
      requests.set(key, { segment: tags.segment, side: tags.side, class: tags.class, route: tags.route, ms: [], errors: 0 })
    }
    const entry = requests.get(key)
    entry.ms.push(Number(fields[value]))
    if (!/^[23]/.test(fields[status])) entry.errors++
  }
  return { segments: [...requests.values()], probes }
}

// statistic is 'p95' or 'median' of each route's request durations in a segment.
export function pairClasses({ segments }, statistic = 'median') {
  const pick = ms => quantile(ms, statistic === 'p95' ? 0.95 : 0.5)
  const byClass = {}
  for (const s of segments) {
    const round = s.segment.match(/^r(\d+)-(\d)([ab])$/)
    if (!round) continue
    const entry = (byClass[s.class] ??= { rounds: {}, ms: { a: [], b: [] }, errors: { a: 0, b: 0 } })
    ;((entry.rounds[round[1]] ??= {})[round[2]] ??= []).push(Math.log(pick(s.ms)))
    entry.ms[s.side].push(...s.ms)
    entry.errors[s.side] += s.errors
  }
  return Object.fromEntries(Object.entries(byClass).map(([name, entry]) => {
    const routes = Math.max(...Object.values(entry.rounds).flatMap(r => Object.values(r).map(v => v.length)))
    const value = logs => logs?.length === routes ? Math.exp(logs.reduce((x, y) => x + y, 0) / logs.length) : NaN
    const rounds = Object.values(entry.rounds).map(r => [0, 1, 2].map(i => value(r[i])))
      .filter(r => r.every(Number.isFinite))
    return [name, {
      aa: { baseline: rounds.map(r => r[0]), candidate: rounds.map(r => r[2]) },
      ab: { baseline: rounds.map(r => Math.sqrt(r[0] * r[2])), candidate: rounds.map(r => r[1]) },
      p95: { baseline: quantile(entry.ms.a, 0.95), candidate: quantile(entry.ms.b, 0.95) },
      requests: entry.ms.a.length + entry.ms.b.length,
      errorRate: { baseline: entry.errors.a / entry.ms.a.length, candidate: entry.errors.b / entry.ms.b.length },
    }]
  }))
}

// Per request cost of each side over its own segments, from the process counters probed at segment boundaries.
export function costPerRequest({ segments, probes }) {
  const at = new Map(probes.map(p => [`${p.segment}|${p.side}|${p.counter}`, p.value]))
  const order = [...new Set(probes.map(p => p.segment))]
  const served = {}
  for (const s of segments) served[s.segment] = (served[s.segment] ?? 0) + s.ms.length
  const totals = {}
  order.forEach((segment, i) => {
    const round = segment.match(/^r(\d+)-(\d)([ab])$/)
    const next = order[i + 1]
    if (!round || !next) return
    const side = round[3]
    const entry = (totals[side] ??= { requests: 0, perSegment: {} })
    entry.requests += served[segment] ?? 0
    for (const counter of ['process_cpu_seconds_total', 'go_memstats_mallocs_total', 'go_memstats_alloc_bytes_total']) {
      const delta = at.get(`${next}|${side}|${counter}`) - at.get(`${segment}|${side}|${counter}`)
      ;(entry.perSegment[counter] ??= []).push({ round: round[1], slot: round[2], perRequest: delta / (served[segment] ?? NaN) })
      entry[counter] = (entry[counter] ?? 0) + delta
    }
  })
  return totals
}
