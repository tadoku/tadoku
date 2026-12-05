import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createServer } from './server.ts'

const server = createServer()
let base = ''

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve))
})

function render(body: string) {
  return fetch(`${base}/render`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
  })
}

async function expectError(response: Response, status: number) {
  expect(response.status).toBe(status)
  expect(response.headers.get('content-type')).toBe('application/json')
  const body = await response.json()
  expect(Object.keys(body)).toEqual(['error'])
  expect(body.error).toEqual(expect.any(String))
  expect(body.error).not.toBe('')
}

describe('GET /healthz', () => {
  it('returns 200', async () => {
    const response = await fetch(`${base}/healthz`)

    expect(response.status).toBe(200)
  })
})

describe('POST /render', () => {
  it.each(['account.recovery', 'constructor', '__proto__', 'toString'])(
    'rejects the unregistered template %s with 400',
    async (template) => {
      await expectError(await render(JSON.stringify({ template, data: {} })), 400)
    },
  )

  it('rejects malformed JSON with 400', async () => {
    await expectError(await render('{"template":'), 400)
  })

  it.each([
    ['a non-object body', '[]'],
    ['a missing template', JSON.stringify({ data: {} })],
    ['a non-string template', JSON.stringify({ template: 1, data: {} })],
    ['missing data', JSON.stringify({ template: 'account.recovery' })],
    ['array data', JSON.stringify({ template: 'account.recovery', data: [] })],
    ['a non-string data value', JSON.stringify({ template: 'account.recovery', data: { recovery_url: 1 } })],
  ])('rejects %s with 400', async (_, body) => {
    await expectError(await render(body), 400)
  })
})

describe('unknown routes', () => {
  it.each([
    ['GET', '/'],
    ['GET', '/render'],
    ['POST', '/healthz'],
    ['POST', '/render/extra'],
  ])('%s %s returns 404', async (method, path) => {
    await expectError(await fetch(`${base}${path}`, { method }), 404)
  })
})
