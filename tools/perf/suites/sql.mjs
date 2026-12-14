// SQL suite (B1): queryclimb's paired latency per case on its generated dataset. Needs queryclimb's loopback
// PostgreSQL and the qc_t<scale> template; see docs/docs/develop/performance.md.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { verdict } from '../verdict.mjs'

const BATCHES = 35

export async function sql({ root, out, budgets, baseline, scale }) {
  const { floor, cases: casesFile } = budgets.sql
  // queryclimb keeps every evidence path, including its case file, outside Git.
  const cases = join(out, `sql-cases-${scale}x.json`)
  copyFileSync(join(root, casesFile.replace('{scale}', scale)), cases)

  // queryclimb refuses a binary built inside a measured checkout, so freeze one in the output directory. The lock
  // keeps the build from overlapping a timed batch of another queryclimb run on this host.
  const climbRoot = baseline ?? root
  const binary = join(out, 'queryclimb')
  run('bash', ['-c', 'exec 9>/tmp/tadoku-query-climb.lock && flock 9 && bazel build //tools/queryclimb && ' +
    'cp "$(bazel info bazel-bin)/tools/queryclimb/queryclimb_/queryclimb" "$1" && bazel shutdown', 'freeze', binary],
  climbRoot)

  const climb = (name, extra) => {
    const output = join(out, `sql-${name}.json`)
    run(binary, ['--root', climbRoot, 'baseline', '--name', `qc_t${scale}`, '--cases', cases, '--batches', `${BATCHES}`,
      '--output', output, ...extra], climbRoot, false)
    // A case that stopped early is written with partial or no samples; only complete cases count. A baseline
    // checkout older than raw in-run probes reports batch_noise instead.
    const samples = existsSync(output) ? JSON.parse(readFileSync(output, 'utf8')) : []
    return samples.filter(s => s.baseline_ms?.length === BATCHES && (s.in_run_probe_ms ?? s.batch_noise)?.length === BATCHES)
  }
  // A/A on the baseline, then baseline against this checkout.
  const aa = climb('aa', [])
  // Without any A/A case every measure is inconclusive, so the A/B run would only spend time.
  const ab = baseline ? (aa.length ? climb('ab', ['--candidate-root', root]) : []) : null

  const measures = JSON.parse(readFileSync(cases, 'utf8')).map(({ query, name }) => {
    const find = samples => samples?.find(s => s.query === query && s.case === name)
    const runs = [find(aa), find(ab)].filter(Boolean)
    const pairs = s => s && { baseline: s.baseline_ms, candidate: s.candidate_ms }
    return { id: 'B1', name: `${query} ${name}`, unit: 'ms',
      ...verdict({ kind: 'timed', floor, aa: pairs(find(aa)), ab: pairs(find(ab)), finished: runs.length === (ab ? 2 : 1),
        probes: runs.map(s => ({ baseline: s.probe_ms[0], candidate: s.probe_ms[1] })),
        batchNoises: runs.map(s => s.in_run_probe_ms ? drift(s.in_run_probe_ms) : s.batch_noise) }) }
  })
  return { environment: 'queryclimb loopback PostgreSQL 17 on the runner', dataset: `queryclimb generator, ${scale}x`, measures,
    limits: ['Generated data on a loopback PostgreSQL, not PlanetScale with production data.'] }
}

// Each in-run probe's relative distance from the run's median probe, the per-batch drift verdict() expects.
function drift(probes) {
  const sorted = [...probes].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
  return probes.map(p => Math.expm1(Math.abs(Math.log(p / median))))
}

function run(command, args, cwd, required = true) {
  const result = spawnSync(command, args, { cwd, stdio: ['ignore', 'inherit', 'inherit'] })
  const failure = result.error?.message ?? (result.status === 0 ? '' : `exit ${result.status ?? result.signal}; see its output above`)
  if (!failure) return
  if (required) throw new Error(`${command} failed: ${failure}`)
  console.error(`${command} failed: ${failure}`)
}
