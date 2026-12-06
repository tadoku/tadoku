// Runs scripts/check-client-bundle.mjs on built client fixtures. Run: node --test scripts/check-client-bundle.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const script = resolve(dirname(fileURLToPath(import.meta.url)), 'check-client-bundle.mjs')
const scan = files => {
  const dir = mkdtempSync(join(tmpdir(), 'client-bundle-'))
  try {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true })
      writeFileSync(join(dir, name), text)
    }
    return spawnSync('node', [script, dir], { encoding: 'utf8' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

for (const [name, files, leak] of [
  ['the API URL variable in a chunk', { 'assets/main-1a2b.js': 'const api=process.env.TADOKU_API_URL;' }, 'TADOKU_API_URL'],
  ['a secret variable in nested HTML', { 'pages/index.html': '<script>window.KRATOS_SECRET="x"</script>' }, 'KRATOS_SECRET'],
  ['a password variable in a module', { 'assets/a.mjs': 'export const p = env.SMTP_PASSWORD' }, 'SMTP_PASSWORD'],
]) {
  test(`fails on ${name}`, () => {
    const result = scan({ 'assets/ok.js': 'export const ok = 1', ...files })
    assert.equal(result.status, 1, result.stdout)
    assert.match(result.stderr, new RegExp(leak))
    assert.doesNotMatch(result.stderr, /ok\.js/)
  })
}

test('passes a bundle with browser configuration only', () => {
  const result = scan({
    'assets/main.js': 'const id=import.meta.env.VITE_BUILD_ID; const label="Password"; const api="/api/internal"',
    'styles/app.css': '.TADOKU_API_URL{}',
  })
  assert.equal(result.status, 0, result.stderr)
})

test('fails when given no directory', () => {
  assert.equal(spawnSync('node', [script], { encoding: 'utf8' }).status, 2)
})
