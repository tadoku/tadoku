// Usage: tools/perf/run.sh <suite>... --out DIR [--baseline CHECKOUT] [--sql-scale 1|10] [--prometheus URL]
// Suites: field, sql, web, api, board, capacity. DIR must be new or empty and outside the checkouts. Writes DIR/perf-result.json and
// DIR/report.html; exits 1 unless every suite ran and every measure passes.
// --baseline names a checkout of main to compare this checkout with; without it, timed suites run A/A only.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { report } from './report.mjs'
import { field } from './suites/field.mjs'
import { sql } from './suites/sql.mjs'
import { api } from './suites/api.mjs'
import { board } from './suites/board.mjs'
import { capacity } from './suites/capacity.mjs'
import { web } from './suites/web.mjs'

const suites = { field, sql, web, api, board, capacity }
const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  out: { type: 'string' },
  baseline: { type: 'string' },
  'sql-scale': { type: 'string', default: '10' },
  prometheus: { type: 'string', default: process.env.PERF_PROMETHEUS_URL ?? 'http://prometheus.monitoring.svc:9090' },
} })
const unknown = positionals.filter(name => !suites[name])
if (!positionals.length || unknown.length || !values.out) {
  console.error(`${readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(0, 3).join('\n')}\n${unknown.length ? `Unknown suite: ${unknown.join(', ')}` : 'Name a suite and --out.'}`)
  process.exit(2)
}
const fail = message => { console.error(message); process.exit(2) }
if (!['1', '10'].includes(values['sql-scale'])) fail('--sql-scale must be 1 or 10')

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const out = resolve(values.out)
const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim()
const baseline = values.baseline && resolve(values.baseline)
const inside = (dir, parent) => {
  const path = relative(parent, dir)
  return !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`)
}
if (baseline && inside(baseline, root) && inside(root, baseline)) fail('--baseline must be another checkout; without it, suites run A/A')
if ([root, baseline].some(checkout => checkout && inside(out, checkout))) fail(`--out ${out} is inside a checkout`)
mkdirSync(out, { recursive: true })
if (readdirSync(out).length) fail(`--out ${out} is not empty; write each run to a new directory`)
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
const failed = result.suites.filter(s => s.error || !s.measures.length).map(s => s.suite)
console.log(`${count('pass')} pass, ${count('regress')} regress, ${count('inconclusive')} inconclusive` +
  `${failed.length ? `, suites failed: ${failed.join(', ')}` : ''}; ${join(out, 'report.html')}`)
process.exit(!failed.length && count('pass') === measures.length ? 0 : 1)
