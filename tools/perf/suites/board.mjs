// Board suite (C1–C4): this checkout's API reads each leaderboard view on four paths (cache hit, cache rebuild,
// filtered and PostgreSQL only) with the production Valkey round trip injected, then reads Valkey's own record of
// each board's size, memory and rebuild time. Answers H1; it compares paths, not a baseline.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { lab, runInLab } from '../lab/lab.mjs'
import { quantile } from '../lab/samples.mjs'
import { IMAGES, apiCpu, awaitFile, k6Main, labFile, labStack, mount, pushApi, resources } from '../lab/stack.mjs'
import { verdict } from '../verdict.mjs'

const APIS = { cache: { port: 8001, metricsPort: 9091 }, nocache: { port: 8002, metricsPort: 9092 } }

// Dumps every board's size, memory and payload, and the slow log, once k6 has finished.
const valkeyDump = `until [ -f /results/k6-finished ]; do sleep 1; done
for key in $(valkey-cli --scan --pattern '*:leaderboard:*' | grep -v ':last_updated$'); do
  printf '%s %s %s %s\\n' "$key" "$(valkey-cli zcard "$key")" "$(valkey-cli memory usage "$key" samples 0)" \\
    "$(valkey-cli --raw zrange "$key" 0 -1 withscores | wc -c)"
done > /results/boards.txt
valkey-cli --json slowlog get 100000 > /results/slowlog.json
touch /results/valkey-done`

export async function board({ root, out, budgets }) {
  const budget = budgets.board
  const image = pushApi(root)
  const config = {
    targets: { cache: 'http://127.0.0.1:8001', nocache: 'http://127.0.0.1:8002' },
    metrics: { cache: 'http://127.0.0.1:9091', nocache: 'http://127.0.0.1:9092' },
    toxiproxy: 'http://127.0.0.1:8474',
    ...budget.measurement,
  }
  const { pod, files } = labStack({
    root,
    apis: [
      { name: 'api-cache', image, ...APIS.cache, database: 'qc_a', valkeyUrl: 'redis://127.0.0.1:6380/0' },
      // Nothing listens on 6390, so every read takes the fallback path: PostgreSQL only.
      { name: 'api-nocache', image, ...APIS.nocache, database: 'qc_a', valkeyUrl: 'redis://127.0.0.1:6390/0' },
    ],
    sidecars: [{
      name: 'toxiproxy',
      image: IMAGES.toxiproxy,
      // The API listens on the pod address for the kubelet's probe; the Valkey proxy stays on loopback.
      args: ['-host', '0.0.0.0', '-port', '8474', '-config', '/lab/toxiproxy.json'],
      resources: resources('100m', '64Mi', '64Mi'),
      volumeMounts: [mount('lab', '/lab')],
      startupProbe: { httpGet: { path: '/version', port: 8474 }, periodSeconds: 2, failureThreshold: 30 },
    }],
    main: {
      ...k6Main('board.js', `touch /results/k6-finished\n${awaitFile('/results/valkey-done')}`),
      resources: resources('300m', '512Mi', '1Gi'),
    },
    extraContainers: [{
      name: 'valkey-dump',
      image: IMAGES.valkey,
      command: ['bash', '-c', valkeyDump],
      resources: resources('50m', '64Mi', '64Mi'),
      volumeMounts: [mount('results', '/results')],
    }],
    files: {
      'board.js': labFile('board.js'),
      'classes.js': labFile('classes.js'),
      'config.json': JSON.stringify(config),
      'toxiproxy.json': JSON.stringify([{ name: 'valkey', listen: '127.0.0.1:6380', upstream: '127.0.0.1:6379',
        enabled: true }]),
    },
  })
  const valkey = pod.initContainers.find(container => container.name === 'valkey')
  valkey.args.push('--slowlog-log-slower-than', '0', '--slowlog-max-len', '100000')
  writeFileSync(join(out, 'board-config.json'), JSON.stringify({ image, config }, null, 2))

  const run = await runInLab({
    name: 'board', pod, files, out,
    results: ['samples.csv.gz', 'summary.json', 'k6.log', 'exit', 'boards.txt', 'slowlog.json'],
    deadlineSeconds: budget.measurement.setupSeconds + budget.measurement.maxMinutes * 60 + 300,
  })
  return { ...analyze(run, run.dir, budget), image }
}

function analyze(run, out, budget) {
  const environment = `perf lab ${lab.context}/${lab.namespace}, run ${run.runId}; API at ${apiCpu}m CPU and 128 Mi; ` +
    `local Valkey 9 behind toxiproxy adding ${budget.measurement.valkeyRttsMs.join(', ')} ms per round trip in turn`
  const limits = [
    'The PostgreSQL-only path is the API\'s fallback with Valkey unreachable: it still reads the board version.',
    `Swept before the run: ${run.sweep.length ? run.sweep.join(', ') : 'nothing'}.`,
    `Left after the run: ${run.leftovers.length ? run.leftovers.join(', ') : 'nothing'}.`,
  ]
  const dataset = 'queryclimb generator, 10x'
  if (!run.finished) return { environment, dataset, measures: [], limits, error: run.reason }
  const error = run.leftovers.length ? `left ${run.leftovers.join(', ')}` : undefined
  const finished = readFileSync(join(out, 'exit'), 'utf8').trim() === '0'

  const reads = {}
  const outcomes = {}
  const commands = {}
  const lines = gunzipSync(readFileSync(join(out, 'samples.csv.gz'))).toString('utf8').split('\n')
  const header = lines[0].split(',')
  const [metric, value, extra] = ['metric_name', 'metric_value', 'extra_tags'].map(c => header.indexOf(c))
  for (const line of lines.slice(1)) {
    const fields = line.split(',')
    const tags = Object.fromEntries((fields[extra] ?? '').split('&').filter(Boolean).map(t => t.split('=')))
    const key = `${tags.rtt}|${tags.view}|${tags.path}`
    if (fields[metric] === 'http_req_duration' && tags.name === 'read') (reads[key] ??= []).push(Number(fields[value]))
    if (fields[metric] === 'lab_board_outcome') {
      outcomes[key] ??= {}
      outcomes[key][tags.outcome] = (outcomes[key][tags.outcome] ?? 0) + Number(fields[value])
    }
    if (fields[metric] === 'lab_board_valkey_commands') (commands[key] ??= []).push(Number(fields[value]))
  }

  const expected = { hit: 'hit', rebuild: 'rebuild', filtered: 'filtered', 'pg-only': 'fallback' }
  const measures = []
  const cells = [...new Set(Object.keys(reads).map(k => k.split('|').slice(0, 2).join('|')))]
  for (const cell of cells) {
    const [rtt, view] = cell.split('|')
    const p95 = path => quantile(reads[`${cell}|${path}`] ?? [NaN], 0.95)
    for (const path of Object.keys(expected).filter(path => reads[`${cell}|${path}`])) {
      const key = `${cell}|${path}`
      const counted = outcomes[key] ?? {}
      const stray = Object.keys(counted).filter(o => o !== expected[path])
      measures.push({
        id: 'C1', name: `${rtt} ms, ${view}: ${path} path counted as ${expected[path]}`, unit: 'reads',
        ...verdict({ kind: 'exact', value: stray.length ? NaN : counted[expected[path]] ?? NaN,
          budget: { min: reads[key].length } }),
        ...(stray.length ? { verdict: 'inconclusive', reason: `also counted ${stray.join(', ')}` } : {}),
      })
      measures.push({
        id: 'C2', name: `${rtt} ms, ${view}: ${path} p95`, unit: 'ms',
        ...verdict({ kind: 'exact', value: p95(path), ...(path === 'hit' ? { budget: { max: p95('pg-only') } } : {}) }),
        median: quantile(reads[key] ?? [NaN], 0.5),
      })
      measures.push({
        id: 'C4', name: `${rtt} ms, ${view}: Valkey commands per ${path} read`, unit: 'commands',
        ...verdict({ kind: 'exact', value: quantile(commands[key] ?? [NaN], 0.5) }),
      })
    }
  }

  for (const line of readFileSync(join(out, 'boards.txt'), 'utf8').split('\n').filter(Boolean)) {
    const [key, members, bytes, payload] = line.split(' ')
    const board = key.split(':leaderboard:')[1]
    measures.push({ id: 'C4', name: `${board} memory (${members} members)`, unit: 'bytes',
      ...verdict({ kind: 'exact', value: Number(bytes) }), perMember: Number(bytes) / Number(members) })
    measures.push({ id: 'C3', name: `${board} rebuild payload`, unit: 'bytes',
      ...verdict({ kind: 'exact', value: Number(payload) }) })
  }
  // The rebuild script is the only EVALSHA or EVAL with more arguments than the slow log keeps.
  const rebuilds = {}
  for (const [, , micros, args] of JSON.parse(readFileSync(join(out, 'slowlog.json'), 'utf8') || '[]')) {
    if (!/^eval/i.test(args[0]) || !/more arguments/.test(args.at(-1))) continue
    const board = String(args[3]).split(':leaderboard:')[1]
    ;(rebuilds[board] ??= []).push(micros / 1000)
  }
  if (!Object.keys(rebuilds).length) {
    measures.push({ id: 'C3', name: 'Valkey blocked per rebuild', unit: 'ms',
      verdict: 'inconclusive', reason: 'no matching rebuild in the Valkey slow log' })
  }
  for (const [board, ms] of Object.entries(rebuilds)) {
    measures.push({ id: 'C3', name: `${board} Valkey blocked per rebuild (max of ${ms.length})`, unit: 'ms',
      ...verdict({ kind: 'exact', value: Math.max(...ms), budget: { max: budget.rebuildBlockedMs } }) })
  }
  if (!finished) measures.forEach(m => Object.assign(m, { verdict: 'inconclusive', reason: 'k6 did not finish' }))
  return { environment, dataset, measures, limits, error }
}
