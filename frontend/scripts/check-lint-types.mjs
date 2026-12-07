import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const fixture = mkdtempSync(resolve(tmpdir(), 'tadoku-lint-types-'))
const file = resolve(fixture, 'packages/api-client/src/lint-acceptance.ts')
mkdirSync(dirname(file), {recursive: true})
symlinkSync(resolve(root, 'node_modules'), resolve(fixture, 'node_modules'), 'dir')
writeFileSync(resolve(fixture, '.oxlintrc.types.json'), readFileSync(resolve(root, '.oxlintrc.types.json')))
writeFileSync(resolve(fixture, 'packages/api-client/tsconfig.json'), readFileSync(resolve(root, 'packages/api-client/tsconfig.json')))
const cases = [
  ['floating promise', 'void Promise.resolve(1)', 'no-floating-promises'],
  ['promise callback', 'export const handler: () => void = async () => {}', 'no-misused-promises'],
  ['await non-promise', 'export async function read() { return await 1 }', 'await-thenable'],
  ['unsafe assignment', 'declare const input: any; export const output: string = input', 'no-unsafe-assignment'],
  ['unsafe argument', 'declare const input: any; export const output = JSON.parse(input)', 'no-unsafe-argument'],
  ['unsafe call', 'declare const input: any; input()', 'no-unsafe-call'],
  ['unsafe member', 'declare const input: any; export const output = input.value', 'no-unsafe-member-access'],
  ['unsafe return', 'declare const input: any; export function read(): string { return input }', 'no-unsafe-return'],
  ['exhaustive switch', 'export function read(kind: "a" | "b") { switch(kind) { case "a": return 1; default: return 0 } }', 'switch-exhaustiveness-check'],
  ['handled promise', 'export async function read() { return await Promise.resolve(1) }', null],
  ['validated input', 'export function read(input: unknown): string { if (typeof input !== "string") throw new Error("Expected a string"); return input }', null],
  ['exhaustive union', 'export function read(kind: "a" | "b") { switch(kind) { case "a": return 1; case "b": return 0 } }', null],
]
try {
  const files = cases.map(([name, source, rule], index) => {
    const path = resolve(fixture, `packages/api-client/src/lint-acceptance-${index}.ts`)
    writeFileSync(path, source)
    return { path, name, rule }
  })
  const run = spawnSync(resolve(root, 'node_modules/.bin/oxlint'), ['-c', '.oxlintrc.types.json', '--type-aware', '--format', 'json', ...files.map(f => f.path)], {cwd: fixture, encoding: 'utf8'})
  assert.equal(run.error, undefined)
  const byFile = new Map()
  for (const diagnostic of JSON.parse(run.stdout).diagnostics) {
    const key = resolve(fixture, diagnostic.filename)
    const list = byFile.get(key) ?? []
    list.push(diagnostic)
    byFile.set(key, list)
  }
  for (const { path, name, rule } of files) {
    const diagnostics = byFile.get(path) ?? []
    if (rule) {
      assert.ok(diagnostics.some(d => new RegExp(rule).test(`${d.code ?? ''} ${d.message ?? ''}`) && d.severity === 'error'), `${name}: ${JSON.stringify(diagnostics)}`)
    } else {
      assert.equal(diagnostics.length, 0, `${name}: ${JSON.stringify(diagnostics)}`)
    }
    console.log(`PASS ${name}`)
  }
} finally {
  rmSync(fixture, {recursive: true})
}
