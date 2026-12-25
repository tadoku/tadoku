// Capacity suite (A3, B5): one API at production limits on queryclimb's 10x dataset. A3 ramps the A2 mix until a
// class leaves its p95 budget or errors pass the limit, three times. B5 runs 1 to 16 concurrent contest-log writers
// in one tenant while a sampler counts the sessions waiting on the leaderboard versions' advisory lock. Answers H2.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { lab, runInLab } from '../lab/lab.mjs'
import { quantile } from '../lab/samples.mjs'
import { IMAGES, apiCpu, awaitFile, k6Main, labFile, labStack, mount, pushApi, resources } from '../lab/stack.mjs'
import { verdict } from '../verdict.mjs'

// Samples pg_stat_activity every 50 ms until k6 finishes: time, sessions waiting on an advisory lock, active sessions.
const lockSampler = `export PGHOST=127.0.0.1 PGPASSWORD=queryclimb
printf '%s\\n' "select round(extract(epoch from clock_timestamp())::numeric, 3), \\
  count(*) filter (where wait_event_type = 'Lock' and wait_event = 'advisory'), \\
  count(*) filter (where state = 'active' and backend_type = 'client backend' and pid <> pg_backend_pid()) \\
  from pg_stat_activity" '\\watch 0.05' | psql -At -F ' ' -U postgres -d qc_a > /results/locks.txt &
until [ -f /results/k6-finished ]; do sleep 1; done
kill $!
wait $!
gzip -1 /results/locks.txt
touch /results/locks-done`

export async function capacity({ root, out, budgets }) {
  const budget = budgets.capacity
  const image = pushApi(root)
  const config = {
    target: { api: 'http://127.0.0.1:8001', metrics: 'http://127.0.0.1:9091' },
    mix: budgets.api.measurement.rates,
    ...budget.measurement,
  }
  const { pod, files } = labStack({
    root,
    apis: [{ name: 'api', image, port: 8001, metricsPort: 9091, database: 'qc_a', valkeyUrl: 'redis://127.0.0.1:6379/0' }],
    main: {
      ...k6Main('capacity.js', `touch /results/k6-finished\n${awaitFile('/results/locks-done')}`),
      resources: resources('800m', '1Gi', '2Gi'),
    },
    extraContainers: [{
      name: 'lock-sampler',
      image: IMAGES.postgres,
      command: ['bash', '-c', lockSampler],
      resources: resources('100m', '64Mi', '256Mi'),
      volumeMounts: [mount('results', '/results')],
    }],
    files: {
      'capacity.js': labFile('capacity.js'),
      'classes.js': labFile('classes.js'),
      'config.json': JSON.stringify(config),
    },
  })
  writeFileSync(join(out, 'capacity-config.json'), JSON.stringify({ image, config }, null, 2))

  const m = budget.measurement
  const steps = m.ramps * m.rampRates.length + m.writerReps * m.writers.length + 1
  const run = await runInLab({
    name: 'capacity', pod, files, out,
    results: ['samples.csv.gz', 'summary.json', 'k6.log', 'exit', 'locks.txt.gz'],
    deadlineSeconds: m.setupSeconds + steps * (m.stepSeconds + m.gapSeconds) + m.ramps * m.cooldownSeconds + 300,
  })
  return { ...analyze(run, run.dir, budgets), image }
}

function analyze(run, out, budgets) {
  const budget = budgets.capacity
  const environment = `perf lab ${lab.context}/${lab.namespace}, run ${run.runId}; one API at ${apiCpu}m CPU and 128 Mi`
  const limits = [
    'Lock wait is the mean number of sessions waiting on the advisory lock, sampled every 50 ms, divided by ' +
      'throughput (Little\'s law): a mean per commit, not the p95 the design names.',
    `Swept before the run: ${run.sweep.length ? run.sweep.join(', ') : 'nothing'}.`,
    `Left after the run: ${run.leftovers.length ? run.leftovers.join(', ') : 'nothing'}.`,
  ]
  const dataset = 'queryclimb generator, 10x'
  if (!run.finished) return { environment, dataset, measures: [], limits, error: run.reason }
  const error = run.leftovers.length ? `left ${run.leftovers.join(', ')}` : undefined
  const finished = readFileSync(join(out, 'exit'), 'utf8').trim() === '0'

  const steps = {}
  const lines = gunzipSync(readFileSync(join(out, 'samples.csv.gz'))).toString('utf8').split('\n')
  const header = lines[0].split(',')
  const [metric, value, status, extra] = ['metric_name', 'metric_value', 'status', 'extra_tags'].map(c => header.indexOf(c))
  for (const line of lines.slice(1)) {
    const fields = line.split(',')
    const tags = Object.fromEntries((fields[extra] ?? '').split('&').filter(Boolean).map(t => t.split('=')))
    if (!tags.phase) continue
    const key = `${tags.phase}|${tags.ramp ?? tags.rep}|${tags.step}`
    const entry = (steps[key] ??= { ...tags, classes: {}, probe: {} })
    if (fields[metric] === 'lab_probe') entry.probe[tags.counter] = Number(fields[value])
    if (fields[metric] !== 'http_req_duration' || tags.name === 'probe') continue
    const c = (entry.classes[tags.class] ??= { ms: [], errors: 0 })
    c.ms.push(Number(fields[value]))
    if (!/^[23]/.test(fields[status])) c.errors++
  }

  const measures = []
  // A3: the last rate of each ramp before any class leaves its p95 budget or errors pass the limit.
  const sustained = []
  for (let ramp = 0; ramp < budget.measurement.ramps; ramp++) {
    let last = 0
    for (const rate of budget.measurement.rampRates) {
      const entry = steps[`a3|${ramp}|${rate}`]
      const ok = entry && Object.keys(budgets.api.measurement.rates).every(name => {
        const c = entry.classes[name]
        return c && quantile(c.ms, 0.95) <= budgets.api.p95Ms[name] && c.errors / c.ms.length <= budgets.api.maxErrorRate
      })
      if (!ok) break
      last = rate
    }
    sustained.push(last)
  }
  measures.push({ id: 'A3', name: 'sustained requests per second (A2 mix, median of ramps)', unit: 'req/s',
    ...verdict({ kind: 'exact', value: quantile(sustained, 0.5) }), ramps: sustained })

  // B5: throughput, latency, lock wait and API CPU per writer count, the median of the repetitions.
  const locks = gunzipSync(readFileSync(join(out, 'locks.txt.gz'))).toString('utf8').split('\n')
    .map(l => l.split(' ').map(Number)).filter(l => l.length === 3 && l.every(Number.isFinite))
  const stepSeconds = budget.measurement.stepSeconds
  const perWriters = {}
  for (const entry of Object.values(steps).filter(s => s.phase === 'b5')) {
    const writes = entry.classes.write ?? { ms: [], errors: 0 }
    const started = entry.probe.time
    const window = locks.filter(([t]) => t >= started && t < started + stepSeconds)
    const waiting = window.reduce((sum, l) => sum + l[1], 0) / window.length
    // The next step's probe closes this one; its writers ran for stepSeconds of the interval.
    const next = Object.values(steps).filter(s => s.probe.time > started).sort((x, y) => x.probe.time - y.probe.time)[0]
    const throughput = (writes.ms.length - writes.errors) / stepSeconds
    ;(perWriters[entry.step] ??= []).push({
      throughput,
      p95: quantile(writes.ms, 0.95),
      lockWaitMs: waiting / throughput * 1000,
      cpu: next ? (next.probe.process_cpu_seconds_total - entry.probe.process_cpu_seconds_total) / stepSeconds
        / (apiCpu / 1000) : NaN,
      errorRate: writes.errors / writes.ms.length,
    })
  }
  const med = (list, key) => quantile(list.map(r => r[key]).filter(Number.isFinite), 0.5)
  for (const writers of budget.measurement.writers) {
    const reps = perWriters[writers] ?? []
    measures.push(
      { id: 'B5', name: `${writers} writers: throughput`, unit: 'logs/s', ...verdict({ kind: 'exact', value: med(reps, 'throughput') }) },
      { id: 'B5', name: `${writers} writers: create p95`, unit: 'ms', ...verdict({ kind: 'exact', value: med(reps, 'p95') }) },
      { id: 'B5', name: `${writers} writers: create errors`, unit: 'ratio',
        ...verdict({ kind: 'exact', value: Math.max(...reps.map(r => r.errorRate)), budget: { max: budgets.api.maxErrorRate } }) },
      { id: 'B5', name: `${writers} writers: mean lock wait per create`, unit: 'ms',
        ...verdict({ kind: 'exact', value: med(reps, 'lockWaitMs'), budget: { max: budget.lockWaitMs } }) },
      { id: 'B5', name: `${writers} writers: API CPU used of its ${apiCpu}m limit`, unit: 'ratio',
        ...verdict({ kind: 'exact', value: med(reps, 'cpu') }) },
    )
  }
  const one = med(perWriters[1] ?? [], 'throughput')
  const eight = med(perWriters[8] ?? [], 'throughput')
  measures.push({ id: 'B5', name: 'throughput at 8 writers over 8 × 1 writer', unit: 'ratio',
    ...verdict({ kind: 'exact', value: eight / (8 * one), budget: { min: budget.scalingAt8 } }) })
  if (!finished) measures.forEach(m => Object.assign(m, { verdict: 'inconclusive', reason: 'k6 did not finish' }))
  return { environment, dataset, measures, limits, error }
}
