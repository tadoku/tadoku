import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

const warningsOnly = new Set(['only-export-components'])

export function runLintCases({ cases, fixture, root, writeConfig }) {
  assert.ok(cases.length, 'No lint cases to check')
  // Keep paths relative to their config intact, even when multiple rules need the same filename.
  const copies = new Map()
  let workspaceCount = 0
  const directiveCases = []
  const items = []
  for (const [directory, name, source, rule, filename] of cases) {
    const path = join(directory, filename ?? `lint-acceptance-${name}.tsx`)
    const index = copies.get(path) ?? 0
    copies.set(path, index + 1)
    const workspace = resolve(fixture, String(index))
    const file = resolve(workspace, path)
    mkdirSync(dirname(file), { recursive: true })
    if (index === workspaceCount) {
      writeConfig(workspace)
      workspaceCount++
    }
    writeFileSync(file, source)
    const group = rule === 'lint-directives' ? directiveCases : items
    group.push({ file, name, rule })
  }

  const tadokuLint = resolve(root, 'node_modules/.bin/tadoku-lint')
  const runLint = files => spawnSync(tadokuLint, ['--format', 'json', ...files.map(i => i.file)], { cwd: fixture, encoding: 'utf8' })

  // The wrapper exits before running Oxlint on invalid directives.
  if (directiveCases.length) {
    const run = runLint(directiveCases)
    const output = run.stdout + run.stderr
    assert.equal(run.error, undefined)
    assert.notEqual(run.status, 0, output)
    for (const item of directiveCases) {
      const rel = relative(fixture, item.file)
      assert.match(output, new RegExp(`${rel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\d+: error lint-directives:`), `${item.name}: expected lint-directives\n${output}`)
      console.log(`PASS ${item.name}`)
    }
  }

  if (!items.length) return
  const run = runLint(items)
  assert.equal(run.error, undefined)
  const byFile = new Map()
  for (const diagnostic of JSON.parse(run.stdout).diagnostics) {
    const key = resolve(fixture, diagnostic.filename)
    const list = byFile.get(key) ?? []
    list.push(diagnostic)
    byFile.set(key, list)
  }
  for (const item of items) {
    const diagnostics = byFile.get(item.file) ?? []
    if (item.rule) {
      const matcher = new RegExp(item.rule.replace('/', '[/(]'))
      const matched = diagnostics.filter(d => matcher.test(`${d.code ?? ''} ${d.message ?? ''}`))
      assert.ok(matched.length > 0, `${item.name}: expected ${item.rule}\n${JSON.stringify(diagnostics, null, 2)}`)
      if (!warningsOnly.has(item.rule)) {
        assert.ok(matched.some(d => d.severity === 'error'), `${item.name}: expected error severity for ${item.rule}\n${JSON.stringify(matched, null, 2)}`)
      }
    } else {
      assert.equal(diagnostics.length, 0, `${item.name}: unexpected diagnostics\n${JSON.stringify(diagnostics, null, 2)}`)
    }
    console.log(`PASS ${item.name}`)
  }
}
