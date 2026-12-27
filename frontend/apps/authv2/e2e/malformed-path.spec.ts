import { request as http } from 'node:http'
import { request as https } from 'node:https'
import { expect, test } from '@playwright/test'

// Sends the request target as written: Playwright resolves it against the base URL, which rewrites `//host` and `/\`.
function send(baseURL: string | undefined, target: string, method = 'GET') {
  const { protocol, hostname, port } = new URL(baseURL!)
  return new Promise<{ status?: number; cacheControl?: string; body: string }>((resolve, reject) => {
    const request = (protocol === 'https:' ? https : http)({ hostname, port, path: target, method, timeout: 5_000 }, response => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', chunk => (body += chunk))
      response.on('end', () => resolve({ status: response.statusCode, cacheControl: response.headers['cache-control'], body }))
    })
    request.on('timeout', () => request.destroy(new Error(`no answer for ${target}`)))
    request.on('error', reject)
    request.end()
  })
}

for (const target of [
  '/assets/%FF',
  '/assets/%E0%A4',
  '/assets/%',
  '//%FF@example.com/ok',
  '//user:%FF@example.com/ok',
  '/\\%FF@example.com/ok',
  '//%FF@localhost/healthz',
  'http://example.com/%FF',
]) {
  test(`an undecodable path returns a non-cacheable 400 for ${target}`, async ({ baseURL }) => {
    expect(await send(baseURL, target)).toEqual({ status: 400, cacheControl: 'no-store', body: 'Bad Request\n' })
  })
}

for (const [method, target, status] of [
  ['GET', 'http://example.com/healthz', 200],
  ['OPTIONS', '*', 404],
] as const) {
  test(`a target that is not a path reaches the app for ${method} ${target}`, async ({ baseURL }) => {
    expect((await send(baseURL, target, method)).status).toBe(status)
  })
}

// The built server redirects these. The development server still answers 500 for another reason (#3271).
for (const target of ['//foo:bar', '//%25']) {
  test(`a path that decodes is not answered as undecodable for ${target}`, async ({ baseURL }) => {
    expect((await send(baseURL, target)).status).not.toBe(400)
  })
}

test('a malformed escape in the query leaves the path alone', async ({ request }) => {
  const response = await request.get('/healthz?value=%FF')
  expect(response.status()).toBe(200)
})
