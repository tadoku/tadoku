// Batched acceptance runner for check-lint.mjs: runs directive checks in one pass and groups the remaining cases
// into conflict-free waves per workspace directory so oxlint initializes once per wave instead of once per case.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'

const warningsOnly = new Set(['exhaustive-deps', 'only-export-components'])

export function runLintCases({ cases, fixture, root }) {
  const directiveCases = []
  const wavesByCwd = new Map()
  for (const [directory, name, source, rule, filename] of cases) {
    const file = resolve(fixture, directory, filename ?? `lint-acceptance-${name}.tsx`)
    const cwd = resolve(fixture, directory.split('/').slice(0, 2).join('/'))
    if (rule === 'lint-directives') {
      directiveCases.push({ cwd, file, name, source, rule })
      continue
    }
    const waves = wavesByCwd.get(cwd) ?? []
    let wave = waves.find(existing => !existing.has(file))
    if (!wave) {
      wave = new Map()
      waves.push(wave)
      wavesByCwd.set(cwd, waves)
    }
    wave.set(file, { file, name, source, rule })
  }

  const tadokuLint = resolve(root, 'node_modules/.bin/tadoku-lint')

  if (directiveCases.length) {
    const byCwd = new Map()
    for (const item of directiveCases) {
      const list = byCwd.get(item.cwd) ?? []
      list.push(item)
      byCwd.set(item.cwd, list)
    }
    for (const [cwd, items] of byCwd) {
      for (const item of items) {
        mkdirSync(dirname(item.file), { recursive: true })
        writeFileSync(item.file, item.source)
      }
      const run = spawnSync(tadokuLint, ['--format', 'json', '--no-error-on-unmatched-pattern', ...items.map(i => i.file)], { cwd, encoding: 'utf8' })
      const output = run.stdout + run.stderr
      assert.equal(run.error, undefined)
      assert.notEqual(run.status, 0, output)
      for (const item of items) {
        const rel = relative(cwd, item.file)
        assert.match(output, new RegExp(`${rel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\d+: error lint-directives:`), `${item.name}: expected lint-directives\n${output}`)
        console.log(`PASS ${item.name}`)
        rmSync(item.file)
      }
    }
  }

  for (const [cwd, waves] of wavesByCwd) {
    for (const wave of waves) {
      const items = [...wave.values()]
      for (const item of items) {
        mkdirSync(dirname(item.file), { recursive: true })
        writeFileSync(item.file, item.source)
      }
      const run = spawnSync(tadokuLint, ['--format', 'json', '--no-error-on-unmatched-pattern', ...items.map(i => i.file)], { cwd, encoding: 'utf8' })
      assert.equal(run.error, undefined)
      const byFile = new Map()
      for (const diagnostic of JSON.parse(run.stdout).diagnostics) {
        const key = resolve(cwd, diagnostic.filename)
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
        rmSync(item.file)
      }
    }
  }
}
