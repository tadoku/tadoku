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
  for (const [name, source, rule] of cases) {
    writeFileSync(file, source)
    const run = spawnSync(resolve(root, 'node_modules/.bin/oxlint'), [ '-c', '.oxlintrc.types.json', '--type-aware', '--format', 'json', file], {cwd: fixture, encoding: 'utf8'})
    assert.equal(run.error, undefined)
    const output = run.stdout + run.stderr
    if (rule) {
      assert.notEqual(run.status, 0, `${name}: expected a failure`)
      assert.match(output, new RegExp(rule), `${name}: ${output}`)
    } else assert.equal(run.status, 0, `${name}: ${output}`)
    console.log(`PASS ${name}`)
  }
} finally {
  rmSync(fixture, {recursive: true})
}
