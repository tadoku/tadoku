import { request } from 'node:http'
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
  it.each(['/healthz', '/healthz?probe=1'])('%s returns 200', async (path) => {
    const response = await fetch(`${base}${path}`)

    expect(response.status).toBe(200)
  })
})

describe('POST /render', () => {
  it.each(['account.unknown', 'constructor', '__proto__', 'toString'])(
    'rejects the unregistered template %s with 400',
    async (template) => {
      await expectError(await render(JSON.stringify({ template, data: {} })), 400)
    },
  )

  it('rejects a body over 1 MiB with 400', async () => {
    const data = { recovery_url: 'x'.repeat(1024 * 1024) }

    const response = await render(JSON.stringify({ template: 'account.recovery', data }))

    expect((await response.clone().json()).error).toBe('request body is larger than 1 MiB')
    await expectError(response, 400)
  })

  it('keeps serving after a client aborts mid-upload', async () => {
    const { port } = server.address() as AddressInfo
    const req = request({ port, host: '127.0.0.1', method: 'POST', path: '/render' })
    req.on('error', () => {})
    req.write('{"template":')
    await new Promise((resolve) => setTimeout(resolve, 50))
    req.destroy()
    await new Promise((resolve) => setTimeout(resolve, 50))

    expect((await fetch(`${base}/healthz`)).status).toBe(200)
  })

  it('decodes a multibyte template name split across chunks', async () => {
    const { port } = server.address() as AddressInfo
    const body = Buffer.from(JSON.stringify({ template: 'メール', data: {} }))
    const split = body.indexOf(Buffer.from('ー')) + 1
    const response = await new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = request({ port, host: '127.0.0.1', method: 'POST', path: '/render' }, (res) => {
        let text = ''
        res.setEncoding('utf8').on('data', (chunk) => (text += chunk))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }))
      })
      req.on('error', reject)
      req.write(body.subarray(0, split))
      setTimeout(() => req.end(body.subarray(split)), 50)
    })

    expect(response.status).toBe(400)
    expect(JSON.parse(response.body).error).toContain('メール')
  })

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
    ['an http recovery_url', JSON.stringify({ template: 'account.recovery', data: { recovery_url: 'http://tadoku.app' } })],
    [
      'a changed_at that is not RFC3339',
      JSON.stringify({ template: 'account.email_changed', data: { new_email: 'a@example.com', changed_at: 'today' } }),
    ],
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
