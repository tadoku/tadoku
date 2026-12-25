// API suite (A2, E3): k6 at a fixed arrival rate per endpoint class against the baseline and candidate API images,
// side by side in one perf lab pod on queryclimb's 10x dataset, alternating a, b, a in every round. Without
// --baseline both sides run this checkout (A/A).
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { lab, runInLab } from '../lab/lab.mjs'
import { costPerRequest, pairClasses, readSamples } from '../lab/samples.mjs'
import { apiCpu, k6Main, labFile, labStack, pushApi, resources } from '../lab/stack.mjs'
import { verdict } from '../verdict.mjs'

const SIDES = { a: { port: 8001, metricsPort: 9091 }, b: { port: 8002, metricsPort: 9092 } }

export async function api({ root, out, budgets, baseline }) {
  const measurement = budgets.api.measurement
  const baselineRoot = baseline ?? root
  const images = { a: pushApi(baselineRoot) }
  images.b = baseline ? pushApi(root) : images.a

  const config = {
    targets: Object.fromEntries(Object.entries(SIDES).map(([side, { port, metricsPort }]) => [side, {
      api: `http://127.0.0.1:${port}`, metrics: `http://127.0.0.1:${metricsPort}`,
    }])),
    ...measurement,
  }
  const { pod, files } = labStack({
    root, baselineRoot,
    apis: Object.entries(SIDES).map(([side, ports], i) => ({
      name: `api-${side}`, image: images[side], ...ports, database: `qc_${side}`,
      valkeyUrl: `redis://127.0.0.1:6379/${i}`,
    })),
    main: { ...k6Main('api.js'), resources: resources(measurement.k6Cpu, '1Gi', '4Gi') },
    files: { 'api.js': labFile('api.js'), 'classes.js': labFile('classes.js'), 'config.json': JSON.stringify(config) },
  })
  writeFileSync(join(out, 'api-config.json'), JSON.stringify({ images, config }, null, 2))

  const segments = 2 * measurement.warmupSeconds + 3 * measurement.rounds * (measurement.segmentSeconds +
    measurement.gapSeconds)
  const run = await runInLab({
    name: 'api', pod, files, out,
    results: ['samples.csv.gz', 'summary.json', 'k6.log', 'exit'],
    deadlineSeconds: measurement.setupSeconds + segments + 300,
  })
  return { ...analyze(run, run.dir, budgets.api), images }
}

function analyze(run, out, budget) {
  const environment = `perf lab ${lab.context}/${lab.namespace}, run ${run.runId}; API at ${apiCpu}m CPU and 128 Mi; ` +
    'PostgreSQL 18 and Valkey 9 in the pod'
  const limits = [
    'Lab PostgreSQL and Valkey run on the lab worker\'s local disk and loopback, not PlanetScale and Upstash.',
    'Tokens are signed by a per-run key; Oathkeeper and the gateway are not in the path (see A4).',
    `Swept before the run: ${run.sweep.length ? run.sweep.join(', ') : 'nothing'}.`,
    `Left after the run: ${run.leftovers.length ? run.leftovers.join(', ') : 'nothing'}.`,
  ]
  const finished = run.finished && readFileSync(join(out, 'exit'), 'utf8').trim() === '0'
  const error = !run.finished ? run.reason : run.leftovers.length ? `left ${run.leftovers.join(', ')}` : undefined
  if (!run.finished) return { environment, dataset: 'queryclimb generator, 10x', measures: [], limits, error }

  const samples = readSamples(gunzipSync(readFileSync(join(out, 'samples.csv.gz'))).toString('utf8'))
  const classes = pairClasses(samples, 'median')
  const measures = Object.keys(budget.p95Ms).flatMap(name => {
    const c = classes[name]
    if (!c) return [{ id: 'A2', name, unit: 'ms', verdict: 'inconclusive', reason: 'no samples' }]
    return [{
      id: 'A2', name: `${name} median`, unit: 'ms',
      ...verdict({ kind: 'timed', floor: budget.floor, aa: c.aa, ab: c.ab, finished }),
    },
    {
      id: 'A2', name: `${name} p95`, unit: 'ms',
      ...verdict({ kind: 'exact', value: c.p95.candidate, baseline: c.p95.baseline, budget: { max: budget.p95Ms[name] } }),
    },
    {
      id: 'A2', name: `${name} errors`, unit: 'ratio',
      ...verdict({ kind: 'exact', value: c.errorRate.candidate, baseline: c.errorRate.baseline,
        budget: { max: budget.maxErrorRate } }),
      ...(c.errorRate.baseline > budget.maxErrorRate
        ? { verdict: 'inconclusive', reason: 'the baseline is over the error limit' } : {}),
    }]
  })
  if (!finished) {
    measures.forEach(m => Object.assign(m, { verdict: 'inconclusive', reason: 'k6 did not finish' }))
    return { environment, dataset: 'queryclimb generator, 10x', measures, limits, error }
  }

  const cost = costPerRequest(samples)
  for (const [counter, label, unit] of [
    ['go_memstats_mallocs_total', 'allocations per request', 'allocs'],
    ['go_memstats_alloc_bytes_total', 'allocated bytes per request', 'bytes'],
  ]) {
    const perRequest = side => cost[side]?.[counter] / cost[side]?.requests
    measures.push({
      id: 'E3', name: label, unit,
      ...(Number.isFinite(perRequest('a'))
        ? verdict({ kind: 'exact', value: perRequest('b'), baseline: perRequest('a'),
          budget: { increase: { ratio: budget.allocationIncrease, abs: 0 } } })
        : { verdict: 'inconclusive', reason: 'no baseline probe' }),
    })
  }
  measures.push({ id: 'E3', name: 'CPU per request', unit: 'ms', ...cpuVerdict(cost, budget.floor, finished) })
  return { environment, dataset: 'queryclimb generator, 10x', measures, limits, error }
}

// CPU per request is paired like latency: each round's two baseline segments against its candidate segment.
function cpuVerdict(cost, floor, finished) {
  const perRound = side => Object.groupBy(cost[side]?.perSegment?.process_cpu_seconds_total ?? [], s => s.round)
  const a = perRound('a')
  const b = perRound('b')
  const rounds = Object.keys(a).filter(r => a[r].length === 2 && b[r]?.length === 1).sort()
  const ms = s => s.perRequest * 1000
  return verdict({
    kind: 'timed', floor, finished,
    aa: { baseline: rounds.map(r => ms(a[r][0])), candidate: rounds.map(r => ms(a[r][1])) },
    ab: { baseline: rounds.map(r => Math.sqrt(ms(a[r][0]) * ms(a[r][1]))), candidate: rounds.map(r => ms(b[r][0])) },
  })
}
