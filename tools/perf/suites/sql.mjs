// SQL suite (B1): queryclimb's paired latency per case on its generated dataset. Needs queryclimb's loopback
// PostgreSQL and the qc_t<scale> template; see docs/docs/develop/performance.md.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { verdict } from '../verdict.mjs'

export async function sql({ root, out, budgets, baseline, scale }) {
  const { floor, cases: casesFile } = budgets.sql
  // queryclimb keeps every evidence path, including its case file, outside Git.
  const cases = join(out, `sql-cases-${scale}x.json`)
  copyFileSync(join(root, casesFile.replace('{scale}', scale)), cases)

  const climb = (name, extra) => {
    const output = join(out, `sql-${name}.json`)
    const args = ['baseline', '--name', `qc_t${scale}`, '--cases', cases, '--output', output, ...extra]
    const result = spawnSync(join(baseline ?? root, 'tools/queryclimb/run.sh'), args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    if (result.status !== 0) console.error(`queryclimb ${name} exited ${result.status}: ${result.stderr.trim().split('\n').at(-1)}`)
    return existsSync(output) ? JSON.parse(readFileSync(output, 'utf8')) : []
  }
  // A/A on the baseline, then baseline against this checkout.
  const aa = climb('aa', [])
  const ab = baseline ? climb('ab', ['--candidate-root', root]) : null

  const measures = JSON.parse(readFileSync(cases, 'utf8')).map(({ query, name }) => {
    const find = samples => samples?.find(s => s.query === query && s.case === name)
    const [a, b] = [find(aa), find(ab)]
    const pairs = s => s && { baseline: s.baseline_ms, candidate: s.candidate_ms }
    return { id: 'B1', name: `${query} ${name}`, unit: 'ms',
      ...verdict({ kind: 'timed', floor, aa: pairs(a), ab: pairs(b),
        collectorNoise: Math.max(a?.noise ?? 0, b?.noise ?? 0), finished: Boolean(a && (!ab || b)) }) }
  })
  return { environment: 'queryclimb loopback PostgreSQL 17 on the runner', dataset: `queryclimb generator, ${scale}x`, measures,
    limits: ['Generated data on a loopback PostgreSQL, not PlanetScale with production data.'] }
}
