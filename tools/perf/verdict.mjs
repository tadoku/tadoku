// The one verdict rule for every perf measure. Each measure is pass, regress or inconclusive; an inconclusive
// measure is never reported as green. Timed measures take raw paired samples so the noise estimator can change
// here alone (see the queryclimb noise-estimator note, option E2).
//
// verdict({ kind: 'timed', aa, ab?, floor, probes?, batchNoises?, budget?, finished? })
//   aa, ab: { baseline: number[], candidate: number[] }, alternating pairs; ab defaults to aa for an A/A run.
//   probes: A/A pairs of that shape taken before each run; batchNoises: each run's per-batch drift, as fractions.
//   floor: the smallest change that counts, as a fraction.
// verdict({ kind: 'exact', value, baseline?, budget? })  budget: { max?, min?, increase?: { ratio, abs } }
// verdict({ kind: 'field', value, samples, budget })     budget: { max, minSamples? }
// Returns { verdict, reason, ...numbers used }.

export const NOISE_CEILING = 0.10
const MIN_PAIRS = 6

export function verdict(measure) {
  switch (measure.kind) {
    case 'timed': return timed(measure)
    case 'exact': return exact(measure)
    case 'field': return field(measure)
    default: throw new Error(`unknown measure kind ${measure.kind}`)
  }
}

// Current rule (queryclimb's): regress when the paired median ratio is worse than max(floor, 2 × noise), where noise
// is the largest of the A/A noise, the A/B interval half-width, each probe's A/A noise and each run's median batch drift.
function timed({ aa, ab = aa, floor, probes = [], batchNoises = [], budget, finished = true }) {
  if (!(Number.isFinite(floor) && floor >= 0)) throw new Error(`timed floor must be a fraction, got ${floor}`)
  if (!finished) return { verdict: 'inconclusive', reason: 'run did not finish' }
  const invalid = [aa, ab, ...probes].map(pairsProblem).find(Boolean)
    || (Array.isArray(batchNoises) && batchNoises.every(run => Array.isArray(run) && run.length && run.every(v => Number.isFinite(v) && v >= 0))
      ? '' : 'invalid batch noise')
  if (invalid) return { verdict: 'inconclusive', reason: invalid }

  const noise = Math.max(
    pairedAANoise(aa.baseline, aa.candidate),
    ab === aa ? 0 : pairedABNoise(ab.baseline, ab.candidate),
    ...probes.map(p => pairedAANoise(p.baseline, p.candidate)),
    ...batchNoises.map(median),
  )
  const ratio = pairedRatio(ab.baseline, ab.candidate)
  const threshold = Math.max(floor, 2 * noise)
  const value = median(ab.candidate)
  const numbers = { value, baselineValue: median(ab.baseline), ratio, noise, threshold }
  if (noise > NOISE_CEILING) return { verdict: 'inconclusive', reason: `noise ${pct(noise)} over ${pct(NOISE_CEILING)}`, ...numbers }
  if (ratio > 1 + threshold) return { verdict: 'regress', reason: `${pct(ratio - 1)} slower, past ${pct(threshold)}`, ...numbers }
  if (budget?.max !== undefined && value > budget.max) return { verdict: 'regress', reason: `median over budget ${budget.max}`, ...numbers }
  return { verdict: 'pass', reason: `within ${pct(threshold)}`, ...numbers }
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
  const { baseline, candidate } = pairs ?? {}
  if (!Array.isArray(baseline) || !Array.isArray(candidate)) return 'missing samples'
  if (baseline.length !== candidate.length) return 'unpaired samples'
  if (baseline.length < MIN_PAIRS) return `fewer than ${MIN_PAIRS} pairs`
  if (![...baseline, ...candidate].every(v => Number.isFinite(v) && v > 0)) return 'invalid sample'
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

function pairedAANoise(a, b) {
  const d = logRatios(a, b)
  const k = medianTailIndex(d.length)
  const bound = Math.max(Math.abs(d[k]), Math.abs(d[d.length - 1 - k]))
  return Math.expm1(Math.max(bound, Math.abs(Math.log(median(b) / median(a)))))
}

function pairedABNoise(a, b) {
  const d = logRatios(a, b)
  const k = medianTailIndex(d.length)
  return Math.expm1((d[d.length - 1 - k] - d[k]) / 2)
}

const pairedRatio = (a, b) => Math.exp(median(logRatios(a, b)))
