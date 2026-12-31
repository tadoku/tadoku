import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'type-escapes-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  for (const dir of ['apps/authv2/src', 'apps/authv2/server', 'apps/webv3/src', 'apps/webv3/server', 'packages/paper-ui/src', 'packages/lint']) {
    mkdirSync(join(cwd, dir), { recursive: true })
  }
  copyFileSync('.oxlintrc.escapes.json', join(cwd, '.oxlintrc.escapes.json'))
  writeFileSync(join(cwd, 'tsconfig.json'), '{"compilerOptions":{"strict":true}}')
  const file = 'apps/authv2/src/example.ts'
  writeFileSync(join(cwd, 'packages/lint/type-escapes.txt'), '')
  const baseline = join(cwd, 'packages/lint/incomplete-switches.txt')
  const missing = member => `${file} first code "${member}"\n`
  function check(source) {
    writeFileSync(join(cwd, file), `/* 日本語 */ type Code = 'a' | 'b' | 'c'\n${source}`)
    return spawnSync(process.execPath, [join(import.meta.dirname, 'type-escapes.mjs')], { cwd, encoding: 'utf8' })
  }
  writeFileSync(baseline, missing('b') + missing('c'))
  return { baseline, missing, check }
}

const original = `switch (code) { // incomplete-switches: first
  case 'a': break
}`
const complete = "switch (code) { case 'a': case 'b': case 'c': break }"

test('renaming the function preserves its missing cases', t => {
  const { check } = fixture(t)
  const renamed = check(`function renamed(code: Code) { ${original} }`)
  assert.equal(renamed.status, 0, renamed.stderr)
})

test('a complete switch before or after the original leaves its missing cases alone', t => {
  const { check } = fixture(t)
  for (const body of [`${complete} ${original}`, `${original} ${complete}`]) {
    const result = check(`function first(code: Code) { ${body} }`)
    assert.equal(result.status, 0, result.stderr)
  }
})

test('a missing case belongs to one switch even when both switch on code', t => {
  const { check, baseline, missing } = fixture(t)
  const run = (first, second) => check(`
    function first(code: Code) { switch (code) { // incomplete-switches: first
      case 'a': ${first} return } }
    function second(code: Code) { switch (code) { case 'a': case 'c': ${second} return } }
  `)
  const initial = run('', "case 'b':")
  assert.equal(initial.status, 0, initial.stderr)
  const moved = run("case 'b':", '')
  assert.equal(moved.status, 1, moved.stderr)
  assert.match(moved.stderr, /example\.ts:5:.*Cases not matched: "b"/)
  assert.ok(moved.stderr.includes(missing('b')))
  writeFileSync(baseline, missing('c'))
  const fixed = run("case 'b':", "case 'b':")
  assert.equal(fixed.status, 0, fixed.stderr)
})

test('a second switch cannot reuse the ID, even if the original is fixed', t => {
  const { check } = fixture(t)
  const copy = check(`function first(code: Code) {
    switch (code) { // incomplete-switches: first
      case 'a': case 'b': case 'c': break }
    ${original}
  }`)
  assert.equal(copy.status, 1, copy.stderr)
  assert.match(copy.stderr, /Duplicate switch ID.*first/)
})
