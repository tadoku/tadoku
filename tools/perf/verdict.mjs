// The one verdict rule for every perf measure. Each measure is pass, regress or inconclusive; an inconclusive
// measure is never reported as green. Timed measures take raw paired samples and are judged as queryclimb judges
// them (option E2 of the queryclimb noise-estimator note, docs/docs/develop/query-climb.md).
//
// verdict({ kind: 'timed', aa, ab?, floor, probes?, budget?, finished? })
//   aa, ab: { baseline: number[], candidate: number[], probe?: number[] }, alternating pairs; ab defaults to aa for an
//   A/A run. probe holds one in-run probe per pair, compared with its own pair so drift shared by both cancels.
//   probes: A/A pairs of the same shape taken before each run, used only as a health check.
//   floor: the smallest change that counts, as a fraction; the margin never goes below it.
// verdict({ kind: 'exact', value, baseline?, budget? })  budget: { max?, min?, increase?: { ratio, abs } }
// verdict({ kind: 'field', value, samples, budget })     budget: { max, minSamples? }
// Returns { verdict, reason, ...numbers used }.

// The A/A noise a measure may have, and the per-batch dispersion any series may have, before it is inconclusive.
export const NOISE_CEILING = 0.10
export const SPREAD_CEILING = 0.15
const MARGIN_FLOOR = 0.02
const MIN_PAIRS = 6

export function verdict(measure) {
  switch (measure.kind) {
    case 'timed': return timed(measure)
    case 'exact': return exact(measure)
    case 'field': return field(measure)
    default: throw new Error(`unknown measure kind ${measure.kind}`)
  }
}

// The margin is the larger end of the A/A run's 95% paired interval. A measure regresses when the A/B interval lies
// wholly above 1 + margin, or when its total time, without the pair that most favors each side, is above both the
// baseline's and the interval's top by more than the margin, which catches a candidate slow in a minority of pairs.
function timed({ aa, ab = aa, floor, probes = [], budget, finished = true }) {
  if (!(Number.isFinite(floor) && floor >= 0)) throw new Error(`timed floor must be a fraction, got ${floor}`)
  if (!finished) return { verdict: 'inconclusive', reason: 'run did not finish' }
  const invalid = [aa, ab, ...probes].map(pairsProblem).find(Boolean)
  if (invalid) return { verdict: 'inconclusive', reason: invalid }

  const calibration = interval(aa)
  const judged = ab === aa ? calibration : interval(ab)
  const noise = Math.expm1(Math.max(...[calibration.low, calibration.high].map(bound => Math.abs(Math.log(bound)))))
  const margin = Math.max(floor, MARGIN_FLOOR, noise)
  const value = median(ab.candidate)
  const numbers = {
    value, baselineValue: median(ab.baseline), ratio: judged.ratio, low: judged.low, high: judged.high,
    total: judged.total, noise, margin,
  }

  const spreads = [
    ['A/A pair', spread(logRatios(aa.baseline, aa.candidate))],
    ['A/B pair', spread(logRatios(ab.baseline, ab.candidate))],
    ...probes.map(p => ['probe', spread(logRatios(p.baseline, p.candidate))]),
    ...[aa, ab].filter(pairs => pairs.probe).map(pairs => ['host', spread(hostLogs(pairs))]),
  ]
  const [name, worst] = spreads.reduce((a, b) => (b[1] > a[1] ? b : a))
  if (worst > SPREAD_CEILING) {
    return { verdict: 'inconclusive', reason: `${name} spread ${pct(worst)} over ${pct(SPREAD_CEILING)}`, ...numbers }
  }
  if (noise > NOISE_CEILING) {
    return { verdict: 'inconclusive', reason: `A/A noise ${pct(noise)} over ${pct(NOISE_CEILING)}`, ...numbers }
  }
  if (judged.low > 1 + margin) {
    return { verdict: 'regress', reason: `${pct(judged.ratio - 1)} slower, at least ${pct(judged.low - 1)}, past ${pct(margin)}`,
      ...numbers }
  }
  if (judged.total > Math.max(1, judged.high) * (1 + margin)) {
    return { verdict: 'regress', reason: `total time ${pct(judged.total - 1)} slower: slow in some pairs`, ...numbers }
  }
  if (budget?.max !== undefined && value > budget.max) return { verdict: 'regress', reason: `median over budget ${budget.max}`, ...numbers }
  return { verdict: 'pass', reason: `within ${pct(margin)}`, ...numbers }
}

// The paired median ratio with its exact 95% sign-test interval, and the total-time ratio without the pair that
// most favors each side.
function interval({ baseline, candidate }) {
  const d = logRatios(baseline, candidate)
  const k = medianTailIndex(d.length)
  const differences = baseline.map((b, i) => candidate[i] - b)
  const slowest = differences.indexOf(Math.max(...differences))
  let fastest = differences.indexOf(Math.min(...differences))
  if (fastest === slowest) fastest = (slowest + 1) % differences.length
  const kept = i => i !== slowest && i !== fastest
  const sum = values => values.filter((_, i) => kept(i)).reduce((a, b) => a + b, 0)
  return {
    ratio: Math.exp(median(d)), low: Math.exp(d[k]), high: Math.exp(d[d.length - 1 - k]),
    total: sum(candidate) / sum(baseline),
  }
}

// Each in-run probe against the geometric mean of its own pair, so drift shared by all three cancels.
const hostLogs = ({ baseline, candidate, probe }) => probe.map((p, i) =>
  Math.log(p) - (Math.log(baseline[i]) + Math.log(candidate[i])) / 2)

// A robust standard deviation of logs from their interquartile range, as a fraction: a slow quarter of the series
// shows, one outlier does not.
function spread(logs) {
  const sorted = [...logs].sort((a, b) => a - b)
  return Math.expm1((quantile(sorted, 0.75) - quantile(sorted, 0.25)) / 1.349)
}

function quantile(sorted, p) {
  const h = (sorted.length - 1) * p
  const low = Math.floor(h)
  return low + 1 >= sorted.length ? sorted[low] : sorted[low] + (h - low) * (sorted[low + 1] - sorted[low])
}

function exact({ value, baseline, budget = {} }) {
  if (!Number.isFinite(value)) return { verdict: 'inconclusive', reason: 'no value' }
  if (budget.max !== undefined && value > budget.max) return { verdict: 'regress', reason: `over budget ${budget.max}`, value, baseline }
  if (budget.min !== undefined && value < budget.min) return { verdict: 'regress', reason: `under budget ${budget.min}`, value, baseline }
  if (Number.isFinite(baseline) && budget.increase) {
    const allowance = Math.max(baseline * budget.increase.ratio, budget.increase.abs ?? 0)
    if (value > baseline + allowance) return { verdict: 'regress', reason: `grew ${value - baseline}, allowance ${allowance}`, value, baseline }
  }
  return { verdict: 'pass', reason: 'within budget', value, baseline }
}

function field({ value, samples, budget }) {
  if (!Number.isFinite(value)) return { verdict: 'inconclusive', reason: 'no data in window' }
  if (budget.minSamples && !(samples >= budget.minSamples)) return { verdict: 'inconclusive', reason: `${samples} samples, need ${budget.minSamples}`, value }
  if (value > budget.max) return { verdict: 'regress', reason: `over budget ${budget.max}`, value }
  return { verdict: 'pass', reason: `within budget ${budget.max}`, value }
}

function pairsProblem(pairs) {
  const { baseline, candidate, probe = [] } = pairs ?? {}
  if (!Array.isArray(baseline) || !Array.isArray(candidate) || !Array.isArray(probe)) return 'missing samples'
  if (baseline.length !== candidate.length || (pairs.probe && probe.length !== baseline.length)) return 'unpaired samples'
  if (baseline.length < MIN_PAIRS) return `fewer than ${MIN_PAIRS} pairs`
  if (![...baseline, ...candidate, ...probe].every(v => Number.isFinite(v) && v > 0)) return 'invalid sample'
  return ''
}

const pct = x => `${(x * 100).toFixed(1)}%`

function median(values) {
  const s = [...values].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

const logRatios = (a, b) => a.map((x, i) => Math.log(b[i] / x)).sort((x, y) => x - y)

// k such that [sorted[k], sorted[n-1-k]] is the narrowest exact ≥95% two-sided sign-test interval for the median.
function medianTailIndex(n) {
  const lg = x => lgamma(x + 1)
  let best = 0
  let cum = 0
  for (let k = 0; k < n >> 1; k++) {
    cum += Math.exp(lg(n) - lg(k) - lg(n - k) - n * Math.LN2)
    if (2 * cum > 0.05) break
    best = k
  }
  return best
}

function lgamma(x) {
  let sum = 0
  for (let i = 2; i < x; i++) sum += Math.log(i)
  return sum
}

