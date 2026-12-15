// Run: node --test tools/perf/verdict.test.mjs
import assert from 'node:assert/strict'
import test from 'node:test'
import { verdict } from './verdict.mjs'

const flat = (value, n = 35) => Array.from({ length: n }, () => value)
// Opposite ±0.5% jitter on each side: about 1% A/A noise.
const jitter = (value, sign, n = 35) => Array.from({ length: n }, (_, i) => value * (1 + sign * (i % 2 ? 0.005 : -0.005)))
const aa = { baseline: jitter(100, 1), candidate: jitter(100, -1) }
const timed = (candidate, extra = {}) => verdict({ kind: 'timed', floor: 0.05, aa, ab: { baseline: flat(100), candidate }, ...extra })

test('a timed measure that did not finish is inconclusive, never pass', () => {
  assert.equal(timed(flat(100), { finished: false }).verdict, 'inconclusive')
})

test('a timed measure whose A/A margin is over 10% is inconclusive', () => {
  // Every A/A pair 12% apart: healthy spreads, but a bias the gate cannot see past.
  const biased = { baseline: flat(100), candidate: jitter(112, 1) }
  assert.equal(verdict({ kind: 'timed', floor: 0.05, aa: biased, ab: { baseline: flat(100), candidate: flat(100) } }).verdict,
    'inconclusive')
})

test('a timed measure needs six valid pairs per run', () => {
  assert.equal(timed(flat(100, 5), { ab: { baseline: flat(100, 5), candidate: flat(100, 5) } }).verdict, 'inconclusive')
  assert.equal(timed([0, ...flat(100, 34)]).verdict, 'inconclusive')
  assert.equal(timed(flat(100, 34)).verdict, 'inconclusive')
})

test('a slowdown whose whole 95% interval clears 1 + margin regresses; one inside the margin passes', () => {
  assert.equal(timed(flat(110)).verdict, 'regress')
  assert.equal(timed(flat(103)).verdict, 'pass')
  assert.equal(timed(flat(103), { floor: 0.02 }).verdict, 'regress')
})

test('the A/A interval sets the margin', () => {
  // A/A pairs 4% apart: the margin is about 4%, so a 3% slowdown passes and a 9% one regresses.
  const offset = { baseline: flat(100), candidate: jitter(104, 1) }
  const judged = candidate => verdict({ kind: 'timed', floor: 0.02, aa: offset, ab: { baseline: flat(100), candidate } })
  assert.equal(judged(flat(103)).verdict, 'pass')
  assert.equal(judged(flat(109)).verdict, 'regress')
  assert.ok(Math.abs(judged(flat(103)).noise - 0.04) < 0.01)
})

test('a per-batch spread over 15% in the A/A run, the A/B run or a probe is inconclusive', () => {
  const scattered = (n = 35) => Array.from({ length: n }, (_, i) => [70, 100, 140][i % 3])
  assert.equal(verdict({ kind: 'timed', floor: 0.05, aa: { baseline: flat(100), candidate: scattered() } }).verdict,
    'inconclusive')
  assert.equal(timed(scattered()).verdict, 'inconclusive')
  assert.equal(timed(flat(100), { probes: [{ baseline: flat(100, 31), candidate: scattered(31) }] }).verdict, 'inconclusive')
})

test('a probe A/A pair only guards health; it does not widen the margin', () => {
  const wobbly = { baseline: flat(100, 31), candidate: Array.from({ length: 31 }, (_, i) => (i % 2 ? 104 : 96)) }
  assert.equal(timed(flat(110), { probes: [wobbly] }).verdict, 'regress')
})

test('shared drift cancels, in the pairs and in the in-run host probe', () => {
  const drift = base => Array.from({ length: 35 }, (_, i) => base * (1 + 0.02 * i))
  const ab = { baseline: drift(100), candidate: drift(100), probe: drift(100) }
  assert.equal(verdict({ kind: 'timed', floor: 0.05, aa, ab }).verdict, 'pass')
})

test('an in-run probe that disagrees with its own pair in many batches is inconclusive', () => {
  const probe = Array.from({ length: 35 }, (_, i) => (i % 2 ? 140 : 100))
  assert.equal(timed(flat(100), { ab: { baseline: flat(100), candidate: flat(100), probe } }).verdict, 'inconclusive')
})

test('a candidate slow in a minority of pairs regresses on total time', () => {
  // 10% faster in 30 of 35 pairs, three times slower in the other 5: the paired median looks like a gain.
  const bimodal = Array.from({ length: 35 }, (_, i) => (i % 7 === 3 ? 300 : 90))
  const result = timed(bimodal)
  assert.equal(result.verdict, 'regress')
  assert.ok(result.total > 1)
})

test('a candidate faster in every pair passes, however uneven the gain', () => {
  // Twice as fast in 30 of 35 pairs, 40% faster in the other 5: total time is above the interval, yet far below 1.
  const result = timed(Array.from({ length: 35 }, (_, i) => (i % 7 === 3 ? 60 : 50)), { floor: 0.02 })
  assert.ok(result.total > result.high * 1.02)
  assert.equal(result.verdict, 'pass')
})

test('a floor over 10% is not mistaken for A/A noise', () => {
  assert.equal(timed(flat(110), { floor: 0.15 }).verdict, 'pass')
  assert.equal(timed(flat(120), { floor: 0.15 }).verdict, 'regress')
})

test('one spike on either side does not decide total time', () => {
  assert.equal(timed([1000, ...flat(100, 34)]).verdict, 'pass')
  assert.equal(timed(flat(100), { ab: { baseline: [1000, ...flat(100, 34)], candidate: flat(100) } }).verdict, 'pass')
})

test('invalid samples or missing runs are inconclusive, never pass', () => {
  assert.equal(timed(flat(100), { ab: { baseline: flat(100), candidate: flat(100), probe: [NaN, ...flat(100, 34)] } })
    .verdict, 'inconclusive')
  assert.equal(timed(flat(100), { ab: { baseline: flat(100), candidate: flat(100), probe: flat(100, 34) } }).verdict,
    'inconclusive')
  assert.equal(timed(flat(100), { probes: [{ baseline: flat(100, 5), candidate: flat(100, 5) }] }).verdict, 'inconclusive')
  assert.equal(timed(flat(100), { ab: { baseline: null, candidate: null } }).verdict, 'inconclusive')
  assert.equal(verdict({ kind: 'timed', floor: 0.05, aa: undefined }).verdict, 'inconclusive')
})

test('a timed floor that is not a finite fraction is a programming error', () => {
  assert.throws(() => timed(flat(100), { floor: NaN }))
  assert.throws(() => timed(flat(100), { floor: undefined }))
})

test('a timed candidate over its absolute budget regresses', () => {
  assert.equal(timed(flat(100), { budget: { max: 90 } }).verdict, 'regress')
})

test('an A/A run on its own is judged against itself', () => {
  assert.equal(verdict({ kind: 'timed', floor: 0.02, aa }).verdict, 'pass')
})

test('an exact measure regresses past the larger of its ratio and absolute allowance', () => {
  const budget = { increase: { ratio: 0.05, abs: 10240 } }
  assert.equal(verdict({ kind: 'exact', value: 110_000, baseline: 100_000, budget }).verdict, 'pass')
  assert.equal(verdict({ kind: 'exact', value: 115_000, baseline: 100_000, budget }).verdict, 'regress')
  assert.equal(verdict({ kind: 'exact', value: 18_000, baseline: 10_000, budget }).verdict, 'pass')
  assert.equal(verdict({ kind: 'exact', value: 100, budget: { max: 90 } }).verdict, 'regress')
  assert.equal(verdict({ kind: 'exact', value: 100, baseline: 80, budget: { max: 90 } }).baseline, 80)
  assert.equal(verdict({ kind: 'exact', value: undefined, budget: { max: 90 } }).verdict, 'inconclusive')
})

test('an exact measure under its minimum regresses', () => {
  assert.equal(verdict({ kind: 'exact', value: 0.65, budget: { min: 0.7 } }).verdict, 'regress')
  assert.equal(verdict({ kind: 'exact', value: 0.7, budget: { min: 0.7 } }).verdict, 'pass')
})

test('a field measure compares its window against the budget', () => {
  assert.equal(verdict({ kind: 'field', value: 0.2, samples: 5000, budget: { max: 0.3, minSamples: 100 } }).verdict, 'pass')
  assert.equal(verdict({ kind: 'field', value: 0.4, samples: 5000, budget: { max: 0.3, minSamples: 100 } }).verdict, 'regress')
  assert.equal(verdict({ kind: 'field', value: 0.4, samples: 10, budget: { max: 0.3, minSamples: 100 } }).verdict, 'inconclusive')
  assert.equal(verdict({ kind: 'field', value: NaN, samples: 5000, budget: { max: 0.3 } }).verdict, 'inconclusive')
})

test('an unknown measure kind is a programming error', () => {
  assert.throws(() => verdict({ kind: 'vibes' }))
})
