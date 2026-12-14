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

test('a timed measure with noise over 10% is inconclusive', () => {
  const noisy = { baseline: flat(100), candidate: Array.from({ length: 35 }, (_, i) => (i % 2 ? 125 : 80)) }
  assert.equal(verdict({ kind: 'timed', floor: 0.05, aa: noisy, ab: { baseline: flat(100), candidate: flat(100) } }).verdict, 'inconclusive')
})

test('a timed measure needs six valid pairs per run', () => {
  assert.equal(timed(flat(100, 5), { ab: { baseline: flat(100, 5), candidate: flat(100, 5) } }).verdict, 'inconclusive')
  assert.equal(timed([0, ...flat(100, 34)]).verdict, 'inconclusive')
  assert.equal(timed(flat(100, 34)).verdict, 'inconclusive')
})

test('a timed slowdown past max(floor, 2 × noise) regresses; one inside it passes', () => {
  assert.equal(timed(flat(110)).verdict, 'regress')
  assert.equal(timed(flat(103)).verdict, 'pass')
  assert.equal(timed(flat(103), { floor: 0.02 }).verdict, 'regress')
})

test('A/A noise raises the threshold', () => {
  const wobbly = { baseline: flat(100), candidate: Array.from({ length: 35 }, (_, i) => (i % 2 ? 104 : 96)) }
  assert.equal(verdict({ kind: 'timed', floor: 0.02, aa: wobbly, ab: { baseline: flat(100), candidate: flat(106) } }).verdict, 'pass')
})

test('probe and in-run batch noise from the collector raise the threshold and the ceiling', () => {
  const probe = { baseline: flat(100, 31), candidate: Array.from({ length: 31 }, (_, i) => (i % 2 ? 104 : 96)) }
  assert.equal(timed(flat(106)).verdict, 'regress')
  assert.equal(timed(flat(106), { probes: [probe] }).verdict, 'pass')
  assert.equal(timed(flat(106), { batchNoises: [flat(0.04)] }).verdict, 'pass')
  assert.equal(timed(flat(100), { batchNoises: [flat(0.11)] }).verdict, 'inconclusive')
  // Each run's drift is judged on its own: a quiet A/A run cannot dilute a noisy A/B run.
  assert.equal(timed(flat(100), { batchNoises: [flat(0.01), flat(0.12)] }).verdict, 'inconclusive')
})

test('invalid collector noise or missing samples are inconclusive, never pass', () => {
  assert.equal(timed(flat(100), { batchNoises: [[NaN, ...flat(0, 34)]] }).verdict, 'inconclusive')
  assert.equal(timed(flat(100), { batchNoises: [[-1, ...flat(0, 34)]] }).verdict, 'inconclusive')
  assert.equal(timed(flat(100), { probes: [{ baseline: flat(100, 5), candidate: flat(100, 5) }] }).verdict, 'inconclusive')
  assert.equal(timed(flat(100), { ab: { baseline: null, candidate: null } }).verdict, 'inconclusive')
  assert.equal(verdict({ kind: 'timed', floor: 0.05, aa: undefined }).verdict, 'inconclusive')
})

test('a timed floor that is not a finite fraction is a programming error', () => {
  assert.throws(() => timed(flat(100), { floor: NaN }))
  assert.throws(() => timed(flat(100), { floor: undefined }))
})

test('shared drift across pairs cancels', () => {
  const drift = (base) => Array.from({ length: 35 }, (_, i) => base * (1 + 0.02 * i))
  assert.equal(verdict({ kind: 'timed', floor: 0.05, aa, ab: { baseline: drift(100), candidate: drift(100) } }).verdict, 'pass')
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
