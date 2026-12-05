// Run: node --test apps/webv3/admin-server-functions.test.mjs (part of pnpm check:lint)
import assert from 'node:assert/strict'
import test from 'node:test'
import { URL } from 'node:url'
import { findAdminServerFunctions, serverFunctionsIn } from './admin-server-functions.mjs'

const imported = "import { createServerFn } from '@tanstack/react-start'\n"

test('finds each declared server function with its method', () => {
  const source = `${imported}export const getUsers = createServerFn({ method: 'GET' })\nconst save = createServerFn({ method: 'POST' })\n`
  assert.deepEqual(serverFunctionsIn('src/lib/admin-x.ts', source), [
    ['src/lib/admin-x.ts', 'getUsers', 'GET'],
    ['src/lib/admin-x.ts', 'save', 'POST'],
  ])
})

for (const [name, source] of [
  ['an aliased import', "import { createServerFn as fn } from '@tanstack/react-start'\nexport const getUsers = fn({ method: 'GET' })\n"],
  ['a namespace import', "import * as start from '@tanstack/react-start'\nexport const getUsers = start.createServerFn({ method: 'GET' })\n"],
  ['an indirect reference', `${imported}const make = createServerFn\nexport const getUsers = make({ method: 'GET' })\n`],
  ['another declaration shape', `${imported}export const getUsers = createServerFn({method: 'GET'})\n`],
]) {
  test(`refuses ${name}`, () => {
    assert.throws(() => serverFunctionsIn('src/lib/admin-x.ts', source), /declare each server function/)
  })
}

test('reads every admin module of the app', () => {
  const found = findAdminServerFunctions(new URL('./src/lib/', import.meta.url))
  assert.ok(found.length > 0)
  assert.ok(found.every(([file]) => /^src\/lib\/admin-[\w-]+\.ts$/.test(file)))
})
