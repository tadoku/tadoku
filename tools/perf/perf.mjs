// Usage: tools/perf/run.sh <suite>... [--out DIR] [--baseline CHECKOUT] [--sql-scale 1|10] [--prometheus URL]
// Suites: field, sql, web. Writes DIR/perf-result.json and DIR/report.html; exits 1 unless every measure passes.
// --baseline names a checkout of main to compare this checkout with; without it, timed suites run A/A only.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { report } from './report.mjs'
import { field } from './suites/field.mjs'
import { sql } from './suites/sql.mjs'
import { web } from './suites/web.mjs'

const suites = { field, sql, web }
const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  out: { type: 'string', default: 'perf-out' },
  baseline: { type: 'string' },
  'sql-scale': { type: 'string', default: '10' },
  prometheus: { type: 'string', default: process.env.PERF_PROMETHEUS_URL ?? 'http://prometheus.monitoring.svc:9090' },
} })
const unknown = positionals.filter(name => !suites[name])
if (!positionals.length || unknown.length) {
  console.error(`${readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(0, 3).join('\n')}\nUnknown suite: ${unknown.join(', ')}`)
  process.exit(2)
}
if (!['1', '10'].includes(values['sql-scale'])) throw new Error('--sql-scale must be 1 or 10')

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const out = resolve(values.out)
mkdirSync(out, { recursive: true })
const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim()
const baseline = values.baseline && resolve(values.baseline)
const budgets = JSON.parse(readFileSync(join(root, 'tools/perf/budgets.json'), 'utf8'))
const context = { root, out, budgets, baseline, scale: values['sql-scale'], prometheusUrl: values.prometheus }

const result = {
  revision: git(root, 'rev-parse', 'HEAD'),
  baselineRevision: baseline ? git(baseline, 'rev-parse', 'HEAD') : null,
  command: `tools/perf/run.sh ${process.argv.slice(2).join(' ')}`,
  startedAt: new Date().toISOString(),
  suites: [],
}
for (const name of positionals) {
  try {
    result.suites.push({ suite: name, ...await suites[name](context) })
  } catch (error) {
    console.error(`${name}: ${error.message}`)
    result.suites.push({ suite: name, error: error.message, measures: [] })
  }
}
result.finishedAt = new Date().toISOString()

writeFileSync(join(out, 'perf-result.json'), `${JSON.stringify(result, null, 2)}\n`)
writeFileSync(join(out, 'report.html'), report(result))
const measures = result.suites.flatMap(s => s.measures)
const count = verdict => measures.filter(m => m.verdict === verdict).length
console.log(`${count('pass')} pass, ${count('regress')} regress, ${count('inconclusive')} inconclusive; ${join(out, 'report.html')}`)
process.exit(measures.length && count('pass') === measures.length && result.suites.every(s => !s.error) ? 0 : 1)
