import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('a missing case belongs to one switch even when both switch on code', t => {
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
  const check = (first, second) => {
    writeFileSync(join(cwd, file), `
      /* 日本語 */ type Code = 'a' | 'b' | 'c'
      function first(code: Code) { switch (code) { case 'a': ${first} return } }
      function second(code: Code) { switch (code) { case 'a': case 'c': ${second} return } }
    `)
    return spawnSync(process.execPath, [join(import.meta.dirname, 'type-escapes.mjs')], { cwd, encoding: 'utf8' })
  }

  writeFileSync(baseline, missing('b') + missing('c'))
  const initial = check('', "case 'b':")
  assert.equal(initial.status, 0, initial.stderr)
  const moved = check("case 'b':", '')
  assert.equal(moved.status, 1, moved.stderr)
  assert.match(moved.stderr, /example\.ts:4:.*Cases not matched: "b"/)
  assert.ok(moved.stderr.includes(missing('b')))
  writeFileSync(baseline, missing('c'))
  const fixed = check("case 'b':", "case 'b':")
  assert.equal(fixed.status, 0, fixed.stderr)
})
